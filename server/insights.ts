import { addDays, diffDays, formatDate, ymAdd } from '../shared/dates.ts'
import { formatMoney } from '../shared/money.ts'
import type { Row } from './db.ts'
import type { Ledger } from './ledger.ts'

export interface Insight { key: string; tone: 'bom' | 'atencao' | 'critico' | 'info'; title: string; text: string; link?: string }
const pct = (n: number) => `${Math.round(n * 100)}%`
const sum = (a: Row[], k = 'amount_cents') => a.reduce((s, x) => s + x[k], 0)
const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

/** Médias dos últimos meses com movimento (até 3 fechados; se não houver, o mês atual). */
function averages(L: Ledger) {
  const past = L.series(ymAdd(L.month, -3), ymAdd(L.month, -1)).filter((m) => m.income || m.expense)
  const cur = L.series(L.month, L.month)[0]
  const base = past.length ? past : [{ ...cur, income: cur.income + cur.income_expected, expense: cur.expense + cur.expense_pending }]
  return { months: past.length, income: sum(base, 'income') / base.length, expense: sum(base, 'expense') / base.length }
}

/** 0 a 100. Só existe quando há receita registrada: sem dados, não há nota. */
export function health(L: Ledger) {
  const a = averages(L)
  if (!a.income) return { score: null, label: 'Sem dados suficientes', parts: [], basis: 'Registre ao menos uma receita para calcular.' }
  const { from, to } = L.range(L.month)
  const savings = (a.income - a.expense) / a.income
  const debtMonth = sum(L.within(from, to).filter((t) => t.type === 'expense' && t.nature === 'divida')) / a.income
  const reserveValue = Math.max(0, L.available()) + L.invested(), reserve = a.expense ? reserveValue / a.expense : 6
  const late = L.obligations(addDays(L.today, -1)).total
  const parts = [
    { name: 'Sobra mensal', max: 30, points: Math.round(30 * clamp01(savings / 0.2)), detail: `${pct(savings)} da renda sobra em média. Pontuação máxima a partir de 20%.` },
    { name: 'Peso das dívidas', max: 25, points: Math.round(25 * clamp01((0.4 - debtMonth) / 0.3)), detail: `${pct(debtMonth)} da renda vai para parcelas de dívidas neste mês. Máxima até 10%, zero a partir de 40%.` },
    { name: 'Reserva', max: 30, points: Math.round(30 * clamp01(reserve / 6)), detail: `Seu dinheiro cobre ${reserve.toFixed(1).replace('.', ',')} meses de despesas. Pontuação máxima com 6 meses.` },
    { name: 'Contas em dia', max: 15, points: late ? Math.round(15 * clamp01(1 - late / a.income / 0.2)) : 15, detail: late ? `${formatMoney(late, L.settings.currency)} em atraso.` : 'Nenhuma conta em atraso.' },
  ]
  const score = sum(parts, 'points')
  return { score, label: score >= 80 ? 'Ótima' : score >= 60 ? 'Boa' : score >= 40 ? 'Atenção' : 'Crítica', parts, basis: a.months ? a.months > 1 ? `Média dos últimos ${a.months} meses fechados.` : 'Baseado no último mês fechado.' : 'Baseado apenas no mês atual.' }
}

/** Projeção do resultado do mês: o que está lançado + o ritmo diário dos gastos avulsos. */
export function projection(L: Ledger) {
  const { from, to } = L.range(L.month), s = L.summary(from, to), days = diffDays(from, L.today) + 1, left = diffDays(L.today, to)
  const loose = L.within(from, to).filter((t) => t.type === 'expense' && t.realized && t.nature === 'consumo' && !t.recurrence_id && !t.installment_no && !['aluguel', 'condomínio', 'iptu', 'ipva'].includes(t.category_name.toLowerCase()))
  const daily = sum(loose) / days
  return { ready: days >= 5 && loose.length >= 3, days, left, daily: Math.round(daily), result: Math.round(s.projected - daily * left), registered: s.projected }
}

