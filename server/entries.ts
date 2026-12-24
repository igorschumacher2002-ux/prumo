import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { addMonths, type Frequency, occurrence, ymAdd } from '../shared/dates.ts'
import { invoiceDates, invoiceRef } from '../shared/invoice.ts'
import { splitCents } from '../shared/money.ts'
import { type DB, newId, nowIso, type Row } from './db.ts'
import { audit, bad, own, today, zDate, zName, zOptId, zPositive, zText } from './lib.ts'

export const zEntry = z.object({
  type: z.enum(['income', 'expense']),
  name: zName,
  amount_cents: zPositive,
  gross_cents: zPositive.nullish(),
  category_id: z.string({ error: 'Escolha uma categoria' }).min(1, 'Escolha uma categoria'),
  date: zDate,
  paid_date: zDate.nullish(),
  status: z.enum(['prevista', 'recebida', 'pendente', 'pago', 'fatura', 'cancelado']),
  account_id: zOptId, card_id: zOptId, dest_account_id: zOptId,
  payment_method: z.enum(['pix', 'debito', 'credito', 'dinheiro', 'boleto', 'transferencia', 'debito_automatico', 'vale', 'outro']).nullish(),
  description: zText, notes: zText,
  recurrence: z.enum(['unica', 'semanal', 'quinzenal', 'mensal', 'anual']).default('unica'),
  recurrence_end: zDate.nullish(),
  installments: z.number().int().min(1).max(420).default(1),
  installment_start: z.number().int().min(1).max(420).default(1),
})
export type EntryInput = z.infer<typeof zEntry>
export type Scope = 'one' | 'future' | 'all'
const HORIZON_MONTHS = 12

// ---------- Faturas ----------
export function resolveRef(db: DB, card: Row, date: string) {
  let ref = invoiceRef(date, card.closing_day)
  // Se o dia de fechamento mudou, a fatura gravada pode já ter fechado: a compra vai para a seguinte.
  while (((db.get('SELECT closing_date FROM invoices WHERE card_id=? AND ref=?', card.id, ref)?.closing_date as string) ?? '9999') <= date) ref = ymAdd(ref, 1)
  return ref
}
export function ensureInvoice(db: DB, uid: string, card: Row, ref: string): Row {
  return db.get('SELECT * FROM invoices WHERE card_id=? AND ref=?', card.id, ref)
    ?? db.insert('invoices', { id: newId(), user_id: uid, card_id: card.id, ref, ...invoiceDates(ref, card.closing_day, card.due_day) })
}

// ---------- Normalização ----------
export const topCategory = (db: DB, cat: Row): Row => (cat.parent_id ? db.get('SELECT * FROM categories WHERE id=?', cat.parent_id)! : cat)

function investmentAccount(db: DB, uid: string, cat: Row): string {
  const found = db.get(`SELECT id FROM accounts WHERE user_id=? AND type='investimento' AND name=? COLLATE NOCASE ORDER BY archived`, uid, cat.name)
  if (found) return found.id
  const row = db.insert('accounts', { id: newId(), user_id: uid, name: cat.name, institution: '', type: 'investimento', initial_cents: 0, color: '#2f9e8f', in_total: 0, archived: 0, created_at: nowIso() })
  audit(db, uid, 'accounts', 'criou', `Conta de investimento "${cat.name}"`, null, row)
  return row.id
}

