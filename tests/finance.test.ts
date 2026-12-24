import assert from 'node:assert/strict'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { buildXlsx, readRows } from '../shared/xlsx.ts'
import { setToday } from '../server/lib.ts'
import { setup } from './helpers.ts'

const eq: typeof assert.equal = assert.equal

test('saldo só muda com receitas recebidas e despesas pagas', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account()
  await c.tx({ type: 'income', name: 'Salário', amount_cents: 300000, gross_cents: 350000, category_id: c.cat('Salário', 'income'), status: 'recebida', account_id: a.id })
  const { id } = await c.tx({ amount_cents: 5000, date: '2026-12-15', account_id: a.id })
  eq(await c.balance(a.id), 400000)
  await c.call('POST', `/transactions/${id}/settle`, { date: '2026-12-10', account_id: a.id, amount_cents: 5250 })
  eq(await c.balance(a.id), 394750)
  await c.call('POST', `/transactions/${id}/unsettle`)
  eq(await c.balance(a.id), 400000)
  const d = await c.call('GET', '/dashboard')
  eq(d.income, 300000); eq(d.expense, 0); eq(d.expense_pending, 5250); eq(d.committed, 5250); eq(d.free, 394750)
  await c.tx({ status: 'pago', date: '2026-12-10' }, 400) // pago exige conta
  await c.tx({ status: 'pago', account_id: a.id, paid_date: '2026-12-11' }, 400) // pagamento no futuro
})

test('transferência não é receita nem despesa', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account('A', 10000), b = await c.account('B', 0)
  const t = await c.call('POST', '/transfers', { from_account_id: a.id, to_account_id: b.id, amount_cents: 4000, date: '2026-12-10', description: '' })
  eq(await c.balance(a.id), 6000); eq(await c.balance(b.id), 4000)
  const d = await c.call('GET', '/dashboard')
  eq(d.income, 0); eq(d.expense, 0); eq(d.balance, 10000)
  await c.call('POST', '/transfers', { from_account_id: a.id, to_account_id: a.id, amount_cents: 1, date: '2026-12-10', description: '' }, 400)
  await c.call('DELETE', `/transfers/${t.id}`)
  eq(await c.balance(a.id), 10000)
})

test('compra no cartão conta uma vez; pagar a fatura só tira dinheiro da conta', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account(), k = await c.card()
  await c.tx({ amount_cents: 20000, card_id: k.id, status: 'fatura' })
  let d = await c.call('GET', '/dashboard')
  eq(d.expense, 20000); eq(d.balance, 100000); eq(d.card_used, 20000); eq(d.card_available, 480000)
  const [card] = await c.call('GET', '/cards'), v = card.current
  eq(v.closing_date, '2026-12-20'); eq(v.due_date, '2027-01-05'); eq(v.total, 20000)
  await c.call('POST', `/invoices/${v.id}/pay`, { account_id: a.id, amount_cents: 20001, date: '2026-12-10' }, 400)
  const p = await c.call('POST', `/invoices/${v.id}/pay`, { account_id: a.id, amount_cents: 20000, date: '2026-12-10' })
  d = await c.call('GET', '/dashboard')
  eq(d.expense, 20000); eq(d.balance, 80000); eq(d.card_used, 0); eq(d.net_worth.total, 80000)
  eq((await c.list())[0].state, 'pago')
  await c.call('DELETE', `/invoice-payments/${p.id}`)
  d = await c.call('GET', '/dashboard')
  eq(d.balance, 100000); eq(d.card_used, 20000); eq(d.net_worth.total, 80000)
})

