import { addDays, addMonths, diffDays, monthShort, periodOf, periodRange, ymAdd, ymDiff } from '../shared/dates.ts'
import { invoiceRef } from '../shared/invoice.ts'
import type { DB, Row } from './db.ts'
import { getSettings, today as now, type Settings } from './lib.ts'

const ORDER = { accounts: 'created_at', cards: 'created_at', invoice_payments: 'date', transfers: 'created_at', adjustments: 'created_at', debts: 'created_at', budgets: 'month', categories: 'sort, name', invoices: 'closing_date', goals: 'created_at', goal_contributions: 'date DESC, created_at DESC' } as const
type Data = Record<keyof typeof ORDER, Row[]> & { settings: Settings; txs: Row[]; dismissed: Row[] }

export interface Move { account_id: string; date: string; amount: number; kind: string; label: string; id: string; created_at: string }
const sum = <T>(a: T[], f: (x: T) => number) => a.reduce((s, x) => s + f(x), 0)

/**
 * Fotografia calculada das finanças de um usuário. Nada aqui é gravado: saldos, faturas e
 * limites são sempre derivados dos lançamentos, então nunca ficam desatualizados.
 */
export class Ledger {
  today: string; settings: Settings; month: string
  accounts: Row[]; cards: Row[]; txs: Row[]; invoices: Row[]; payments: Row[]; transfers: Row[]; adjustments: Row[]; debts: Row[]; budgets: Row[]; goals: Row[]; contributions: Row[]
  dismissed: Set<string>; closing: Map<string, string>
  cats: Map<string, Row>
  moves: Move[]
  uid: string

  static load(db: DB, uid: string): Promise<Ledger> {
    return db.snapshot(async () => {
      const [settings, txs, dismissed, ...rest] = await Promise.all([
        getSettings(db, uid),
        db.all(`SELECT t.*, (SELECT count(*) FROM attachments a WHERE a.transaction_id=t.id) attachments, r.frequency recurrence, r.end_date recurrence_end, r.active recurrence_active
          FROM transactions t LEFT JOIN recurrences r ON r.id=t.recurrence_id WHERE t.user_id=? ORDER BY t.date DESC, t.created_at DESC, t.installment_no DESC, t.id`, uid),
        db.all('SELECT key FROM dismissals WHERE user_id=?', uid),
        ...Object.entries(ORDER).map(([t, order]) => db.all(`SELECT * FROM ${t} WHERE user_id=? ORDER BY ${order}`, uid)),
      ])
      return new Ledger(uid, { settings, txs, dismissed, ...Object.fromEntries(Object.keys(ORDER).map((t, i) => [t, rest[i]])) } as Data)
    })
  }