export function insights(L: Ledger): Insight[] {
  const out: Insight[] = [], cur = L.settings.currency, m = (n: number) => formatMoney(Math.round(n), cur)
  const { from, to } = L.range(L.month), prev = L.range(ymAdd(L.month, -1)), days = diffDays(from, L.today)
  const spend = (a: string, b: string) => L.within(a, b).filter((t) => t.type === 'expense' && t.nature !== 'investimento' && t.realized)
  const now = L.byCategory(spend(from, to)), s = L.summary(from, to)
  // Compara períodos de mesma duração, para o início do mês não parecer sempre uma economia.
  const cut = addDays(prev.from, days) > prev.to ? prev.to : addDays(prev.from, days)
  const before = L.byCategory(spend(prev.from, cut))
  const total = sum(now, 'total')

  const late = L.obligations(addDays(L.today, -1)), lateCount = late.bills.length + late.invoices.length
  if (lateCount) out.push({ key: 'late', tone: 'critico', title: `${lateCount} ${lateCount > 1 ? 'contas atrasadas' : 'conta atrasada'}`, text: `Somam ${m(late.total)}. Atrasos costumam gerar juros e multa; vale priorizar.`, link: '/despesas?status=atrasado' })

  if (now[0]) out.push({ key: 'top', tone: 'info', title: `Seu maior gasto neste mês foi com ${now[0].name.toLowerCase()}`, text: `${m(now[0].total)}, o equivalente a ${pct(now[0].total / total)} do que você já gastou.`, link: `/despesas?category=${now[0].id}` })
  for (const c of now) {
    const b = before.find((x) => x.id === c.id)
    if (!b || b.total < 1000) continue
    const change = (c.total - b.total) / b.total
    if (Math.abs(change) < 0.15 || Math.abs(c.total - b.total) < 3000) continue
    out.push({ key: `chg:${c.id}`, tone: change > 0 ? 'atencao' : 'bom', title: `Seus gastos com ${c.name.toLowerCase()} ${change > 0 ? 'aumentaram' : 'diminuíram'} ${pct(Math.abs(change))}`, text: `${m(c.total)} até agora, contra ${m(b.total)} no mesmo intervalo do mês anterior.`, link: `/despesas?category=${c.id}` })
  }

  const income = s.income + s.income_expected
  const fixed = L.within(from, to).filter((t) => t.type === 'expense' && t.nature !== 'investimento' && (t.recurrence_id || t.debt_id))
  if (income && fixed.length) { const r = sum(fixed) / income; out.push({ key: 'fixed', tone: r > 0.5 ? 'atencao' : 'info', title: `Você está comprometendo ${pct(r)} da sua renda com despesas fixas`, text: `${m(sum(fixed))} em contas recorrentes e parcelas de dívidas, sobre ${m(income)} de receitas do mês.`, link: '/despesas' }) }

  const p = projection(L)
  if (p.ready && p.left > 0) out.push({ key: 'pace', tone: p.result < 0 ? 'atencao' : 'info', title: `Se continuar nesse ritmo, o mês termina com ${m(p.result)}`, text: `Estimativa: tudo que já está lançado para o mês, mais ${m(p.daily)} por dia em gastos avulsos nos ${p.left} dias restantes. O resultado real pode ser diferente.` })

  const subs = new Map<string, Row>()
  for (const t of L.txs) if (t.type === 'expense' && t.recurrence_id && t.recurrence_active && t.nature === 'consumo' && !subs.has(t.recurrence_id)) subs.set(t.recurrence_id, t)
  if (subs.size >= 2) {
    const f: Row = { semanal: 52 / 12, quinzenal: 2, mensal: 1, anual: 1 / 12 }
    const v = [...subs.values()].reduce((a, t) => a + t.amount_cents * f[t.recurrence], 0)
    out.push({ key: 'recurring', tone: 'info', title: `Você possui ${subs.size} despesas recorrentes que podem ser revisadas`, text: `Juntas representam cerca de ${m(v)} por mês, ou ${m(v * 12)} por ano. Confira se todas ainda fazem sentido.`, link: '/configuracoes?aba=recorrencias' })
  }

  for (const b of L.budgetView(L.month).rows) if (b.level) out.push({ key: `bud:${b.category_id}`, tone: b.level === 100 ? 'critico' : 'atencao', title: b.level === 100 ? `${b.name} ultrapassou o limite` : `${b.name} já usou ${pct(b.ratio)} do limite`, text: `${m(b.spent)} de ${m(b.limit_cents)} planejados.`, link: '/planejamento' })

  for (const c of L.cardViews()) if (c.limit_cents && c.used / c.limit_cents >= 0.8) out.push({ key: `lim:${c.id}`, tone: 'atencao', title: `${c.name} está com ${pct(c.used / c.limit_cents)} do limite em uso`, text: `Restam ${m(Math.max(0, c.available))}. Parcelas futuras também ocupam o limite.`, link: `/cartoes?card=${c.id}` })

  for (const g of L.goalViews()) {
    if (g.status === 'concluida') out.push({ key: `goal:${g.id}`, tone: 'bom', title: `Meta "${g.name}" alcançada`, text: `Você juntou ${m(g.saved)}.`, link: '/metas' })
    else if (g.progress >= 0.8) out.push({ key: `goal:${g.id}`, tone: 'bom', title: `Você está próximo de atingir a meta "${g.name}"`, text: `${pct(g.progress)} concluído. Faltam ${m(g.left)}.`, link: '/metas' })
    else if (g.status === 'atrasada') out.push({ key: `goal:${g.id}`, tone: 'atencao', title: `A meta "${g.name}" precisa de um aporte maior`, text: `Para chegar até ${formatDate(g.deadline)} seriam necessários ${m(g.needed)} por mês; o planejado é ${m(g.monthly_cents)}.`, link: '/metas' })
  }

  const committed = L.obligations(to).total, balance = L.available()
  if (balance > 0 && committed > balance) out.push({ key: 'short', tone: 'critico', title: 'O saldo atual não cobre as contas até o fim do mês', text: `Há ${m(committed)} a pagar e ${m(balance)} disponíveis, sem contar o que ainda vai entrar.`, link: '/calendario' })
  if (s.savings_rate !== null && s.saved > 0 && days >= 20) out.push({ key: 'saved', tone: 'bom', title: `Você economizou ${pct(s.savings_rate!)} do que recebeu neste mês`, text: `${m(s.saved)} de sobra até agora.` })
  const last = L.debtViews().map((d) => d.end_date).filter(Boolean).sort().at(-1)
  if (last) out.push({ key: 'debt', tone: 'info', title: `Suas dívidas devem terminar em ${formatDate(last)}`, text: `Restam ${m(L.debtRemaining())} em parcelas, se todas forem pagas nas datas previstas.`, link: '/dividas' })
  const rank = { critico: 0, atencao: 1, bom: 2, info: 3 }
  return out.sort((a, b) => rank[a.tone] - rank[b.tone])
}