/** Transforma o formulário em colunas válidas, aplicando as regras de negócio. */
function columns(db: DB, uid: string, i: EntryInput, invoiceFor?: { offset: number; base: string }): Row {
  const cat = own(db, 'categories', uid, i.category_id, 'Categoria')
  if (cat.kind !== i.type) bad('A categoria não corresponde ao tipo de lançamento')
  if (i.account_id) own(db, 'accounts', uid, i.account_id, 'Conta')
  const row: Row = {
    type: i.type, name: i.name, amount_cents: i.amount_cents, gross_cents: null, category_id: i.category_id, date: i.date, paid_date: null,
    status: i.status, account_id: i.account_id, dest_account_id: null, card_id: null, invoice_id: null, purchase_date: null,
    payment_method: i.payment_method ?? null, description: i.description, notes: i.notes,
  }
  if (i.type === 'income') {
    if (i.card_id) bad('Receitas não podem ser lançadas em cartão')
    if (!['prevista', 'recebida', 'cancelado'].includes(i.status)) bad('Status inválido para receita')
    row.gross_cents = i.gross_cents ?? i.amount_cents
    if (row.gross_cents < i.amount_cents) bad('O valor bruto não pode ser menor que o líquido')
  } else {
    const investment = topCategory(db, cat).nature === 'investimento'
    if (i.card_id) {
      if (investment) bad('Investimentos devem sair de uma conta, não do cartão de crédito')
      const card = own(db, 'cards', uid, i.card_id, 'Cartão')
      row.card_id = card.id
      row.account_id = null
      row.payment_method = 'credito'
      row.status = i.status === 'cancelado' ? 'cancelado' : 'fatura'
      row.purchase_date = i.date
      const ref = invoiceFor ? ymAdd(invoiceFor.base, invoiceFor.offset) : resolveRef(db, card, i.date)
      row.invoice_id = ensureInvoice(db, uid, card, ref).id
      return row
    }
    if (i.payment_method === 'credito') bad('Escolha o cartão de crédito utilizado')
    if (!['pendente', 'pago', 'cancelado'].includes(i.status)) bad('Status inválido para despesa')
    if (investment) {
      if (i.dest_account_id) own(db, 'accounts', uid, i.dest_account_id, 'Conta de investimento')
      row.dest_account_id = i.dest_account_id ?? investmentAccount(db, uid, cat)
      if (row.dest_account_id === i.account_id) bad('A conta de origem e a de investimento devem ser diferentes')
    }
  }
  if (row.status === 'pago' || row.status === 'recebida') {
    if (!i.account_id) bad(i.type === 'income' ? 'Escolha a conta que recebeu o dinheiro' : 'Escolha a conta usada no pagamento')
    row.paid_date = i.paid_date ?? (i.date > today() ? today() : i.date)
    if (row.paid_date > today()) bad(i.type === 'income' ? 'A data de recebimento não pode ser futura; marque como prevista' : 'A data de pagamento não pode ser futura; deixe como pendente')
  }
  return row
}

function insertTx(db: DB, uid: string, cols: Row, extra: Row = {}) {
  const t = nowIso()
  return db.insert('transactions', { id: newId(), user_id: uid, ...cols, ...extra, created_at: t, updated_at: t })
}

// ---------- Recorrências ----------
export function generate(db: DB, uid: string, rec: Row, skip = new Set<number>()) {
  if (!rec.active) return
  const until = addMonths(today(), HORIZON_MONTHS)
  const template = JSON.parse(rec.template) as EntryInput
  let k = rec.next_index as number
  for (; k < 5000; k++) {
    const date = occurrence(rec.start_date, rec.frequency as Frequency, k)
    if (date > until || (rec.end_date && date > rec.end_date)) break
    if (skip.has(k)) continue
    const status = template.card_id ? 'fatura' : template.type === 'income' ? 'prevista' : 'pendente'
    insertTx(db, uid, columns(db, uid, { ...template, date, status, paid_date: null }), { recurrence_id: rec.id, recurrence_index: k })
  }
  db.run('UPDATE recurrences SET next_index=? WHERE id=?', k, rec.id)
}
/** Mantém os lançamentos recorrentes gerados até 12 meses à frente. */
export function materialize(db: DB, uid: string) {
  for (const r of db.all('SELECT * FROM recurrences WHERE user_id=? AND active=1', uid)) {
    try { db.tx(() => generate(db, uid, r)) } catch (e) { console.error(`Recorrência ${r.id} não pôde ser gerada:`, e) }
  }
}

function createRecurring(db: DB, uid: string, i: EntryInput, skip?: Set<number>, first?: Row) {
  const { recurrence, recurrence_end, installments: _a, installment_start: _b, status: _c, paid_date: _d, date, ...template } = i
  if (recurrence_end && recurrence_end < date) bad('O fim da recorrência deve ser posterior ao início')
  const cols = columns(db, uid, i)
  const rec = db.insert('recurrences', {
    id: newId(), user_id: uid, type: i.type, name: i.name, frequency: recurrence, start_date: date, end_date: recurrence_end ?? null,
    next_index: 1, active: 1, template: JSON.stringify({ ...template, dest_account_id: cols.dest_account_id }), created_at: nowIso(),
  })
  const link = { recurrence_id: rec.id, recurrence_index: 0 }
  let row: Row
  if (first) {
    db.update('transactions', uid, first.id, { ...cols, ...link, updated_at: nowIso() })
    row = db.get('SELECT * FROM transactions WHERE id=?', first.id)!
  } else row = insertTx(db, uid, cols, link)
  generate(db, uid, rec, skip)
  return row
}