test('parcelas: centavos, faturas seguidas, meses e limite', async () => {
  const c = await (await setup('2026-12-31')).client('a@a.com')
  await c.account(); const k = await c.card()
  const r = await c.tx({ amount_cents: 10000, installments: 3, card_id: k.id, status: 'fatura', date: '2026-12-31' })
  eq(r.count, 3)
  const items = (await c.list('dir=asc'))
  assert.deepEqual(items.map((t) => [t.date, t.amount_cents, t.installment_no]), [['2026-12-31', 3334, 1], ['2027-01-31', 3333, 2], ['2027-02-28', 3333, 3]])
  const [card] = await c.call('GET', '/cards')
  assert.deepEqual(card.invoices.map((v: any) => [v.ref, v.total]), [['2027-01', 3334], ['2027-02', 3333], ['2027-03', 3333]])
  eq(card.used, 10000)
  const d = await c.call('GET', '/dashboard')
  eq(d.expense, 3334); eq(d.committed_future, 10000)
  // excluir desta em diante
  eq((await c.call('DELETE', `/transactions/${items[1].id}?scope=future`)).deleted, 2)
  eq((await c.call('GET', '/cards'))[0].used, 3334)
  // compra já em andamento
  eq((await c.tx({ amount_cents: 100000, installments: 10, installment_start: 8, card_id: k.id, status: 'fatura' })).count, 3)
})

test('editar parcelas em lote mantém faturas em sequência', async () => {
  const c = await (await setup()).client('a@a.com'), k = await c.card()
  await c.tx({ amount_cents: 30000, installments: 3, card_id: k.id, status: 'fatura', date: '2026-12-10' })
  const items = await c.list('dir=asc'), t = items[1]
  await c.call('PUT', `/transactions/${t.id}?scope=future`, { type: 'expense', name: 'Novo nome', amount_cents: 9000, category_id: c.cat('Roupas'), date: t.date, status: 'fatura', card_id: k.id, description: '', notes: '' })
  const after = await c.list('dir=asc')
  assert.deepEqual(after.map((x) => [x.name, x.amount_cents]), [['Item', 10000], ['Novo nome', 9000], ['Novo nome', 9000]])
  assert.deepEqual((await c.call('GET', '/cards'))[0].invoices.map((v: any) => [v.ref, v.total]), [['2026-12', 10000], ['2027-01', 9000], ['2027-02', 9000]])
})

test('fatura fecha e vence com o passar dos dias', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account(), k = await c.card()
  await c.tx({ amount_cents: 7000, card_id: k.id, status: 'fatura' })
  const st = async () => (await c.call('GET', '/cards'))[0].invoices[0]
  eq((await st()).status, 'aberta')
  setToday('2026-12-20'); eq((await st()).status, 'fechada')
  setToday('2027-01-06'); eq((await st()).status, 'vencida')
  eq((await c.call('GET', '/dashboard')).overdue.total, 7000)
  await c.call('POST', `/invoices/${(await st()).id}/pay`, { account_id: a.id, amount_cents: 3000, date: '2027-01-06' })
  eq((await st()).remaining, 4000); eq((await st()).status, 'vencida')
  await c.call('POST', `/invoices/${(await st()).id}/pay`, { account_id: a.id, amount_cents: 4000, date: '2027-01-06' })
  eq((await st()).status, 'paga'); eq(await c.balance(a.id), 93000)
})

test('mudar o fechamento não mexe em fatura fechada', async () => {
  const c = await (await setup('2026-12-10')).client('a@a.com'), k = await c.card({ closing_day: 8, due_day: 15 })
  await c.tx({ amount_cents: 1000, date: '2026-12-01', card_id: k.id, status: 'fatura' })
  await c.call('PUT', `/cards/${k.id}`, { ...k, in_total: undefined, archived: false, closing_day: 25 })
  await c.tx({ amount_cents: 500, card_id: k.id, status: 'fatura' })
  const v = (await c.call('GET', '/cards'))[0].invoices
  assert.deepEqual(v.map((x: any) => [x.closing_date, x.total]), [['2026-12-08', 1000], ['2027-01-25', 500]])
})