export function notifications(L: Ledger) {
  const out: (Insight & { date?: string })[] = [], m = (n: number) => formatMoney(n, L.settings.currency), st = L.settings
  if (st.alertBills) for (const u of L.upcoming(st.alertDays)) {
    const d = diffDays(L.today, u.date)
    out.push({ key: `${u.kind}:${u.id}:${u.date}:${u.late ? 'late' : 'due'}`, tone: u.late ? 'critico' : 'atencao', title: u.name, text: `${m(u.amount)} · ${u.late ? `venceu em ${formatDate(u.date)}` : d === 0 ? 'vence hoje' : d === 1 ? 'vence amanhã' : `vence em ${d} dias`}`, link: u.kind === 'fatura' ? `/cartoes?card=${(u as Row).card_id}&fatura=${u.id}` : `/despesas?abrir=${u.id}`, date: u.date })
  }
  if (st.alertBudgets) for (const b of L.budgetView(L.month).rows) if (b.level) out.push({ key: `bud:${L.month}:${b.category_id}:${b.level}`, tone: b.level === 100 ? 'critico' : 'atencao', title: b.level === 100 ? `${b.name}: limite ultrapassado` : `${b.name}: ${b.level}% do limite atingido`, text: `${m(b.spent)} de ${m(b.limit_cents)}`, link: '/planejamento' })
  const gone = new Set(L.db.all('SELECT key FROM dismissals WHERE user_id=?', L.uid).map((r) => r.key))
  return out.filter((n) => !gone.has(n.key))
}