// ---------- Operações ----------
export function createEntry(db: DB, uid: string, i: EntryInput, opts: { quiet?: boolean } = {}): Row[] {
  return db.tx(() => {
    let rows: Row[]
    if (i.installments > 1) {
      if (i.type !== 'expense') bad('Apenas despesas podem ser parceladas')
      if (i.recurrence !== 'unica') bad('Use parcelas ou recorrência, não os dois')
      if (i.installment_start > i.installments) bad('A parcela inicial é maior que o total de parcelas')
      const parts = splitCents(i.amount_cents, i.installments)
      if (parts.at(-1)! < 1) bad('Valor insuficiente para essa quantidade de parcelas')
      const card = i.card_id ? own(db, 'cards', uid, i.card_id, 'Cartão') : null
      const base = card ? resolveRef(db, card, i.date) : ''
      const group = randomUUID()
      rows = []
      for (let no = i.installment_start; no <= i.installments; no++) {
        const k = no - i.installment_start
        const cols = columns(db, uid, { ...i, amount_cents: parts[no - 1], date: addMonths(i.date, k), status: k && i.status === 'pago' ? 'pendente' : i.status }, card ? { base, offset: k } : undefined)
        if (card) cols.purchase_date = i.date
        rows.push(insertTx(db, uid, cols, { installment_group: group, installment_no: no, installment_total: i.installments }))
      }
    } else if (i.recurrence !== 'unica') rows = [createRecurring(db, uid, i)]
    else rows = [insertTx(db, uid, columns(db, uid, i))]
    if (!opts.quiet) audit(db, uid, 'transactions', 'criou', label(rows[0]) + (rows.length > 1 ? ` em ${rows.length} parcelas` : i.recurrence !== 'unica' ? ` (${i.recurrence})` : ''), null, rows[0])
    return rows
  })
}
export const label = (t: Row) => `${t.type === 'income' ? 'Receita' : 'Despesa'} "${t.name}"${t.installment_no ? ` ${t.installment_no}/${t.installment_total}` : ''}`

export function updateEntry(db: DB, uid: string, id: string, i: EntryInput, scope: Scope) {
  return db.tx(() => {
    const old = own(db, 'transactions', uid, id, 'Lançamento')
    if (old.type !== i.type) bad('O tipo do lançamento não pode ser alterado')
    if (old.debt_id && i.card_id) bad('Parcelas de dívida devem ser pagas por uma conta')
    const save = (before: Row, cols: Row) => {
      db.update('transactions', uid, before.id, { ...cols, updated_at: nowIso() })
      const after = db.get('SELECT * FROM transactions WHERE id=?', before.id)!
      audit(db, uid, 'transactions', 'editou', label(after), before, after)
      return after
    }
    /** Preserva a fatura original quando data e cartão não mudaram. */
    const keep = (t: Row, cols: Row) => t.card_id && t.card_id === cols.card_id && t.date === cols.date ? { ...cols, invoice_id: t.invoice_id, purchase_date: t.purchase_date } : cols

    if (scope !== 'one' && old.recurrence_id) {
      const rec = own(db, 'recurrences', uid, old.recurrence_id, 'Recorrência')
      const later = db.all('SELECT * FROM transactions WHERE recurrence_id=? AND recurrence_index>? AND user_id=?', rec.id, old.recurrence_index, uid)
      const frequency = i.recurrence === 'unica' ? rec.frequency : i.recurrence
      const settled = later.filter((t) => ['pago', 'recebida', 'cancelado'].includes(t.status) || (t.card_id && t.date <= today()))
      const settledIds = new Set(settled.map((t) => t.id))
      for (const t of later) if (!settledIds.has(t.id)) db.run('DELETE FROM transactions WHERE id=?', t.id)
      db.run('UPDATE recurrences SET active=0 WHERE id=?', rec.id)
      const skip = new Set<number>(frequency === rec.frequency ? settled.map((t) => t.recurrence_index - old.recurrence_index) : [])
      const after = createRecurring(db, uid, { ...i, recurrence: frequency, recurrence_end: i.recurrence_end === undefined ? rec.end_date : i.recurrence_end }, skip, old)
      audit(db, uid, 'transactions', 'editou', `${label(after)} e próximas ocorrências`, old, after)
      return after
    }
    if (scope !== 'one' && old.installment_group) {
      const siblings = db.all('SELECT * FROM transactions WHERE installment_group=? AND installment_no>=? AND user_id=? ORDER BY installment_no', old.installment_group, old.installment_no, uid)
      const card = i.card_id ? own(db, 'cards', uid, i.card_id, 'Cartão') : null
      const base = card ? (card.id === old.card_id && i.date === old.date ? own(db, 'invoices', uid, old.invoice_id).ref : resolveRef(db, card, i.date)) : ''
      let result = old
      for (const t of siblings) {
        if (t.id !== old.id && (t.status === 'pago' || t.status === 'cancelado')) continue
        const k = t.installment_no - old.installment_no
        const cols = columns(db, uid, { ...i, date: addMonths(i.date, k), status: k && i.status === 'pago' ? 'pendente' : i.status }, card ? { base, offset: k } : undefined)
        if (card) cols.purchase_date = t.purchase_date && i.date === old.date ? t.purchase_date : i.date
        const saved = save(t, cols)
        if (!k) result = saved
      }
      return result
    }
    const cols = keep(old, columns(db, uid, i))
    if (old.installment_group && cols.card_id && cols.date !== old.date && old.purchase_date < cols.date) cols.purchase_date = old.purchase_date
    if (i.recurrence !== 'unica' && !old.recurrence_id && !old.installment_group && !old.debt_id) {
      const after = createRecurring(db, uid, i, undefined, old)
      audit(db, uid, 'transactions', 'editou', `${label(after)} (${i.recurrence})`, old, after)
      return after
    }
    return save(old, cols)
  })
}

