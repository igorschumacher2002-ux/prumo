import { Hono } from 'hono'
import { z } from 'zod'
import { ymAdd } from '../../shared/dates.ts'
import { invoiceDates } from '../../shared/invoice.ts'
import { type DB, newId, nowIso, type Row } from '../db.ts'
import * as E from '../entries.ts'
import { health, insights, notifications, projection } from '../insights.ts'
import { Ledger } from '../ledger.ts'
import { audit, bad, body, type Env, getSettings, HttpError, own, today, zColor, zDate, zId, zMoney, zMonth, zName, zOptId, zPositive, zSettings, zSigned, zText } from '../lib.ts'

const zScope = z.enum(['one', 'future', 'all']).default('one')

export function coreRoutes(db: DB) {
  const r = new Hono<Env>()
  const L = (uid: string) => Ledger.load(db, uid)
  const strip = ({ schedule: _s, ...d }: Row) => d

  // ---------- Leituras calculadas ----------
  r.get('/dashboard', async (c) => { const l = await L(c.get('uid')), m = zMonth.optional().parse(c.req.query('month')); return c.json({ ...l.dashboard(m), health: health(l), insights: insights(l).slice(0, 3) }) })
  r.get('/insights', async (c) => { const l = await L(c.get('uid')); return c.json({ items: insights(l), health: health(l), projection: projection(l) }) })
  r.get('/notifications', async (c) => c.json(notifications(await L(c.get('uid')))))
  r.post('/notifications/dismiss', async (c) => {
    const { keys } = await body(c, z.object({ keys: z.array(z.string().max(200)).max(200) }))
    for (const k of keys) await db.run('INSERT INTO dismissals (user_id, key) VALUES (?,?) ON CONFLICT DO NOTHING', c.get('uid'), k)
    return c.json({ ok: true })
  })
  r.get('/calendar', async (c) => c.json((await L(c.get('uid'))).calendar(zMonth.parse(c.req.query('month')))))
  r.put('/settings', async (c) => {
    const uid = c.get('uid'), patch = await body(c, zSettings.partial()), raw = await c.req.json<Row>()
    // zod aplica os padrões também no parcial; por isso só entram as chaves realmente enviadas.
    const next = zSettings.parse({ ...await getSettings(db, uid), ...Object.fromEntries(Object.entries(patch).filter(([k]) => k in raw)) })
    await db.run('UPDATE users SET settings=? WHERE id=?', JSON.stringify(next), uid)
    return c.json(next)
  })

  // ---------- Contas ----------
  const zAccount = z.object({ name: zName, institution: zText, type: z.enum(['corrente', 'poupanca', 'digital', 'dinheiro', 'beneficio', 'investimento']), initial_cents: zSigned, color: zColor, in_total: z.boolean(), archived: z.boolean().default(false) })
  const flags = (i: Row): Row => ({ ...i, ...('in_total' in i && { in_total: +i.in_total }), archived: +i.archived })
  r.get('/accounts', async (c) => c.json((await L(c.get('uid'))).accountViews()))
  r.post('/accounts', async (c) => {
    const uid = c.get('uid'), i = await body(c, zAccount)
    return c.json(await db.tx(async () => { const a = await db.insert('accounts', { id: newId(), user_id: uid, ...flags(i), created_at: nowIso() }); await audit(db, uid, 'accounts', 'criou', `Conta "${i.name}"`, null, a); return a }), 201)
  })
  r.put('/accounts/:id', async (c) => {
    const uid = c.get('uid'), id = c.req.param('id'), i = await body(c, zAccount)
    return c.json(await db.tx(async () => {
      const old = await own(db, 'accounts', uid, id, 'Conta')
      if ((old.type === 'investimento') !== (i.type === 'investimento') && (await L(uid)).moves.some((m) => m.account_id === id)) bad('Uma conta com movimentações não pode passar a ser (ou deixar de ser) de investimento')
      await db.update('accounts', uid, id, flags(i)); const a = await own(db, 'accounts', uid, id)
      await audit(db, uid, 'accounts', 'editou', `Conta "${i.name}"`, old, a); return a
    }))
  })
  r.delete('/accounts/:id', async (c) => {
    const uid = c.get('uid'), a = await own(db, 'accounts', uid, c.req.param('id'), 'Conta')
    const refs = [['transactions', 'account_id'], ['transactions', 'dest_account_id'], ['transfers', 'from_account_id'], ['transfers', 'to_account_id'], ['invoice_payments', 'account_id'], ['adjustments', 'account_id'], ['debts', 'account_id'], ['goals', 'account_id']]
    if (await db.get(`SELECT 1 one WHERE ${refs.map(([t, k]) => `EXISTS (SELECT 1 FROM ${t} WHERE ${k}=?)`).join(' OR ')}`, ...refs.map(() => a.id))) throw new HttpError(409, 'Esta conta tem movimentações ou vínculos. Arquive-a para preservar o histórico.')
    await db.tx(async () => { await db.run('DELETE FROM accounts WHERE id=?', a.id); await audit(db, uid, 'accounts', 'excluiu', `Conta "${a.name}"`, a, null) })
    return c.json({ ok: true })
  })
  r.get('/accounts/:id/statement', async (c) => { const uid = c.get('uid'); await own(db, 'accounts', uid, c.req.param('id'), 'Conta'); return c.json((await L(uid)).statement(c.req.param('id')).slice(0, 1000)) })
  r.post('/accounts/:id/adjust', async (c) => {
    const uid = c.get('uid'), a = await own(db, 'accounts', uid, c.req.param('id'), 'Conta')
    const i = await body(c, z.object({ balance_cents: zSigned, description: zText }))
    return c.json(await db.tx(async () => {
      const diff = i.balance_cents - (await L(uid)).balance(a.id)
      if (!diff) bad('O saldo informado já é o saldo atual')
      const row = await db.insert('adjustments', { id: newId(), user_id: uid, account_id: a.id, amount_cents: diff, date: today(), description: i.description || (a.type === 'investimento' ? 'Atualização de valor' : 'Ajuste de saldo'), created_at: nowIso() })
      await audit(db, uid, 'adjustments', 'criou', `Ajuste em "${a.name}"`, null, row); return row
    }), 201)
  })
  r.delete('/adjustments/:id', async (c) => {
    const uid = c.get('uid'), a = await own(db, 'adjustments', uid, c.req.param('id'), 'Ajuste')
    await db.tx(async () => { await db.run('DELETE FROM adjustments WHERE id=?', a.id); await audit(db, uid, 'adjustments', 'excluiu', a.description, a, null) })
    return c.json({ ok: true })
  })

  // ---------- Transferências ----------
  const zTransfer = z.object({ from_account_id: zId, to_account_id: zId, amount_cents: zPositive, date: zDate, description: zText })
  const checkTransfer = async (uid: string, i: z.infer<typeof zTransfer>) => {
    await own(db, 'accounts', uid, i.from_account_id, 'Conta de origem'); await own(db, 'accounts', uid, i.to_account_id, 'Conta de destino')
    if (i.from_account_id === i.to_account_id) bad('Escolha contas diferentes')
    if (i.date > today()) bad('A data da transferência não pode ser futura')
  }
  r.get('/transfers', async (c) => c.json(await db.all(`SELECT t.*, a.name from_name, b.name to_name FROM transfers t JOIN accounts a ON a.id=t.from_account_id JOIN accounts b ON b.id=t.to_account_id WHERE t.user_id=? ORDER BY t.date DESC, t.created_at DESC LIMIT 500`, c.get('uid'))))
  r.post('/transfers', async (c) => {
    const uid = c.get('uid'), i = await body(c, zTransfer); await checkTransfer(uid, i)
    return c.json(await db.tx(async () => { const t = await db.insert('transfers', { id: newId(), user_id: uid, ...i, created_at: nowIso() }); await audit(db, uid, 'transfers', 'criou', `Transferência${i.description ? ` "${i.description}"` : ''}`, null, t); return t }), 201)
  })
  r.put('/transfers/:id', async (c) => {
    const uid = c.get('uid'), id = c.req.param('id'), i = await body(c, zTransfer); await checkTransfer(uid, i)
    return c.json(await db.tx(async () => {
      const old = await own(db, 'transfers', uid, id, 'Transferência'); await db.update('transfers', uid, id, i)
      await db.run('UPDATE goal_contributions SET amount_cents=CASE WHEN amount_cents<0 THEN -(?::bigint) ELSE ?::bigint END, date=? WHERE transfer_id=?', i.amount_cents, i.amount_cents, i.date, id)
      const t = await own(db, 'transfers', uid, id); await audit(db, uid, 'transfers', 'editou', 'Transferência', old, t); return t
    }))
  })
  r.delete('/transfers/:id', async (c) => {
    const uid = c.get('uid'), t = await own(db, 'transfers', uid, c.req.param('id'), 'Transferência')
    await db.tx(async () => { await db.run('DELETE FROM transfers WHERE id=?', t.id); await audit(db, uid, 'transfers', 'excluiu', 'Transferência', t, null) })
    return c.json({ ok: true })
  })

  // ---------- Categorias ----------
  const zCategory = z.object({ name: zName, icon: z.string().max(30).default('more'), color: zColor })
  r.get('/categories', async (c) => c.json(await db.all(`SELECT c.*, (SELECT count(*) FROM transactions t WHERE t.category_id=c.id) uses FROM categories c WHERE user_id=? ORDER BY sort, name`, c.get('uid'))))
  r.post('/categories', async (c) => {
    const uid = c.get('uid'), i = await body(c, zCategory.extend({ kind: z.enum(['income', 'expense']), parent_id: zOptId, investment: z.boolean().default(false) }))
    const parent = i.parent_id ? await own(db, 'categories', uid, i.parent_id, 'Categoria') : null
    if (parent && (parent.parent_id || parent.kind !== i.kind)) bad('Categoria principal inválida')
    const { investment, ...x } = i
    return c.json(await db.tx(async () => {
      const row = await db.insert('categories', { id: newId(), user_id: uid, ...x, nature: parent?.nature ?? (investment && i.kind === 'expense' ? 'investimento' : 'consumo'), ...(parent && { icon: parent.icon, color: parent.color }), sort: 1000 })
      await audit(db, uid, 'categories', 'criou', `Categoria "${i.name}"`, null, row); return row
    }), 201)
  })
  r.put('/categories/:id', async (c) => {
    const uid = c.get('uid'), id = c.req.param('id'), i = await body(c, zCategory)
    return c.json(await db.tx(async () => {
      const old = await own(db, 'categories', uid, id, 'Categoria'); await db.update('categories', uid, id, i)
      if (!old.parent_id) await db.run('UPDATE categories SET icon=?, color=? WHERE parent_id=? AND user_id=?', i.icon, i.color, id, uid)
      const row = await own(db, 'categories', uid, id); await audit(db, uid, 'categories', 'editou', `Categoria "${i.name}"`, old, row); return row
    }))
  })
  r.delete('/categories/:id', async (c) => {
    const uid = c.get('uid'), cat = await own(db, 'categories', uid, c.req.param('id'), 'Categoria'), to = c.req.query('move_to')
    const ids = [cat.id, ...(await db.all('SELECT id FROM categories WHERE parent_id=?', cat.id)).map((x) => x.id)]
    const uses = (await db.get(`SELECT count(*) n FROM transactions WHERE category_id IN (${ids.map(() => '?').join(',')})`, ...ids))!.n
    if (uses && !to) throw new HttpError(409, `Há ${uses} lançamento(s) nesta categoria. Escolha para onde movê-los.`)
    await db.tx(async () => {
      if (to) {
        const dest = await own(db, 'categories', uid, to, 'Categoria de destino')
        if (ids.includes(dest.id) || dest.kind !== cat.kind) bad('Categoria de destino inválida')
        if ((dest.nature === 'investimento') !== (cat.nature === 'investimento')) bad('Lançamentos de investimento só podem ir para outra categoria de investimento')
        for (const id of ids) {
          await db.run('UPDATE transactions SET category_id=? WHERE category_id=? AND user_id=?', dest.id, id, uid)
          await db.run(`UPDATE recurrences SET template=jsonb_set(template::jsonb,'{category_id}',to_jsonb(?::text))::text WHERE user_id=? AND template::jsonb->>'category_id'=?`, dest.id, uid, id)
        }
      }
      for (const id of ids.reverse()) await db.run('DELETE FROM categories WHERE id=?', id)
      await audit(db, uid, 'categories', 'excluiu', `Categoria "${cat.name}"`, cat, null)
    })
    return c.json({ ok: true })
  })

  // ---------- Cartões e faturas ----------
  const zDay = z.number().int().min(1, 'Dia inválido').max(31, 'Dia inválido')
  const zCard = z.object({ name: zName, bank: zText, brand: zText, limit_cents: zPositive, closing_day: zDay, due_day: zDay, color: zColor, archived: z.boolean().default(false) })
  r.get('/cards', async (c) => c.json((await L(c.get('uid'))).cardViews(zMonth.optional().parse(c.req.query('month')))))
  r.post('/cards', async (c) => {
    const uid = c.get('uid'), i = await body(c, zCard)
    return c.json(await db.tx(async () => { const k = await db.insert('cards', { id: newId(), user_id: uid, ...flags(i), created_at: nowIso() }); await audit(db, uid, 'cards', 'criou', `Cartão "${i.name}"`, null, k); return k }), 201)
  })
  r.put('/cards/:id', async (c) => {
    const uid = c.get('uid'), id = c.req.param('id'), i = await body(c, zCard)
    return c.json(await db.tx(async () => {
      const old = await own(db, 'cards', uid, id, 'Cartão'); await db.update('cards', uid, id, flags(i)); const k = await own(db, 'cards', uid, id)
      // Faturas já fechadas ou com pagamento mantêm as datas originais.
      if (old.closing_day !== i.closing_day || old.due_day !== i.due_day)
        for (const v of await db.all('SELECT * FROM invoices v WHERE card_id=? AND closing_date>? AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id=v.id)', id, today()))
          await db.update('invoices', uid, v.id, invoiceDates(v.ref, i.closing_day, i.due_day))
      await audit(db, uid, 'cards', 'editou', `Cartão "${i.name}"`, old, k); return k
    }))
  })
  r.delete('/cards/:id', async (c) => {
    const uid = c.get('uid'), k = await own(db, 'cards', uid, c.req.param('id'), 'Cartão')
    if (await db.get('SELECT 1 FROM transactions WHERE card_id=? LIMIT 1', k.id) || await db.get('SELECT 1 FROM invoice_payments p JOIN invoices v ON v.id=p.invoice_id WHERE v.card_id=?', k.id)) throw new HttpError(409, 'Este cartão tem compras registradas. Arquive-o para preservar o histórico.')
    await db.tx(async () => { await db.run('DELETE FROM cards WHERE id=?', k.id); await audit(db, uid, 'cards', 'excluiu', `Cartão "${k.name}"`, k, null) })
    return c.json({ ok: true })
  })
  r.get('/invoices/:id', async (c) => {
    const uid = c.get('uid'), l = await L(uid), v = l.invoices.find((x) => x.id === c.req.param('id'))
    if (!v) throw new HttpError(404, 'Fatura não encontrada')
    const items = l.txs.filter((t) => t.invoice_id === v.id)
    return c.json({ ...v, items, categories: l.byCategory(items.filter((t) => t.status !== 'cancelado')), payments: l.payments.filter((p) => p.invoice_id === v.id).map((p) => ({ ...p, account_name: l.accounts.find((a) => a.id === p.account_id)?.name })) })
  })
  r.post('/invoices/:id/pay', async (c) => {
    const uid = c.get('uid'), id = c.req.param('id'), i = await body(c, z.object({ account_id: zId, amount_cents: zPositive, date: zDate }))
    return c.json(await db.tx(async () => {
      const v = (await L(uid)).invoices.find((x) => x.id === id)
      if (!v) throw new HttpError(404, 'Fatura não encontrada')
      await own(db, 'accounts', uid, i.account_id, 'Conta')
      if (i.date > today()) bad('A data do pagamento não pode ser futura')
      if (i.amount_cents > v.remaining) bad('O pagamento é maior que o valor em aberto da fatura')
      const p = await db.insert('invoice_payments', { id: newId(), user_id: uid, invoice_id: id, ...i, created_at: nowIso() })
      await audit(db, uid, 'invoice_payments', 'pagou', `Fatura ${v.card_name} ${v.label}`, null, p); return p
    }), 201)
  })
  r.delete('/invoice-payments/:id', async (c) => {
    const uid = c.get('uid'), p = await own(db, 'invoice_payments', uid, c.req.param('id'), 'Pagamento')
    await db.tx(async () => { await db.run('DELETE FROM invoice_payments WHERE id=?', p.id); await audit(db, uid, 'invoice_payments', 'excluiu', 'Pagamento de fatura', p, null) })
    return c.json({ ok: true })
  })

  // ---------- Lançamentos ----------
  const filters = (q: Record<string, string | undefined>) => ({ from: q.from, to: q.to, type: q.type, category: q.category, account: q.account, card: q.card, status: q.status, method: q.method, q: q.q?.slice(0, 200) })
  r.get('/transactions', async (c) => {
    const q = c.req.query(), list = (await L(c.get('uid'))).filter(filters(q)), page = Math.max(1, Number(q.page) || 1), size = Math.min(200, Number(q.size) || 50)
    const key: Record<string, (t: Row) => any> = { name: (t) => t.name.toLowerCase(), amount: (t) => t.amount_cents, date: (t) => t.date }
    const f = key[q.sort ?? ''] ?? key.date, dir = q.dir === 'asc' ? 1 : -1
    if (q.sort || q.dir) list.sort((a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0) * dir)
    const live = list.filter((t) => t.status !== 'cancelado'), sum = (type: string, done: boolean) => live.filter((t) => t.type === type && t.realized === done).reduce((s, t) => s + t.amount_cents, 0)
    return c.json({ items: list.slice((page - 1) * size, page * size), total: list.length, page, size, totals: { income: sum('income', true), income_expected: sum('income', false), expense: sum('expense', true), expense_pending: sum('expense', false) } })
  })
  r.get('/transactions/:id', async (c) => {
    const t = (await L(c.get('uid'))).txs.find((x) => x.id === c.req.param('id'))
    if (!t) throw new HttpError(404, 'Lançamento não encontrado')
    return c.json({ ...t, files: await db.all('SELECT id, filename, mime, size FROM attachments WHERE transaction_id=?', t.id) })
  })
  r.post('/transactions', async (c) => { const rows = await E.createEntry(db, c.get('uid'), await body(c, E.zEntry)); return c.json({ id: rows[0].id, count: rows.length }, 201) })
  r.put('/transactions/:id', async (c) => c.json(await E.updateEntry(db, c.get('uid'), c.req.param('id'), await body(c, E.zEntry), zScope.parse(c.req.query('scope')))))
  r.delete('/transactions/:id', async (c) => c.json({ deleted: await E.deleteEntry(db, c.get('uid'), c.req.param('id'), zScope.parse(c.req.query('scope'))) }))
  r.post('/transactions/:id/settle', async (c) => c.json(await E.settleEntry(db, c.get('uid'), c.req.param('id'), await body(c, z.object({ date: zDate, account_id: z.string({ error: 'Escolha a conta' }).min(1, 'Escolha a conta'), amount_cents: zPositive.optional() })))))
  r.post('/transactions/:id/unsettle', async (c) => c.json(await E.unsettleEntry(db, c.get('uid'), c.req.param('id'))))
  r.post('/transactions/:id/duplicate', async (c) => c.json(await E.duplicateEntry(db, c.get('uid'), c.req.param('id')), 201))
  r.get('/recurrences', async (c) => c.json((await db.all(`SELECT r.*, (SELECT min(date) FROM transactions t WHERE t.recurrence_id=r.id AND t.date>=? AND t.status<>'cancelado') next
    FROM recurrences r WHERE user_id=? AND active=1 ORDER BY type DESC, name`, today(), c.get('uid'))).map(({ template, ...x }) => ({ ...x, amount_cents: JSON.parse(template).amount_cents }))))
  r.delete('/recurrences/:id', async (c) => c.json({ deleted: await E.stopRecurrence(db, c.get('uid'), c.req.param('id')) }))

  // ---------- Dívidas ----------
  r.get('/debts', async (c) => {
    const list = (await L(c.get('uid'))).debtViews(), sum = (k: string): number => list.reduce((s, d) => s + d[k], 0), open = list.filter((d) => d.remaining)
    const paid = sum('paid'), remaining = sum('remaining')
    const byMonth = new Map<string, number>()
    for (const d of open) for (const s of d.schedule) byMonth.set(s.date.slice(0, 7), (byMonth.get(s.date.slice(0, 7)) ?? 0) + s.amount_cents)
    const months = [...byMonth.keys()].sort(), schedule: Row[] = []
    if (months.length) { let left = remaining; for (let m = months[0]; m <= months.at(-1)!; m = ymAdd(m, 1)) schedule.push({ month: m, due: byMonth.get(m) ?? 0, left: (left -= byMonth.get(m) ?? 0) }) }
    return c.json({ items: list.map(strip), paid, remaining, total: paid + remaining, progress: paid + remaining ? paid / (paid + remaining) : 0, end_date: open.map((d) => d.end_date).sort().at(-1) ?? null, schedule, upcoming: open.map((d) => ({ debt_id: d.id, name: d.name, ...d.next })).sort((a, b) => a.date.localeCompare(b.date)) })
  })
  r.get('/debts/:id', async (c) => {
    const l = await L(c.get('uid')), d = l.debtViews().find((x: Row) => x.id === c.req.param('id'))
    if (!d) throw new HttpError(404, 'Dívida não encontrada')
    return c.json({ ...d, items: l.txs.filter((t) => t.debt_id === d.id).reverse() })
  })
  r.post('/debts', async (c) => c.json(await E.createDebt(db, c.get('uid'), await body(c, E.zDebt)), 201))
  r.put('/debts/:id', async (c) => c.json(await E.updateDebt(db, c.get('uid'), c.req.param('id'), await body(c, E.zDebt))))
  r.delete('/debts/:id', async (c) => { await E.deleteDebt(db, c.get('uid'), c.req.param('id')); return c.json({ ok: true }) })
  r.post('/debts/:id/prepay', async (c) => c.json(await E.prepayDebt(db, c.get('uid'), c.req.param('id'), await body(c, z.object({ count: z.number().int().min(1).max(600), amount_cents: zPositive, account_id: zId, date: zDate }))), 201))

  // ---------- Orçamento ----------
  r.get('/budgets', async (c) => c.json((await L(c.get('uid'))).budgetView(zMonth.parse(c.req.query('month')))))
  r.put('/budgets', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ month: zMonth, category_id: zId, limit_cents: zMoney }))
    if ((await own(db, 'categories', uid, i.category_id, 'Categoria')).kind !== 'expense') bad('Só é possível planejar categorias de despesa')
    if (i.limit_cents === 0) await db.run('DELETE FROM budgets WHERE user_id=? AND month=? AND category_id=?', uid, i.month, i.category_id)
    else await db.run('INSERT INTO budgets (id,user_id,month,category_id,limit_cents) VALUES (?,?,?,?,?) ON CONFLICT (user_id,month,category_id) DO UPDATE SET limit_cents=excluded.limit_cents', newId(), uid, i.month, i.category_id, i.limit_cents)
    return c.json({ ok: true })
  })
  r.post('/budgets/copy', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ month: zMonth }))
    const src = (await db.get('SELECT max(month) m FROM budgets WHERE user_id=? AND month<?', uid, i.month))?.m
    if (!src) bad('Não há planejamento anterior para copiar')
    const rows = await db.all('SELECT * FROM budgets WHERE user_id=? AND month=?', uid, src)
    await db.tx(async () => { for (const b of rows) await db.run('INSERT INTO budgets (id,user_id,month,category_id,limit_cents) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING', newId(), uid, i.month, b.category_id, b.limit_cents) })
    return c.json({ copied: rows.length })
  })

  // ---------- Metas ----------
  const zGoal = z.object({ name: zName, icon: z.string().max(30).default('target'), target_cents: zPositive, initial_cents: zMoney.default(0), deadline: zDate.nullish(), monthly_cents: zMoney.default(0), account_id: zOptId })
  r.get('/goals', async (c) => c.json((await L(c.get('uid'))).goalViews()))
  r.post('/goals', async (c) => {
    const uid = c.get('uid'), i = await body(c, zGoal); if (i.account_id) await own(db, 'accounts', uid, i.account_id, 'Conta')
    return c.json(await db.tx(async () => { const g = await db.insert('goals', { id: newId(), user_id: uid, ...i, created_at: nowIso() }); await audit(db, uid, 'goals', 'criou', `Meta "${i.name}"`, null, g); return g }), 201)
  })
  r.put('/goals/:id', async (c) => {
    const uid = c.get('uid'), id = c.req.param('id'), i = await body(c, zGoal); if (i.account_id) await own(db, 'accounts', uid, i.account_id, 'Conta')
    return c.json(await db.tx(async () => { const old = await own(db, 'goals', uid, id, 'Meta'); await db.update('goals', uid, id, { ...i, deadline: i.deadline ?? null }); const g = await own(db, 'goals', uid, id); await audit(db, uid, 'goals', 'editou', `Meta "${i.name}"`, old, g); return g }))
  })
  r.delete('/goals/:id', async (c) => {
    const uid = c.get('uid'), g = await own(db, 'goals', uid, c.req.param('id'), 'Meta')
    await db.tx(async () => { await db.run('DELETE FROM goals WHERE id=?', g.id); await audit(db, uid, 'goals', 'excluiu', `Meta "${g.name}"`, g, null) })
    return c.json({ ok: true })
  })
  /** Com conta de origem e meta vinculada a outra conta, o aporte vira uma transferência real. */
  r.post('/goals/:id/contribute', async (c) => {
    const uid = c.get('uid'), g = await own(db, 'goals', uid, c.req.param('id'), 'Meta')
    const i = await body(c, z.object({ amount_cents: zPositive, withdraw: z.boolean().default(false), date: zDate, note: zText, account_id: zOptId }))
    if (i.date > today()) bad('A data não pode ser futura')
    return c.json(await db.tx(async () => {
      let transfer_id: string | null = null
      if (i.account_id && g.account_id && i.account_id !== g.account_id) {
        await own(db, 'accounts', uid, i.account_id, 'Conta')
        const [from, to] = i.withdraw ? [g.account_id, i.account_id] : [i.account_id, g.account_id]
        transfer_id = (await db.insert('transfers', { id: newId(), user_id: uid, from_account_id: from, to_account_id: to, amount_cents: i.amount_cents, date: i.date, description: `Meta: ${g.name}`, created_at: nowIso() })).id
      }
      const row = await db.insert('goal_contributions', { id: newId(), user_id: uid, goal_id: g.id, transfer_id, amount_cents: i.withdraw ? -i.amount_cents : i.amount_cents, date: i.date, note: i.note, created_at: nowIso() })
      await audit(db, uid, 'goal_contributions', 'criou', `${i.withdraw ? 'Resgate' : 'Aporte'} na meta "${g.name}"`, null, row); return row
    }), 201)
  })
  r.delete('/contributions/:id', async (c) => {
    const uid = c.get('uid'), x = await own(db, 'goal_contributions', uid, c.req.param('id'), 'Aporte')
    await db.tx(async () => { await db.run('DELETE FROM goal_contributions WHERE id=?', x.id); if (x.transfer_id) await db.run('DELETE FROM transfers WHERE id=?', x.transfer_id); await audit(db, uid, 'goal_contributions', 'excluiu', 'Aporte em meta', x, null) })
    return c.json({ ok: true })
  })

  // ---------- Relatórios ----------
  r.get('/reports', async (c) => { const q = c.req.query(), { from, to } = z.object({ from: zDate, to: zDate }).parse(q); if (from > to) bad('A data inicial é posterior à final'); return c.json((await L(c.get('uid'))).report({ ...filters(q), from, to })) })

  // ---------- Histórico ----------
  const RESTORABLE = new Set(['transactions', 'transfers', 'invoice_payments', 'adjustments', 'accounts', 'cards', 'goals'])
  r.get('/history', async (c) => {
    const uid = c.get('uid'), entity = c.req.query('entity') ?? '', id = c.req.query('id') ?? '', page = Math.max(1, Number(c.req.query('page')) || 1)
    const rows = await db.all(`SELECT * FROM audit_log WHERE user_id=? AND (?::text='' OR entity=?) AND (?::text='' OR entity_id=?) ORDER BY seq DESC LIMIT 51 OFFSET ?`, uid, entity, entity, id, id, (page - 1) * 50)
    const found = new Set<string>()
    for (const t of new Set(rows.map((h) => h.entity))) if (RESTORABLE.has(t)) {
      const ids = rows.filter((h) => h.entity === t).map((h) => h.entity_id)
      for (const x of await db.all(`SELECT id FROM ${t} WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids)) found.add(x.id)
    }
    return c.json({ more: rows.length > 50, items: rows.slice(0, 50).map((h) => {
      const exists = found.has(h.entity_id)
      return { ...h, before: h.before && JSON.parse(h.before), after: h.after && JSON.parse(h.after), restorable: RESTORABLE.has(h.entity) && !!h.before && (h.action === 'excluiu' ? !exists : h.entity === 'transactions' && exists) }
    }) })
  })
  r.post('/history/:id/restore', async (c) => {
    const uid = c.get('uid'), h = await own(db, 'audit_log', uid, c.req.param('id'), 'Registro')
    if (!RESTORABLE.has(h.entity) || !h.before) bad('Este registro não pode ser restaurado')
    const before = JSON.parse(h.before) as Row
    try {
      await db.tx(async () => {
        const cur = await db.get(`SELECT * FROM ${h.entity} WHERE id=? AND user_id=?`, h.entity_id, uid)
        // A recorrência, dívida ou meta de origem pode não existir mais; o lançamento volta como avulso.
        for (const [k, t] of [['recurrence_id', 'recurrences'], ['debt_id', 'debts']]) if (before[k] && !await db.get(`SELECT 1 FROM ${t} WHERE id=?`, before[k])) before[k] = null
        if (cur) { const { id: _i, user_id: _u, ...cols } = before; await db.update(h.entity, uid, h.entity_id, cols) } else await db.insert(h.entity, { ...before, user_id: uid })
        await audit(db, uid, h.entity, 'restaurou', h.label, cur ?? null, before)
      })
    } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(409, 'Não foi possível restaurar: a conta, categoria ou cartão de origem não existe mais.') }
    return c.json({ ok: true })
  })
  return r
}