test('recorrência gera meses futuros, avança com o tempo e não ressuscita excluídos', async () => {
  const c = await (await setup('2026-12-10')).client('a@a.com'), a = await c.account()
  await c.tx({ name: 'Aluguel', amount_cents: 150000, category_id: c.cat('Aluguel'), date: '2026-10-31', recurrence: 'mensal', account_id: a.id })
  let l = await c.list('dir=asc')
  assert.deepEqual(l.slice(0, 5).map((t) => t.date), ['2026-10-31', '2026-11-30', '2026-12-31', '2027-01-31', '2027-02-28'])
  eq(l.length, 14); eq(l[0].state, 'atrasado')
  await c.call('DELETE', `/transactions/${l[3].id}?scope=one`)
  setToday('2027-01-10')
  l = await c.list('dir=asc')
  eq(l.length, 14); assert.ok(!l.some((t) => t.date === '2027-01-31'))
  const feb = l.find((t) => t.date === '2027-02-28')
  await c.call('PUT', `/transactions/${feb.id}?scope=future`, { type: 'expense', name: 'Aluguel novo', amount_cents: 160000, category_id: feb.category_id, date: '2027-02-05', status: 'pendente', account_id: a.id, recurrence: 'mensal', description: '', notes: '' })
  l = await c.list('dir=asc')
  assert.deepEqual(l.filter((t) => t.name === 'Aluguel').map((t) => t.date), ['2026-10-31', '2026-11-30', '2026-12-31'])
  const novo = l.filter((t) => t.name === 'Aluguel novo')
  eq(novo[1].date, '2027-03-05'); assert.ok(novo.every((t) => t.amount_cents === 160000)); eq(novo.at(-1).date, '2028-01-05')
  const rec = await c.call('GET', '/recurrences'); eq(rec.length, 1)
  await c.call('DELETE', `/recurrences/${rec[0].id}`)
  eq((await c.list()).length, 3)
})

test('assinatura no cartão: ocorrência futura é previsão, não ocupa limite', async () => {
  const c = await (await setup()).client('a@a.com'), k = await c.card()
  await c.tx({ name: 'Netflix', amount_cents: 5590, category_id: c.cat('Netflix'), card_id: k.id, status: 'fatura', recurrence: 'mensal' })
  const [card] = await c.call('GET', '/cards')
  eq(card.used, 5590); eq(card.invoices.length, 13)
  const d = await c.call('GET', '/dashboard'); eq(d.committed_future, 5590); eq(d.expense, 5590)
})

test('investimento é patrimônio, não consumo', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account(), k = await c.card()
  await c.tx({ name: 'Aporte', amount_cents: 30000, category_id: c.cat('CDB'), status: 'pago', account_id: a.id })
  const d = await c.call('GET', '/dashboard')
  eq(d.expense, 0); eq(d.invested, 30000); eq(d.balance, 70000); eq(d.invested_total, 30000); eq(d.net_worth.total, 100000)
  await c.tx({ category_id: c.cat('CDB'), card_id: k.id, status: 'fatura' }, 400)
  const inv = (await c.call('GET', '/accounts')).find((x: any) => x.type === 'investimento')
  await c.call('POST', `/accounts/${inv.id}/adjust`, { balance_cents: 31000, description: '' })
  eq((await c.call('GET', '/dashboard')).net_worth.total, 101000)
  eq((await c.call('GET', '/reports?from=2026-12-01&to=2026-12-31')).income, 0)
})