export function deleteEntry(db: DB, uid: string, id: string, scope: Scope) {
  return db.tx(() => {
    const t = own(db, 'transactions', uid, id, 'Lançamento')
    let rows = [t]
    if (scope !== 'one' && t.recurrence_id) {
      rows = db.all(`SELECT * FROM transactions WHERE recurrence_id=? AND user_id=? AND (id=? OR (recurrence_index>? AND (status IN ('pendente','prevista') OR (status='fatura' AND date>?))))`, t.recurrence_id, uid, id, t.recurrence_index, today())
      db.run('UPDATE recurrences SET active=0 WHERE id=?', t.recurrence_id)
    } else if (scope !== 'one' && t.installment_group)
      rows = db.all('SELECT * FROM transactions WHERE installment_group=? AND user_id=? AND installment_no>=?', t.installment_group, uid, scope === 'all' ? 0 : t.installment_no)
    for (const r of rows) {
      audit(db, uid, 'transactions', 'excluiu', label(r), r, null)
      db.run('DELETE FROM transactions WHERE id=?', r.id)
    }
    return rows.length
  })
}

export function stopRecurrence(db: DB, uid: string, id: string) {
  return db.tx(() => {
    const rec = own(db, 'recurrences', uid, id, 'Recorrência')
    db.run('UPDATE recurrences SET active=0 WHERE id=?', id)
    const r = db.run(`DELETE FROM transactions WHERE recurrence_id=? AND user_id=? AND date>? AND status IN ('pendente','prevista','fatura')`, id, uid, today())
    audit(db, uid, 'recurrences', 'excluiu', `Recorrência "${rec.name}" encerrada`, rec, null)
    return Number(r.changes)
  })
}

export function settleEntry(db: DB, uid: string, id: string, p: { date: string; account_id: string; amount_cents?: number }) {
  return db.tx(() => {
    const t = own(db, 'transactions', uid, id, 'Lançamento')
    if (t.card_id) bad('Compras no cartão são quitadas pelo pagamento da fatura')
    own(db, 'accounts', uid, p.account_id, 'Conta')
    if (p.date > today()) bad('A data não pode ser futura')
    if (p.account_id === t.dest_account_id) bad('A conta de origem e a de investimento devem ser diferentes')
    const amount = p.amount_cents ?? t.amount_cents
    db.update('transactions', uid, id, {
      status: t.type === 'income' ? 'recebida' : 'pago', paid_date: p.date, account_id: p.account_id, amount_cents: amount,
      gross_cents: t.gross_cents === null ? null : Math.max(amount, t.gross_cents), updated_at: nowIso(),
    })
    const after = db.get('SELECT * FROM transactions WHERE id=?', id)!
    audit(db, uid, 'transactions', 'pagou', label(after), t, after)
    return after
  })
}
export function unsettleEntry(db: DB, uid: string, id: string) {
  return db.tx(() => {
    const t = own(db, 'transactions', uid, id, 'Lançamento')
    if (t.status !== 'pago' && t.status !== 'recebida') bad('Este lançamento não está quitado')
    db.update('transactions', uid, id, { status: t.type === 'income' ? 'prevista' : 'pendente', paid_date: null, updated_at: nowIso() })
    const after = db.get('SELECT * FROM transactions WHERE id=?', id)!
    audit(db, uid, 'transactions', 'estornou', label(after), t, after)
    return after
  })
}

