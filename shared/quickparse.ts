import { addDays, addMonths, clampDay, isValidDate, pad, weekday, ymAdd } from './dates.ts'
import { parseMoney } from './money.ts'
import type { PaymentMethod } from './defaults.ts'

/** Interpreta frases como "Hoje gastei R$ 35,00 no almoço" sem serviços externos. */
export interface QuickContext {
  today: string
  categories: { id: string; name: string; kind: 'income' | 'expense'; parent_id: string | null }[]
  accounts: { id: string; name: string }[]
  cards: { id: string; name: string }[]
}
export interface QuickResult {
  type: 'income' | 'expense'; name: string; amount_cents: number | null; date: string
  category_id: string | null; payment_method: PaymentMethod | null; account_id: string | null; card_id: string | null
  installments: number; recurring: boolean; pending: boolean
}

export const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** palavras-chave -> "Categoria" ou "Categoria>Subcategoria" */
const KEYWORDS: [RegExp, string][] = ([
  ['almoco|jantar|janta|restaurante|churrascaria|pizzaria|sushi', 'Alimentação>Restaurantes'],
  ['ifood|delivery|rappi', 'Alimentação>Delivery'],
  ['lanche|hamburguer|pastel|salgado|mcdonald.?s|burger king|pizza|acai', 'Alimentação>Lanches'],
  ['mercado|supermercado|atacadao|carrefour|assai', 'Alimentação>Supermercado'],
  ['padaria|pao', 'Alimentação>Padaria'], ['acougue|carne', 'Alimentação>Açougue'],
  ['feira|hortifruti|verdura|frutas?', 'Alimentação>Hortifrúti'], ['cafe|cafeteria|starbucks', 'Alimentação>Cafeterias'],
  ['cerveja|vinho|refrigerante|bebidas?', 'Alimentação>Bebidas'],
  ['uber|99|cabify|corrida', 'Transporte>Aplicativos de transporte'], ['taxi', 'Transporte>Táxi'],
  ['gasolina|combustivel|etanol|diesel|posto|abasteci', 'Transporte>Combustível'], ['onibus|passagem', 'Transporte>Ônibus'],
  ['metro', 'Transporte>Metrô'], ['trem', 'Transporte>Trem'], ['estacionamento|zona azul', 'Transporte>Estacionamento'], ['pedagio', 'Transporte>Pedágios'],
  ['ipva', 'Transporte>IPVA'], ['pneus?', 'Transporte>Pneus'], ['mecanico|oficina', 'Transporte>Manutenção'], ['lava jato|lavagem', 'Transporte>Lavagem'],
  ['aluguel', 'Moradia>Aluguel'], ['condominio', 'Moradia>Condomínio'], ['iptu', 'Moradia>IPTU'], ['luz|energia', 'Moradia>Energia elétrica'],
  ['conta de agua|agua', 'Moradia>Água'], ['gas|botijao', 'Moradia>Gás'], ['internet|wi-?fi', 'Moradia>Internet'], ['celular pre|recarga|telefone', 'Moradia>Telefone'],
  ['farmacia|drogaria', 'Saúde>Farmácia'], ['remedios?|medicamentos?', 'Saúde>Medicamentos'], ['dentista', 'Saúde>Dentista'], ['consulta|medico', 'Saúde>Consultas médicas'],
  ['exames?', 'Saúde>Exames'], ['psicologo|psicologa|terapia', 'Saúde>Psicólogo'], ['plano de saude', 'Saúde>Plano de saúde'], ['oculos', 'Saúde>Óculos e lentes'],
  ['academia|futebol|esporte', 'Lazer e entretenimento>Esportes'],
  ['faculdade', 'Educação>Faculdade'], ['curso', 'Educação>Cursos online'], ['livros?', 'Educação>Livros'], ['escola', 'Educação>Escola'],
  ['cinema', 'Lazer e entretenimento>Cinema'], ['show', 'Lazer e entretenimento>Shows'], ['bar|balada', 'Lazer e entretenimento>Bares'], ['viagem', 'Lazer e entretenimento>Viagens'], ['hotel|airbnb', 'Lazer e entretenimento>Hotéis'],
  ['tenis|sapato|chinelo', 'Compras pessoais>Calçados'], ['roupas?|camisa|camiseta|calca|vestido', 'Compras pessoais>Roupas'], ['celular|iphone', 'Compras pessoais>Celulares'],
  ['notebook|computador', 'Compras pessoais>Computadores'], ['perfume', 'Compras pessoais>Perfumes'], ['presente', 'Compras pessoais>Presentes'], ['fone|tv|televisao', 'Compras pessoais>Eletrônicos'],
  ['racao', 'Pets>Ração'], ['veterinario|veterinaria', 'Pets>Veterinário'], ['pet ?shop|banho e tosa', 'Pets>Banho e tosa'], ['fraldas?', 'Família e dependentes>Fraldas'],
  ['imposto de renda', 'Impostos, taxas e serviços financeiros>Imposto de Renda'], ['tarifa', 'Impostos, taxas e serviços financeiros>Tarifas'], ['doacao|dizimo', 'Outros>Doações'],
] as [string, string][]).map(([k, v]) => [new RegExp(`(^|[^a-z0-9])(${k})(?=$|[^a-z0-9])`), v])