test('dívida: parcelas, pagamento, antecipação e edição', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account()
  const d = await c.call('POST', '/debts', { type: 'Empréstimo pessoal', name: 'Banco X', institution: 'X', original_cents: 100000, interest_rate: 2, installments_total: 12, installments_paid_before: 2, installment_cents: 11000, start_date: '2026-10-01', next_due: '2026-12-15', account_id: a.id, notes: '' })
  let r = await c.call('GET', '/debts')
  eq(r.remaining, 110000); eq(r.paid, 22000); eq(r.end_date, '2027-09-15'); eq(r.items[0].remaining_count, 10); assert.ok(r.items[0].payoff < 110000)
  eq(r.schedule.at(-1).left, 0)
  await c.call('POST', `/transactions/${r.items[0].next.id}/settle`, { date: '2026-12-10', account_id: a.id })
  r = await c.call('GET', '/debts'); eq(r.remaining, 99000); eq(r.items[0].paid_count, 3); eq(await c.balance(a.id), 89000)
  await c.call('POST', `/debts/${d.id}/prepay`, { count: 2, amount_cents: 19000, account_id: a.id, date: '2026-12-10' })
  r = await c.call('GET', '/debts'); eq(r.remaining, 77000); eq(r.end_date, '2027-07-15'); eq(await c.balance(a.id), 70000)
  const cur = r.items[0]
  await c.call('PUT', `/debts/${d.id}`, { ...cur, installment_cents: 10000, next_due: '2027-01-20', deposit_account_id: null })
  r = await c.call('GET', '/debts'); eq(r.remaining, 70000); eq(r.end_date, '2027-07-20')
  eq((await c.call('GET', '/dashboard')).net_worth.total, 0)
  await c.call('DELETE', `/debts/${d.id}`)
  eq((await c.list()).length, 2)
})

test('orçamento, metas e mês financeiro', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account(), b = await c.account('Reserva', 0, { type: 'investimento', in_total: false })
  await c.tx({ amount_cents: 45000, status: 'pago', account_id: a.id })
  const top = c.cat('Alimentação')
  for (const [limit, level] of [[60000, 70], [50000, 90], [45000, 90], [44000, 100], [90000, 0]]) {
    await c.call('PUT', '/budgets', { month: '2026-12', category_id: top, limit_cents: limit })
    eq((await c.call('GET', '/budgets?month=2026-12')).rows[0].level, level)
  }
  await c.call('POST', '/budgets/copy', { month: '2027-01' }); eq((await c.call('GET', '/budgets?month=2027-01')).limit, 90000)
  const g = await c.call('POST', '/goals', { name: 'Viagem', target_cents: 100000, deadline: '2027-06-30', monthly_cents: 5000, account_id: b.id })
  await c.call('POST', `/goals/${g.id}/contribute`, { amount_cents: 40000, date: '2026-12-10', note: '', account_id: a.id })
  const [v] = await c.call('GET', '/goals'); eq(v.saved, 40000); eq(v.needed, 10000); eq(v.status, 'atrasada'); eq(await c.balance(a.id), 15000); eq(await c.balance(b.id), 40000)
  await c.call('DELETE', `/contributions/${v.contributions[0].id}`); eq(await c.balance(b.id), 0)
  await c.call('PUT', '/settings', { monthStart: 15 })
  const d = await c.call('GET', '/dashboard'); eq(d.from, '2026-11-15'); eq(d.to, '2026-12-14')
})

test('relatórios e filtros', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account(), k = await c.card()
  await c.tx({ type: 'income', category_id: c.cat('Salário', 'income'), amount_cents: 200000, status: 'recebida', account_id: a.id })
  await c.tx({ amount_cents: 30000, status: 'pago', account_id: a.id, payment_method: 'pix' })
  await c.tx({ amount_cents: 20000, card_id: k.id, status: 'fatura', category_id: c.cat('Roupas') })
  await c.tx({ amount_cents: 9000, date: '2026-12-20' })
  await c.tx({ amount_cents: 7000, status: 'cancelado' })
  const q = 'from=2026-12-01&to=2026-12-31'
  const r = await c.call('GET', `/reports?${q}`)
  eq(r.income, 200000); eq(r.expense, 50000); eq(r.savings_rate, 0.75); eq(r.cards[0].total, 20000)
  assert.deepEqual(r.methods.map((m: any) => m.key), ['pix', 'credito'])
  eq((await c.call('GET', `/reports?${q}&status=ativos`)).expense, 59000)
  eq((await c.call('GET', `/reports?${q}&card=${k.id}`)).expense, 20000)
  eq((await c.call('GET', `/reports?${q}&category=${c.cat('Alimentação')}`)).expense, 30000)
  eq((await c.list('status=cancelado')).length, 1); eq((await c.list('q=roupas')).length, 1); eq((await c.list('q=90,00')).length, 1)
  const file = await buildXlsx(ExcelJS, r, (await c.call('GET', '/dashboard')).net_worth, 'BRL'), sheet = await readRows(ExcelJS, 'x.xlsx', file)
  eq(sheet[0][0], 'Indicador'); eq(sheet[1][0], 'Receitas do período')
  const ins = await c.call('GET', '/insights'); assert.ok(ins.health.score > 0); assert.ok(ins.items.some((i: any) => i.key === 'top'))
})