/** Cópia única, com data de hoje e ainda não paga (ou na fatura atual, se for de cartão). */
export function duplicateEntry(db: DB, uid: string, id: string) {
  const t = own(db, 'transactions', uid, id, 'Lançamento')
  return createEntry(db, uid, {
    type: t.type, name: t.name, amount_cents: t.amount_cents, gross_cents: t.gross_cents, category_id: t.category_id, date: today(), paid_date: null,
    status: t.card_id ? 'fatura' : t.type === 'income' ? 'prevista' : 'pendente', account_id: t.account_id, card_id: t.card_id, dest_account_id: t.dest_account_id,
    payment_method: t.payment_method, description: t.description, notes: t.notes, recurrence: 'unica', installments: 1, installment_start: 1,
  })[0]
}

// ---------- Dívidas ----------
export const zDebt = z.object({
  type: z.string().trim().min(1, 'Informe o tipo').max(60), name: zName, institution: zText, original_cents: zPositive,
  interest_rate: z.number().min(0).max(100).nullish(),
  installments_total: z.number().int().min(1, 'Informe as parcelas').max(600), installments_paid_before: z.number().int().min(0).max(599).default(0),
  installment_cents: zPositive, start_date: zDate, next_due: zDate, account_id: zOptId, notes: zText,
  deposit_account_id: zOptId,
})
export type DebtInput = z.infer<typeof zDebt>

function debtCategory(db: DB, uid: string, type: string): string {
  const top = db.get(`SELECT * FROM categories WHERE user_id=? AND nature='divida' AND kind='expense' AND parent_id IS NULL ORDER BY sort`, uid)
  if (!top) return db.insert('categories', { id: newId(), user_id: uid, kind: 'expense', parent_id: null, name: 'Dívidas e empréstimos', icon: 'landmark', color: '#c0532f', nature: 'divida', sort: 99 }).id
  return db.get('SELECT id FROM categories WHERE parent_id=? AND name=?', top.id, type)?.id ?? top.id
}
const debtTx = (db: DB, uid: string, d: Row, no: number, date: string) => insertTx(db, uid, {
  type: 'expense', name: d.name, amount_cents: d.installment_cents, category_id: debtCategory(db, uid, d.type), date, status: 'pendente',
  account_id: d.account_id, payment_method: null, description: d.institution, debt_id: d.id, installment_no: no, installment_total: d.installments_total,
})

export function createDebt(db: DB, uid: string, i: DebtInput) {
  return db.tx(() => {
    if (i.installments_paid_before >= i.installments_total) bad('As parcelas pagas devem ser menores que o total')
    if (i.account_id) own(db, 'accounts', uid, i.account_id, 'Conta')
    const { deposit_account_id, ...cols } = i
    const d = db.insert('debts', { id: newId(), user_id: uid, ...cols, created_at: nowIso() })
    for (let no = i.installments_paid_before + 1, k = 0; no <= i.installments_total; no++, k++) debtTx(db, uid, d, no, addMonths(i.next_due, k))
    if (deposit_account_id) {
      own(db, 'accounts', uid, deposit_account_id, 'Conta')
      if (i.start_date > today()) bad('A data de contratação não pode ser futura quando o valor já foi creditado')
      db.insert('adjustments', { id: newId(), user_id: uid, account_id: deposit_account_id, amount_cents: i.original_cents, date: i.start_date, description: `Crédito do empréstimo "${i.name}"`, debt_id: d.id, created_at: nowIso() })
    }
    audit(db, uid, 'debts', 'criou', `Dívida "${i.name}"`, null, d)
    return d
  })
}