  constructor(uid: string, data: Data) {
    this.uid = uid; this.today = now(); this.settings = data.settings
    this.month = periodOf(this.today, this.settings.monthStart)
    const all = (t: keyof typeof ORDER) => data[t]
    this.goals = all('goals'); this.contributions = all('goal_contributions'); this.dismissed = new Set(data.dismissed.map((d) => d.key))
    this.closing = new Map(all('invoices').map((v) => [`${v.card_id}|${v.ref}`, v.closing_date]))
    this.accounts = all('accounts'); this.cards = all('cards'); this.payments = all('invoice_payments'); this.transfers = all('transfers')
    this.adjustments = all('adjustments'); this.debts = all('debts'); this.budgets = all('budgets')
    this.cats = new Map(all('categories').map((c) => [c.id, c]))
    const accName = new Map(this.accounts.map((a) => [a.id, a.name])), cardName = new Map(this.cards.map((c) => [c.id, c.name]))

    const raw = data.txs
    const byInvoice = new Map<string, Row[]>()
    for (const t of raw) if (t.invoice_id && t.status !== 'cancelado') (byInvoice.get(t.invoice_id) ?? byInvoice.set(t.invoice_id, []).get(t.invoice_id)!).push(t)

    this.invoices = all('invoices').map((v) => {
      const items = byInvoice.get(v.id) ?? []
      const paid = sum(this.payments.filter((p) => p.invoice_id === v.id), (p) => p.amount_cents)
      const total = sum(items, (t) => t.amount_cents)
      const assumed = sum(items.filter((t) => this.assumed(t)), (t) => t.amount_cents)
      const card = this.cards.find((c) => c.id === v.card_id)!
      const remaining = Math.max(0, total - paid)
      const closed = v.closing_date <= this.today
      const status = total > 0 && !remaining ? 'paga' : closed && remaining ? (v.due_date < this.today ? 'vencida' : 'fechada') : v.ref === this.currentRef(card) ? 'aberta' : closed ? 'fechada' : 'futura'
      return { ...v, card_name: card.name, card_color: card.color, label: monthShort(v.due_date.slice(0, 7)), total, paid, remaining, assumed: Math.max(0, assumed - paid), credit: Math.max(0, paid - total), count: items.length, status }
    })
    const inv = new Map(this.invoices.map((v) => [v.id, v]))
    this.txs = raw.map((t) => {
      const cat = this.cats.get(t.category_id)!, top = cat.parent_id ? this.cats.get(cat.parent_id)! : cat, v = t.invoice_id ? inv.get(t.invoice_id) : null
      // "atrasado" nunca é gravado: decorre da data, então vira sozinho à meia-noite.
      const state = t.status === 'cancelado' ? 'cancelado' : v ? (v.status === 'paga' ? 'pago' : v.status === 'vencida' ? 'atrasado' : 'fatura')
        : ['pendente', 'prevista'].includes(t.status) && t.date < this.today ? 'atrasado' : t.status
      return {
        ...t, state, realized: t.status !== 'cancelado' && (t.card_id ? t.date <= this.today : ['pago', 'recebida'].includes(t.status)),
        category_name: cat.name, top_id: top.id, top_name: top.name, icon: top.icon, color: top.color, nature: top.nature,
        account_name: accName.get(t.account_id) ?? null, dest_account_name: accName.get(t.dest_account_id) ?? null, card_name: cardName.get(t.card_id) ?? null,
        invoice_label: v?.label ?? null, invoice_due: v?.due_date ?? null,
      }
    })

    this.moves = []
    const mv = (account_id: string, date: string, amount: number, kind: string, label: string, r: Row) => this.moves.push({ account_id, date, amount, kind, label, id: r.id, created_at: r.created_at })
    for (const t of this.txs) {
      if (t.status === 'recebida') mv(t.account_id, t.paid_date, t.amount_cents, 'receita', t.name, t)
      if (t.status === 'pago') {
        mv(t.account_id, t.paid_date, -t.amount_cents, t.nature === 'investimento' ? 'investimento' : 'despesa', t.name, t)
        if (t.dest_account_id) mv(t.dest_account_id, t.paid_date, t.amount_cents, 'investimento', t.name, t)
      }
    }
    for (const t of this.transfers) {
      const l = t.description || 'Transferência'
      mv(t.from_account_id, t.date, -t.amount_cents, 'transferencia', `${l} → ${accName.get(t.to_account_id)}`, t)
      mv(t.to_account_id, t.date, t.amount_cents, 'transferencia', `${l} ← ${accName.get(t.from_account_id)}`, t)
    }
    for (const p of this.payments) { const v = inv.get(p.invoice_id)!; mv(p.account_id, p.date, -p.amount_cents, 'fatura', `Fatura ${v.card_name} ${v.label}`, p) }
    for (const a of this.adjustments) mv(a.account_id, a.date, a.amount_cents, 'ajuste', a.description || 'Ajuste de saldo', a)
  }