const INCOME_KEYWORDS: [RegExp, string][] = ([
  ['salario|pagamento', 'Salário'], ['hora extra|horas extras', 'Horas extras'], ['comissao', 'Comissão'], ['bonus|bonificacao', 'Bonificações'], ['plr', 'Participação nos lucros (PLR)'],
  ['freela|freelance|freelancer', 'Freelances'], ['vendi|venda', 'Vendas de produtos'], ['aluguel', 'Aluguéis recebidos'], ['reembolso', 'Reembolsos'], ['presente', 'Presentes em dinheiro'],
  ['rendimento|dividendos?|juros', 'Rendimentos de investimentos'], ['pensao', 'Pensões'], ['servico', 'Serviços prestados'], ['bico|extra', 'Trabalhos extras'],
] as [string, string][]).map(([k, v]) => [new RegExp(`(^|[^a-z0-9])(${k})(?=$|[^a-z0-9])`), v])

type Cat = QuickContext['categories'][number]
/** Sugere categoria: primeiro pelo nome das categorias do próprio usuário, depois por palavras-chave. */
export function guessCategory(text: string, type: 'income' | 'expense', cats: Cat[]): string | null {
  const t = ` ${normalize(text).replace(/[^a-z0-9+]+/g, ' ')} `
  const mine = cats.filter((c) => c.kind === type)
  const direct = mine.filter((c) => { const n = normalize(c.name).replace(/[^a-z0-9+]+/g, ' ').trim(); return n.length > 2 && t.includes(` ${n} `) })
    .sort((a, b) => b.name.length - a.name.length)
  if (direct[0]) return direct[0].id
  for (const [re, path] of type === 'income' ? INCOME_KEYWORDS : KEYWORDS) {
    if (!re.test(t)) continue
    const [top, sub] = path.split('>')
    const parent = mine.find((c) => !c.parent_id && c.name === top)
    const child = sub && parent ? mine.find((c) => c.parent_id === parent.id && c.name === sub) : null
    if (child ?? parent) return (child ?? parent)!.id
  }
  return null
}

const WEEK = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado']