/** Alterações de valor, vencimento ou prazo valem para as parcelas ainda não pagas. */
export function updateDebt(db: DB, uid: string, id: string, i: DebtInput) {
  return db.tx(() => {
    const old = own(db, 'debts', uid, id, 'Dívida')
    if (i.account_id) own(db, 'accounts', uid, i.account_id, 'Conta')
    const { deposit_account_id: _x, installments_paid_before: _y, ...cols } = i
    const txs = db.all('SELECT * FROM transactions WHERE debt_id=? AND user_id=? AND installment_no IS NOT NULL ORDER BY installment_no', id, uid)
    const lastPaid = Math.max(old.installments_paid_before, ...txs.filter((t) => t.status === 'pago').map((t) => t.installment_no))
    if (i.installments_total < Math.max(1, lastPaid)) bad(`Já existem ${lastPaid} parcelas pagas`)
    db.update('debts', uid, id, cols)
    const d = own(db, 'debts', uid, id)
    const pending = txs.filter((t) => t.status === 'pendente')
    const cat = debtCategory(db, uid, d.type)
    const firstNo = pending[0]?.installment_no ?? lastPaid + 1
    const moved = i.next_due !== (pending[0]?.date ?? old.next_due)
    for (const t of pending) {
      if (t.installment_no > d.installments_total) { db.run('DELETE FROM transactions WHERE id=?', t.id); continue }
      db.update('transactions', uid, t.id, {
        name: d.name, description: d.institution, category_id: cat, account_id: d.account_id,
        amount_cents: d.installment_cents !== old.installment_cents ? d.installment_cents : t.amount_cents,
        date: moved ? addMonths(d.next_due, t.installment_no - firstNo) : t.date, updated_at: nowIso(),
      })
    }
    db.run('UPDATE transactions SET installment_total=? WHERE debt_id=? AND installment_no IS NOT NULL', d.installments_total, id)
    if (d.installments_total > old.installments_total)
      for (let no = Math.max(old.installments_total, lastPaid) + 1; no <= d.installments_total; no++) debtTx(db, uid, d, no, addMonths(d.next_due, no - firstNo))
    audit(db, uid, 'debts', 'editou', `Dívida "${d.name}"`, old, d)
    return d
  })
}

export function deleteDebt(db: DB, uid: string, id: string) {
  db.tx(() => {
    const d = own(db, 'debts', uid, id, 'Dívida')
    db.run(`DELETE FROM transactions WHERE debt_id=? AND user_id=? AND status='pendente'`, id, uid)
    db.run('DELETE FROM debts WHERE id=?', id)
    audit(db, uid, 'debts', 'excluiu', `Dívida "${d.name}"`, d, null)
  })
}

/** Antecipação: quita as últimas N parcelas por um valor (normalmente com desconto). */
export function prepayDebt(db: DB, uid: string, id: string, p: { count: number; amount_cents: number; account_id: string; date: string }) {
  return db.tx(() => {
    const d = own(db, 'debts', uid, id, 'Dívida')
    own(db, 'accounts', uid, p.account_id, 'Conta')
    if (p.date > today()) bad('A data não pode ser futura')
    const last = db.all(`SELECT * FROM transactions WHERE debt_id=? AND user_id=? AND status='pendente' ORDER BY installment_no DESC LIMIT ?`, id, uid, p.count)
    if (last.length < p.count) bad(`Restam apenas ${last.length} parcelas em aberto`)
    for (const t of last) { audit(db, uid, 'transactions', 'excluiu', `${label(t)} (antecipada)`, t, null); db.run('DELETE FROM transactions WHERE id=?', t.id) }
    const row = insertTx(db, uid, {
      type: 'expense', name: `${d.name}: antecipação de ${p.count} parcela${p.count > 1 ? 's' : ''}`, amount_cents: p.amount_cents, category_id: debtCategory(db, uid, d.type),
      date: p.date, paid_date: p.date, status: 'pago', account_id: p.account_id, description: d.institution, debt_id: id,
    })
    db.update('debts', uid, id, { installments_total: d.installments_total - p.count })
    db.run('UPDATE transactions SET installment_total=? WHERE debt_id=? AND installment_no IS NOT NULL', d.installments_total - p.count, id)
    audit(db, uid, 'debts', 'pagou', `Antecipação de ${p.count} parcela(s) de "${d.name}"`, d, own(db, 'debts', uid, id))
    return row
  })
}