  /** Compra recorrente futura (ex.: assinatura do mês que vem) é previsão, ainda não é obrigação nem ocupa limite. */
  private assumed(t: Row) { return !t.recurrence_id || t.date <= this.today }
  range(ym: string) { return periodRange(ym, this.settings.monthStart) }
  within(from: string, to: string) { return this.txs.filter((t) => t.date >= from && t.date <= to && t.status !== 'cancelado') }
  currentRef(card: Row) {
    let ref = invoiceRef(this.today, card.closing_day)
    while ((this.closing.get(`${card.id}|${ref}`) ?? '9999') <= this.today) ref = ymAdd(ref, 1)
    return ref
  }

  // ---------- Contas ----------
  balance(id: string, at = this.today) {
    return (this.accounts.find((a) => a.id === id)?.initial_cents ?? 0) + sum(this.moves.filter((m) => m.account_id === id && m.date <= at), (m) => m.amount)
  }
  accountViews() { return this.accounts.map((a) => ({ ...a, balance: this.balance(a.id), moves_count: this.moves.filter((m) => m.account_id === a.id).length })) }
  available() { return sum(this.accounts.filter((a) => a.in_total), (a) => this.balance(a.id)) }
  invested() { return sum(this.accounts.filter((a) => a.type === 'investimento'), (a) => this.balance(a.id)) }
  statement(id: string) {
    let bal = this.accounts.find((a) => a.id === id)!.initial_cents
    return this.moves.filter((m) => m.account_id === id).sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at))
      .map((m) => ({ ...m, balance: (bal += m.amount) })).reverse()
  }

  // ---------- Cartões ----------
  cardUsed(id: string, at = this.today) {
    const spent = sum(this.txs.filter((t) => t.card_id === id && t.status !== 'cancelado' && (t.purchase_date ?? t.date) <= at && (!t.recurrence_id || t.date <= at)), (t) => t.amount_cents)
    const paid = sum(this.payments.filter((p) => p.date <= at && this.invoices.find((v) => v.id === p.invoice_id)?.card_id === id), (p) => p.amount_cents)
    return Math.max(0, spent - paid)
  }
  cardViews(ym = this.month): Row[] {
    const { from, to } = this.range(ym)
    const month = this.within(from, to).filter((t) => t.type === 'expense' && t.nature !== 'investimento')
    const total = sum(month, (t) => t.amount_cents)
    return this.cards.map((c) => {
      const used = this.cardUsed(c.id), ref = this.currentRef(c), mine = sum(month.filter((t) => t.card_id === c.id), (t) => t.amount_cents)
      const invoices = this.invoices.filter((v) => v.card_id === c.id && (v.count || v.paid))
      return {
        ...c, used, available: c.limit_cents - used, best_day: c.closing_day, current_ref: ref, month_spent: mine, month_share: total ? mine / total : 0,
        current: invoices.find((v) => v.ref === ref) ?? null, due: invoices.filter((v) => ['fechada', 'vencida'].includes(v.status)), invoices,
      }
    })
  }

  // ---------- Dívidas ----------
  debtViews(): Row[] {
    return this.debts.map((d) => {
      const items = this.txs.filter((t) => t.debt_id === d.id && t.status !== 'cancelado')
      const pending = items.filter((t) => t.status === 'pendente').sort((a, b) => a.date.localeCompare(b.date))
      const paidTx = items.filter((t) => t.status === 'pago')
      const remaining = sum(pending, (t) => t.amount_cents)
      const paid = d.installments_paid_before * d.installment_cents + sum(paidTx, (t) => t.amount_cents)
      const i = (d.interest_rate ?? 0) / 100
      const payoff = i ? Math.round(sum(pending, (t) => t.amount_cents / (1 + i) ** Math.max(0, diffDays(this.today, t.date) / 30))) : remaining
      const paidCount = d.installments_paid_before + paidTx.filter((t) => t.installment_no).length
      return {
        ...d, remaining, paid, payoff, paid_count: paidCount, remaining_count: pending.length, progress: paid + remaining ? paid / (paid + remaining) : 1,
        next: pending[0] ? { id: pending[0].id, date: pending[0].date, amount_cents: pending[0].amount_cents, no: pending[0].installment_no } : null,
        end_date: pending.at(-1)?.date ?? null, status: !pending.length ? 'quitada' : pending[0].date < this.today ? 'atrasada' : 'em dia',
        schedule: pending.map((t) => ({ id: t.id, date: t.date, amount_cents: t.amount_cents, no: t.installment_no })),
      }
    })
  }
  debtRemaining(at = this.today) {
    const start = new Map(this.debts.map((d) => [d.id, d.start_date]))
    return sum(this.txs.filter((t) => t.debt_id && t.status !== 'cancelado' && start.get(t.debt_id)! <= at && !(t.status === 'pago' && t.paid_date <= at)), (t) => t.amount_cents)
  }

  // ---------- Patrimônio ----------
  netWorth(at = this.today) {
    const accounts = sum(this.accounts.filter((a) => a.type !== 'investimento'), (a) => this.balance(a.id, at))
    const investments = sum(this.accounts.filter((a) => a.type === 'investimento'), (a) => this.balance(a.id, at))
    const cards = sum(this.cards, (c) => this.cardUsed(c.id, at)), debts = this.debtRemaining(at)
    return { accounts, investments, cards, debts, total: accounts + investments - cards - debts }
  }

  // ---------- Mês ----------
  summary(from: string, to: string, txs = this.within(from, to)) {
    const inc = txs.filter((t) => t.type === 'income'), out = txs.filter((t) => t.type === 'expense' && t.nature !== 'investimento'), inv = txs.filter((t) => t.nature === 'investimento' && t.type === 'expense')
    const amt = (l: Row[], done: boolean) => sum(l.filter((t) => t.realized === done), (t) => t.amount_cents)
    const income = amt(inc, true), expense = amt(out, true)
    return {
      income, income_expected: amt(inc, false), expense, expense_pending: amt(out, false), invested: amt(inv, true), invested_pending: amt(inv, false),
      saved: income - expense, savings_rate: income ? (income - expense) / income : null, projected: income + amt(inc, false) - expense - amt(out, false),
    }
  }
  /** Obrigações de caixa: contas pendentes (inclui atrasadas) e faturas, até a data. Compras no cartão entram só pela fatura. */
  obligations(until: string) {
    const bills = this.txs.filter((t) => t.type === 'expense' && t.status === 'pendente' && t.date <= until)
    const invoices = this.invoices.filter((v) => v.remaining > 0 && v.due_date <= until)
    return { bills, invoices, total: sum(bills, (t) => t.amount_cents) + sum(invoices, (v) => v.remaining) }
  }

  dashboard(ym = this.month) {
    const { from, to } = this.range(ym), current = this.range(this.month)
    const s = this.summary(from, to), balance = this.available()
    const due = this.obligations(current.to)
    const future = sum(this.txs.filter((t) => t.type === 'expense' && t.status === 'pendente' && t.date > current.to && this.assumed(t)), (t) => t.amount_cents)
      + sum(this.invoices.filter((v) => v.due_date > current.to), (v) => v.assumed)
    const incoming = this.txs.filter((t) => t.status === 'prevista' && t.date <= current.to)
    const expected = sum(incoming.filter((t) => t.date >= this.today), (t) => t.amount_cents)
    const inMonth = (d: string) => d >= from && d <= to
    const toPay = { bills: this.txs.filter((t) => t.type === 'expense' && t.status === 'pendente' && inMonth(t.date) && t.date >= this.today), inv: this.invoices.filter((v) => v.remaining > 0 && inMonth(v.due_date) && v.due_date >= this.today) }
    const paidBills = this.txs.filter((t) => t.type === 'expense' && t.status === 'pago' && inMonth(t.paid_date)), paidInv = this.payments.filter((p) => inMonth(p.date))
    const late = this.obligations(addDays(this.today, -1))
    const cards = this.cardViews(ym), debts = this.debtViews()
    const n = (count: number, total: number) => ({ count, total })
    return {
      month: ym, current_month: this.month, from, to, today: this.today, ...s, balance, invested_total: this.invested(), net_worth: this.netWorth(),
      committed: due.total, committed_future: future, free: balance - due.total, expected, expected_late: sum(incoming, (t) => t.amount_cents) - expected, can_spend: balance + expected - due.total,
      to_pay: n(toPay.bills.length + toPay.inv.length, sum(toPay.bills, (t) => t.amount_cents) + sum(toPay.inv, (v) => v.remaining)),
      paid: n(paidBills.length + paidInv.length, sum(paidBills, (t) => t.amount_cents) + sum(paidInv, (p) => p.amount_cents)),
      overdue: n(late.bills.length + late.invoices.length, late.total),
      debt_total: sum(debts, (d) => d.remaining), debt_count: debts.filter((d) => d.remaining).length,
      card_used: sum(cards, (c) => c.used), card_available: sum(cards.filter((c) => !c.archived), (c) => Math.max(0, c.available)), card_limit: sum(cards.filter((c) => !c.archived), (c) => c.limit_cents),
      categories: this.byCategory(this.within(from, to).filter((t) => t.type === 'expense' && t.nature !== 'investimento')),
      series: this.series(ymAdd(ym, -11), ym), upcoming: this.upcoming(7), recent: this.txs.filter((t) => t.date <= this.today).slice(0, 6),
      setup: { accounts: this.accounts.length, cards: this.cards.length, txs: this.txs.length, budgets: this.budgets.length },
    }
  }
  series(fromYm: string, toYm: string, filter: (t: Row) => boolean = () => true) {
    return Array.from({ length: ymDiff(fromYm, toYm) + 1 }, (_, i) => {
      const month = ymAdd(fromYm, i), r = this.range(month)
      return { month, label: monthShort(month), ...this.summary(r.from, r.to, this.within(r.from, r.to).filter(filter)) }
    })
  }
  byCategory(txs: Row[]) {
    const m = new Map<string, Row>()
    for (const t of txs) {
      const g = m.get(t.top_id) ?? m.set(t.top_id, { id: t.top_id, name: t.top_name, icon: t.icon, color: t.color, total: 0, realized: 0, count: 0, subs: new Map() }).get(t.top_id)!
      g.total += t.amount_cents; g.count++; if (t.realized) g.realized += t.amount_cents
      if (t.category_id !== t.top_id) { const s = g.subs.get(t.category_id) ?? { id: t.category_id, name: t.category_name, total: 0 }; s.total += t.amount_cents; g.subs.set(t.category_id, s) }
    }
    return [...m.values()].map((g) => ({ ...g, subs: ([...g.subs.values()] as Row[]).sort((a, b) => b.total - a.total) })).sort((a: Row, b: Row) => b.total - a.total) as Row[]
  }
  upcoming(days: number) {
    const until = addDays(this.today, days), o = this.obligations(until)
    return [
      ...o.bills.map((t) => ({ kind: 'conta', id: t.id, name: t.name, date: t.date, amount: t.amount_cents, icon: t.icon, color: t.color, late: t.date < this.today, no: t.installment_no, total: t.installment_total })),
      ...o.invoices.map((v) => ({ kind: 'fatura', id: v.id, card_id: v.card_id, name: `Fatura ${v.card_name}`, date: v.due_date, amount: v.remaining, icon: 'card', color: v.card_color, late: v.due_date < this.today })),
    ].sort((a, b) => a.date.localeCompare(b.date))
  }

  // ---------- Orçamento ----------
  budgetView(ym: string) {
    const { from, to } = this.range(ym), txs = this.within(from, to).filter((t) => t.type === 'expense')
    const rows = this.budgets.filter((b) => b.month === ym).map((b) => {
      const c = this.cats.get(b.category_id)!, top = c.parent_id ? this.cats.get(c.parent_id)! : c
      const mine = txs.filter((t) => t.category_id === c.id || t.top_id === c.id)
      const spent = sum(mine.filter((t) => t.realized), (t) => t.amount_cents), pending = sum(mine, (t) => t.amount_cents) - spent
      const ratio = b.limit_cents ? spent / b.limit_cents : spent ? 9.99 : 0
      return { ...b, name: c.name, parent_name: c.parent_id ? top.name : null, icon: top.icon, color: top.color, spent, pending, ratio, level: ratio > 1 ? 100 : ratio >= 0.9 ? 90 : ratio >= 0.7 ? 70 : 0 } as Row
    }).sort((a, b) => b.ratio - a.ratio)
    const planned = new Set(rows.map((r) => r.category_id))
    const unplanned = this.byCategory(txs.filter((t) => t.realized && !planned.has(t.top_id) && !planned.has(t.category_id)))
    // Subcategoria com limite próprio dentro de categoria também limitada não conta duas vezes no total.
    const top = rows.filter((r) => { const c = this.cats.get(r.category_id)!; return !c.parent_id || !planned.has(c.parent_id) })
    return { month: ym, from, to, rows, unplanned, limit: sum(top, (r) => r.limit_cents), spent: sum(top, (r) => r.spent), pending: sum(top, (r) => r.pending) }
  }

  // ---------- Metas ----------
  goalViews(): Row[] {
    return this.goals.map((g) => {
      const list = this.contributions.filter((c) => c.goal_id === g.id), saved = g.initial_cents + sum(list, (c) => c.amount_cents), left = Math.max(0, g.target_cents - saved)
      const months = g.deadline ? Math.max(1, ymDiff(this.today.slice(0, 7), g.deadline.slice(0, 7))) : null
      const needed = months && left ? Math.ceil(left / months) : 0
      const eta = left && g.monthly_cents ? addMonths(this.today, Math.ceil(left / g.monthly_cents)) : null
      return {
        ...g, saved, left, progress: Math.min(1, Math.max(0, saved / g.target_cents)), months, needed, eta, contributions: list,
        status: !left ? 'concluida' : g.deadline && g.deadline < this.today ? 'vencida' : needed && g.monthly_cents < needed ? 'atrasada' : 'no ritmo',
      }
    })
  }

  // ---------- Calendário ----------
  calendar(ym: string) {
    const from = `${ym}-01`, to = addDays(addMonths(from, 1), -1), ev: Row[] = []
    for (const t of this.txs) {
      if (t.date < from || t.date > to || t.status === 'cancelado') continue
      if (t.card_id && !t.recurrence_id) continue // compras avulsas no cartão aparecem pela fatura
      const kind = t.type === 'income' ? (t.realized ? 'entrada' : t.state === 'atrasado' ? 'atrasado' : 'prevista') : t.card_id ? 'cartao' : t.status === 'pago' ? 'pago' : t.state === 'atrasado' ? 'atrasado' : 'pendente'
      ev.push({ id: t.id, source: 'tx', kind, type: t.type, date: t.date, name: t.name + (t.installment_no ? ` ${t.installment_no}/${t.installment_total}` : ''), amount: t.amount_cents })
    }
    for (const v of this.invoices) if (v.due_date >= from && v.due_date <= to && v.total)
      ev.push({ id: v.id, source: 'invoice', card_id: v.card_id, kind: v.status === 'paga' ? 'pago' : v.status === 'vencida' ? 'atrasado' : 'pendente', type: 'expense', date: v.due_date, name: `Fatura ${v.card_name}`, amount: v.remaining || v.total })
    return ev
  }

  // ---------- Relatórios ----------
  filter(f: { from?: string; to?: string; type?: string; category?: string; account?: string; card?: string; status?: string; method?: string; q?: string }) {
    const cats = f.category?.split(',').filter(Boolean)
    const q = f.q ? fold(f.q) : ''
    return this.txs.filter((t) =>
      (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to)
      && (!f.type || (f.type === 'investment' ? t.nature === 'investimento' && t.type === 'expense' : f.type === 'expense' ? t.type === 'expense' && t.nature !== 'investimento' : t.type === f.type))
      && (!cats?.length || cats.includes(t.category_id) || cats.includes(t.top_id))
      && (!f.account || t.account_id === f.account || t.dest_account_id === f.account) && (!f.card || t.card_id === f.card) && (!f.method || t.payment_method === f.method)
      && (!f.status || (f.status === 'realizado' ? t.realized : f.status === 'ativos' ? t.status !== 'cancelado' : f.status === 'pendente' ? ['pendente', 'prevista'].includes(t.state) : t.state === f.status))
      && (!q || fold([t.name, t.description, t.notes, t.category_name, t.top_name, t.account_name, t.card_name, (t.amount_cents / 100).toFixed(2).replace('.', ',')].join(' ')).includes(q)))
  }
  report(f: Parameters<Ledger['filter']>[0] & { from: string; to: string }) {
    const status = f.status || 'realizado', list = this.filter({ ...f, status }), live = list.filter((t) => t.status !== 'cancelado')
    const ids = new Set(live.map((t) => t.id)), total = (l: Row[]) => sum(l, (t) => t.amount_cents)
    const inc = live.filter((t) => t.type === 'income'), out = live.filter((t) => t.type === 'expense' && t.nature !== 'investimento')
    const start = this.settings.monthStart, a = periodOf(f.from, start), b = periodOf(f.to, start)
    const months = Array.from({ length: Math.min(60, ymDiff(a, b) + 1) }, (_, i) => ymAdd(a, i)).map((month) => {
      const r = this.range(month), l = live.filter((t) => t.date >= r.from && t.date <= r.to && ids.has(t.id))
      const income = total(l.filter((t) => t.type === 'income')), expense = total(l.filter((t) => t.type === 'expense' && t.nature !== 'investimento')), invested = total(l.filter((t) => t.type === 'expense' && t.nature === 'investimento'))
      return { month, label: monthShort(month), income, expense, invested, saved: income - expense, savings_rate: income ? (income - expense) / income : null }
    })
    const group = (key: (t: Row) => string | null) => {
      const m = new Map<string, Row>()
      for (const t of out) { const k = key(t) ?? ''; const g = m.get(k) ?? m.set(k, { key: k, total: 0, count: 0 }).get(k)!; g.total += t.amount_cents; g.count++ }
      return [...m.values()].sort((x, y) => y.total - x.total)
    }
    const firstDate = [...this.txs.map((t) => t.purchase_date ?? t.paid_date ?? t.date), ...this.moves.map((m) => m.date), ...this.debts.map((d) => d.start_date), this.today].reduce((x, y) => (x < y ? x : y))
    const evolution = months.map((m) => { const end = this.range(m.month).to; return { label: m.label, month: m.month, at: end > this.today ? this.today : end } })
      .filter((m) => m.at >= firstDate && this.range(m.month).from <= this.today).map((m) => ({ ...m, ...this.netWorth(m.at) }))
    return {
      from: f.from, to: f.to, income: total(inc), expense: total(out), invested: total(live.filter((t) => t.nature === 'investimento' && t.type === 'expense')), saved: total(inc) - total(out),
      savings_rate: total(inc) ? (total(inc) - total(out)) / total(inc) : null, months, income_categories: this.byCategory(inc), expense_categories: this.byCategory(out),
      methods: group((t) => t.payment_method), cards: group((t) => t.card_id).filter((g) => g.key).map((g): Row => ({ ...g, name: this.cards.find((c) => c.id === g.key)?.name, color: this.cards.find((c) => c.id === g.key)?.color })),
      evolution, items: list,
    }
  }
}
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