export function quickParse(input: string, ctx: QuickContext): QuickResult {
  // `norm` e `text` têm sempre o mesmo comprimento, então os recortes valem para ambos.
  let text = input.normalize('NFC').replace(/\s+/g, ' ').trim()
  const cut = (re: RegExp) => {
    const m = re.exec(normalize(text))
    if (m) text = text.slice(0, m.index) + ' '.repeat(m[0].length) + text.slice(m.index + m[0].length)
    return m
  }
  const full = normalize(text)
  const income = /\b(recebi|receber|ganhei|ganhar|vendi|caiu|entrou|entrada de|salario|depositaram|me pagaram|reembolso)\b/.test(full)
    && !/\b(gastei|paguei|comprei)\b/.test(full)
  const type = income ? 'income' : 'expense'
  const pending = /\b(vou|tenho que|preciso|vence|pagar|a receber|vou receber|receberei|pagarei)\b/.test(full)
  const recurring = !!cut(/\b(todo mes|todos os meses|mensalmente|por mes|mensal)\b/)

  let date = ctx.today, m: RegExpExecArray | null
  if (cut(/\banteontem\b/)) date = addDays(ctx.today, -2)
  else if (cut(/\bontem\b/)) date = addDays(ctx.today, -1)
  else if (cut(/\bhoje\b/)) date = ctx.today
  else if (cut(/\bamanha\b/)) date = addDays(ctx.today, 1)
  else if ((m = cut(/\b(?:no dia |dia |em )?(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/))) {
    const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : ctx.today.slice(0, 4)
    const d = `${y}-${pad(+m[2])}-${pad(+m[1])}`
    if (isValidDate(d)) date = d
  } else if ((m = cut(/\b(?:no )?dia (\d{1,2})\b/)) && +m[1] >= 1 && +m[1] <= 31) {
    const ym = ctx.today.slice(0, 7), d = clampDay(ym, +m[1])
    date = pending ? (d < ctx.today ? clampDay(ymAdd(ym, 1), +m[1]) : d) : (d > ctx.today ? clampDay(ymAdd(ym, -1), +m[1]) : d)
  } else if ((m = cut(/\b(?:na |no |nesta |neste )?(?:ultim[ao] )?(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[- ]feira)?(?: passad[ao])?\b/))) {
    const diff = (weekday(ctx.today) - WEEK.indexOf(m[1]) + 7) % 7
    date = pending ? addDays(ctx.today, (7 - diff) % 7) : addDays(ctx.today, -diff)
  } else if (cut(/\b(?:no )?mes que vem\b/)) date = addMonths(ctx.today, 1)

  let installments = 1, perInstallment = false, amount: number | null = null
  const NUM = String.raw`(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)`
  if ((m = cut(new RegExp(String.raw`\b(?:em )?(\d{1,3}) ?(?:x|vezes|parcelas) (?:de )(?:r\$ ?)?${NUM}(?: ?reais)?`)))) {
    installments = +m[1]; amount = parseMoney(m[2]); perInstallment = true
  } else if ((m = cut(/\b(?:em |parcelad[ao] em )?(\d{1,3}) ?(?:x|vezes|parcelas)\b/))) installments = +m[1]
  if (installments < 1 || installments > 420) installments = 1
  if (amount === null) {
    if ((m = cut(new RegExp(String.raw`(?:r\$ ?)?${NUM} mil\b(?: reais)?`)))) { const v = parseMoney(m[1]); amount = v === null ? null : v * 1000 }
    else if ((m = cut(new RegExp(String.raw`r\$ ?${NUM}(?: ?reais)?`)) ?? cut(new RegExp(String.raw`\b${NUM} ?(?:reais|real|conto|contos|pila)\b`)) ?? cut(/(?<![\w,.])((?:\d{1,3}(?:\.\d{3})+|\d+)[.,]\d{2})(?![\w,.]*\w)/) ?? cut(new RegExp(String.raw`(?<![\w,.])${NUM}(?![\w,.]*\w)`)))) amount = parseMoney(m[1])
  }
  if (amount !== null && perInstallment) amount *= installments

  const find = <T extends { name: string }>(list: T[]) => [...list].sort((a, b) => b.name.length - a.name.length)
    .find((x) => new RegExp(`(^|[^a-z0-9])${normalize(x.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(normalize(text)))
  let payment_method: PaymentMethod | null = null
  const credit = !!cut(/\b(?:no |com |pelo |via )?(?:cartao de credito|cartao credito|credito|cartao)\b(?! de debito| debito)/)
  if (credit || installments > 1) payment_method = type === 'expense' && ctx.cards.length ? 'credito' : null
  else if (cut(/\b(?:no |com |via |por |pelo )?pix\b/)) payment_method = 'pix'
  else if (cut(/\b(?:no |com |cartao de |cartao )*debito\b/)) payment_method = 'debito'
  else if (cut(/\b(?:em |com |no )?dinheiro\b/)) payment_method = 'dinheiro'
  else if (cut(/\b(?:no |por |via )?boleto\b/)) payment_method = 'boleto'

  const card = type === 'expense' ? find(ctx.cards) : undefined, account = find(ctx.accounts)
  let card_id: string | null = null, account_id: string | null = null
  if (payment_method === 'credito') card_id = (card ?? (ctx.cards.length === 1 ? ctx.cards[0] : undefined))?.id ?? null
  else if (account) account_id = account.id
  else if (card && !payment_method) { card_id = card.id; payment_method = 'credito' }
  const used = card_id ? card : account_id ? account : undefined
  if (used) cut(new RegExp(`(?:\\b(?:no|na|do|da|pelo|pela|com|conta|cartao) )*${normalize(used.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))

  const category_id = guessCategory(input, type, ctx.categories)
  let name = text.replace(/\s+/g, ' ').trim()
  const strip = (re: RegExp) => { const n = normalize(name); const k = re.exec(n); if (k) name = (name.slice(0, k.index) + name.slice(k.index + k[0].length)).replace(/\s+/g, ' ').trim() }
  strip(/\b(?:eu )?(?:vou |tenho que |preciso )?(?:gastei|paguei|comprei|recebi|ganhei|pagar|receber|gastar|vendi|caiu|entrou|gasto|gastos|me pagaram|depositaram)\b/)
  for (let i = 0; i < 4; i++) { strip(/^(?:um|uma|o|a|os|as|no|na|nos|nas|de|do|da|dos|das|com|em|por|pelo|pela|para|pra|e|r\$|[,.;:-])(?=\s|$)/); strip(/(?:^|\s)(?:no|na|de|do|da|com|em|por|para|pra|e|,|\.|;|-)$/) }
  name = name.replace(/[.,;:!\s]+$/, '').replace(/\s+([,.])/g, '$1')
  if (!name) name = ctx.categories.find((c) => c.id === category_id)?.name ?? (income ? 'Receita' : 'Despesa')
  name = name[0].toUpperCase() + name.slice(1)

  return { type, name: name.slice(0, 120), amount_cents: amount && amount > 0 ? amount : null, date, category_id, payment_method, account_id, card_id, installments, recurring, pending: pending || date > ctx.today }
}