test('sem dados, a análise não inventa', async () => {
  const c = await (await setup()).client('a@a.com'), r = await c.call('GET', '/insights')
  eq(r.items.length, 0); eq(r.health.score, null)
})

test('histórico restaura exclusões e edições', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account(), { id } = await c.tx({ status: 'pago', account_id: a.id, amount_cents: 1500 })
  await c.call('DELETE', `/transactions/${id}`); eq(await c.balance(a.id), 100000)
  const h = (await c.call('GET', '/history')).items[0]; eq(h.action, 'excluiu'); eq(h.restorable, true)
  await c.call('POST', `/history/${h.id}/restore`); eq(await c.balance(a.id), 98500)
})

test('categorias: excluir exige destino', async () => {
  const c = await (await setup()).client('a@a.com'); await c.tx({})
  const top = c.cat('Alimentação')
  await c.call('DELETE', `/categories/${top}`, undefined, 409)
  await c.call('DELETE', `/categories/${top}?move_to=${c.cat('Gastos diversos')}`)
  eq((await c.list())[0].category_name, 'Gastos diversos')
})

test('isolamento entre usuários, sessão e origem', async () => {
  const s = await setup(), a = await s.client('a@a.com'), b = await s.client('b@b.com'), acc = await a.account(), { id } = await a.tx({})
  eq((await b.list()).length, 0)
  await b.call('GET', `/transactions/${id}`, undefined, 404)
  await b.call('DELETE', `/transactions/${id}`, undefined, 404)
  await b.call('GET', `/accounts/${acc.id}/statement`, undefined, 404)
  await b.tx({ status: 'pago', account_id: acc.id }, 404)
  await b.tx({ category_id: a.cat('Supermercado') }, 404)
  eq((await s.app.request('/api/accounts')).status, 401)
  // Outro site não recebe permissão do navegador, e sem o código da sessão a API recusa.
  const evil = await s.app.request('/api/accounts', { headers: { origin: 'https://mal.com' } }); eq(evil.status, 401); eq(evil.headers.get('access-control-allow-origin'), null)
  eq((await s.app.request('/api/accounts', { headers: { authorization: `Bearer ${a.token}x` } })).status, 401)
  eq((await s.app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'a@a.com', password: 'errada' }) })).status, 401)
  const u = (await s.db.get('SELECT password_hash FROM users'))!; assert.match(u.password_hash, /^scrypt\$/)
  await a.call('POST', '/auth/me/delete', { current: 'senha-segura' }); eq((await s.db.get('SELECT count(*) n FROM transactions'))!.n, 0)
})

test('backup restaura em outra conta sem perder nem misturar dados', async () => {
  const s = await setup(), a = await s.client('a@a.com'), b = await s.client('b@b.com'), acc = await a.account(), k = await a.card()
  await a.tx({ installments: 3, amount_cents: 10000, card_id: k.id, status: 'fatura' })
  const { id } = await a.tx({ recurrence: 'mensal', account_id: acc.id })
  const png = new FormData(); png.set('file', new File([Buffer.from('89504e470d0a1a0a', 'hex')], 'nota.png')); await a.call('POST', `/transactions/${id}/attachments`, png)
  const bad = new FormData(); bad.set('file', new File(['<script>'], 'x.png')); await a.call('POST', `/transactions/${id}/attachments`, bad, 400)
  const text = await (await a.raw('GET', '/backup')).text()
  const up = (t: string) => { const f = new FormData(); f.set('file', new File([t], 'b.json')); return f }
  await b.account('Antiga', 1)
  await b.call('POST', '/restore', up(text.replace('"amount_cents":3334', '"amount_cents":-5')), 400)
  eq((await b.call('GET', '/accounts'))[0].name, 'Antiga') // falhou: nada mudou
  await b.call('POST', '/restore', up(text))
  const [da, dbb] = [await a.call('GET', '/dashboard'), await b.call('GET', '/dashboard')]
  for (const x of ['balance', 'expense', 'card_used', 'committed', 'committed_future']) eq(dbb[x], da[x], x)
  eq((await b.list()).length, (await a.list()).length); eq((await a.list()).length, 16)
})

test('importação: leitura, categorias, duplicados', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account()
  const rows = await readRows(ExcelJS, 'e.csv', Buffer.from('Data;Descrição;Valor\n01/12/2026;Uber viagem;-20,00\n', 'latin1')); eq(rows[0][1], 'Descrição')
  const row = { date: '2026-12-01', name: 'Uber viagem', amount_cents: 2000, type: 'expense' }
  const [p] = await c.call('POST', '/import/preview', { account_id: a.id, rows: [row] }); eq(p.duplicate, false); eq(p.category_id, c.cat('Aplicativos de transporte'))
  await c.call('POST', '/import', { account_id: a.id, rows: [{ ...row, category_id: p.category_id }] }); eq(await c.balance(a.id), 98000)
  eq((await c.call('POST', '/import/preview', { account_id: a.id, rows: [row] }))[0].duplicate, true)
})

test('acessos ao mesmo tempo: sem pagamento em dobro, recorrência repetida ou conta duplicada', async () => {
  const s = await setup(), c = await s.client('a@a.com'), a = await c.account(), k = await c.card()
  await c.tx({ card_id: k.id, status: 'fatura', payment_method: 'credito', amount_cents: 10000 })
  const v = (await c.call('GET', '/cards'))[0].invoices.find((x: any) => x.total === 10000)
  const pay = () => c.raw('POST', `/invoices/${v.id}/pay`, { account_id: a.id, amount_cents: 10000, date: '2026-12-10' })
  const codes = (await Promise.all([pay(), pay(), pay()])).map((r) => r.status).sort(); assert.deepEqual(codes, [201, 400, 400]); eq(await c.balance(a.id), 90000)
  await c.tx({ name: 'Aluguel', recurrence: 'mensal' }); const before = (await c.list()).length
  setToday('2027-02-10'); await Promise.all([c.list(), c.list(), c.list()]); eq((await c.list()).length, before + 2)
  const reg = () => s.app.request('/api/auth/register', { method: 'POST', body: JSON.stringify({ name: 'X', email: 'x@x.com', password: 'senha-segura' }) })
  assert.deepEqual((await Promise.all([reg(), reg()])).map((r) => r.status).sort(), [201, 409])
})

test('muitas senhas erradas bloqueiam o e-mail', async () => {
  const s = await setup(); await s.client('a@a.com')
  const login = (password: string) => s.app.request('/api/auth/login', { method: 'POST', body: JSON.stringify({ email: 'a@a.com', password }) })
  for (let i = 0; i < 10; i++) eq((await login('errada')).status, 401)
  eq((await login('senha-segura')).status, 429)
})

test('importação de 5.000 linhas', async () => {
  const c = await (await setup()).client('a@a.com'), a = await c.account('Banco', 0)
  const rows = Array.from({ length: 5000 }, (_, i) => ({ date: `2026-0${1 + (i % 9)}-15`, name: `Item ${i}`, amount_cents: 100, type: 'expense', category_id: c.cat('Padaria') }))
  await c.call('POST', '/import', { account_id: a.id, rows }); eq(await c.balance(a.id), -500000)
})
