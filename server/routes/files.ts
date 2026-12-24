import { Buffer } from 'node:buffer'
import { Hono } from 'hono'
import { z } from 'zod'
import { formatDate, isValidDate } from '../../shared/dates.ts'
import { guessCategory, normalize } from '../../shared/quickparse.ts'
import { type DB, newId, nowIso, type Row, USER_TABLES } from '../db.ts'
import { createEntry, materialize } from '../entries.ts'
import { Ledger } from '../ledger.ts'
import { audit, bad, body, type Ctx, type Env, getSettings, HttpError, own, today, zDate, zName, zOptId, zSettings } from '../lib.ts'

const MIMES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' }
/** Confere os primeiros bytes: o tipo declarado pelo navegador não é confiável. */
const sniff = (b: Buffer) => b.subarray(0, 4).toString('latin1') === '%PDF' ? 'application/pdf' : b.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null

async function upload(c: Ctx, max: number) {
  const f = (await c.req.parseBody())['file']
  if (!(f instanceof File)) throw new HttpError(400, 'Envie um arquivo')
  if (f.size > max) bad(`O arquivo passa do limite de ${max / 1048576} MB`)
  return { name: f.name, buf: Buffer.from(await f.arrayBuffer()) }
}

/** O servidor na nuvem tem pouca memória; o arquivo inteiro precisa caber nela. */
export const MAX_BACKUP = 40 * 1048576
/** Vínculos entre tabelas, conferidos antes de aceitar um backup. */
const LINKS: Record<string, [string, string][]> = {
  categories: [['parent_id', 'categories']], invoices: [['card_id', 'cards']], debts: [['account_id', 'accounts']],
  transactions: [['category_id', 'categories'], ['account_id', 'accounts'], ['dest_account_id', 'accounts'], ['card_id', 'cards'], ['invoice_id', 'invoices'], ['recurrence_id', 'recurrences'], ['debt_id', 'debts']],
  invoice_payments: [['invoice_id', 'invoices'], ['account_id', 'accounts']], transfers: [['from_account_id', 'accounts'], ['to_account_id', 'accounts']],
  adjustments: [['account_id', 'accounts'], ['debt_id', 'debts']], goals: [['account_id', 'accounts']], goal_contributions: [['goal_id', 'goals'], ['transfer_id', 'transfers']],
  budgets: [['category_id', 'categories']], attachments: [['transaction_id', 'transactions']],
}

export function fileRoutes(db: DB) {
  const r = new Hono<Env>()

  // ---------- Comprovantes ----------
  r.post('/transactions/:id/attachments', async (c) => {
    const uid = c.get('uid'), t = await own(db, 'transactions', uid, c.req.param('id'), 'Lançamento'), f = await upload(c, 5 * 1048576), mime = sniff(f.buf)
    if (!mime) throw new HttpError(400, 'Formato não aceito. Envie PDF, JPG, PNG ou WEBP.')
    if ((await db.get('SELECT count(*) n FROM attachments WHERE transaction_id=?', t.id))!.n >= 10) bad('Limite de 10 anexos por lançamento')
    const a = await db.insert('attachments', { id: newId(), user_id: uid, transaction_id: t.id, filename: f.name.slice(0, 150) || `anexo.${MIMES[mime]}`, mime, size: f.buf.length, data: f.buf, created_at: nowIso() })
    return c.json({ id: a.id, filename: a.filename, mime, size: a.size }, 201)
  })
  r.get('/attachments/:id', async (c) => {
    const a = await own(db, 'attachments', c.get('uid'), c.req.param('id'), 'Anexo')
    if (!MIMES[a.mime]) throw new HttpError(404, 'Anexo não encontrado')
    return c.body(a.data, 200, { 'Content-Type': a.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'private, max-age=3600' })
  })
  r.delete('/attachments/:id', async (c) => { const a = await own(db, 'attachments', c.get('uid'), c.req.param('id'), 'Anexo'); await db.run('DELETE FROM attachments WHERE id=?', a.id); return c.json({ ok: true }) })

  // ---------- Importação ----------
  const zRow = z.object({ date: zDate, name: zName, amount_cents: z.number().int().min(1).max(1e13), type: z.enum(['income', 'expense']), category: z.string().max(200).default(''), category_id: zOptId })
  const zTarget = { account_id: zOptId, card_id: zOptId }
  const sameKey = (t: Row) => `${t.date}|${t.amount_cents}|${t.type}|${normalize(t.name)}`
  r.post('/import/preview', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ ...zTarget, rows: z.array(zRow).max(5000) }))
    const cats = await db.all('SELECT id, name, kind, parent_id FROM categories WHERE user_id=?', uid) as any[]
    const seen = new Set((await db.all('SELECT date, amount_cents, type, name FROM transactions WHERE user_id=? AND (account_id=? OR card_id=?)', uid, i.account_id ?? '-', i.card_id ?? '-')).map(sameKey))
    const other = (k: string) => cats.find((x) => x.kind === k && !x.parent_id && /^outr/i.test(x.name))?.id ?? cats.find((x) => x.kind === k && !x.parent_id)?.id
    return c.json(i.rows.map((x) => {
      const exact = x.category && cats.find((k) => k.kind === x.type && normalize(k.name) === normalize(x.category))
      return { duplicate: seen.has(sameKey(x)), category_id: (exact as any)?.id ?? guessCategory(`${x.name} ${x.category}`, x.type, cats) ?? other(x.type) ?? null }
    }))
  })
  r.post('/import', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ ...zTarget, rows: z.array(zRow).min(1).max(5000) }))
    if (!i.account_id === !i.card_id) bad('Escolha a conta ou o cartão de destino')
    const count = await db.bulk(async () => {
      for (const x of i.rows) {
        if (i.card_id && x.type === 'income') bad('Receitas não podem ser importadas para um cartão')
        const future = x.date > today()
        await createEntry(db, uid, {
          type: x.type, name: x.name, amount_cents: x.amount_cents, category_id: x.category_id ?? '', date: x.date, paid_date: null, account_id: i.account_id, card_id: i.card_id, dest_account_id: null,
          status: i.card_id ? 'fatura' : x.type === 'income' ? (future ? 'prevista' : 'recebida') : future ? 'pendente' : 'pago',
          payment_method: i.card_id ? 'credito' : null, description: '', notes: 'Importado de arquivo', recurrence: 'unica', installments: 1, installment_start: 1,
        }, { quiet: true })
      }
      await audit(db, uid, 'import', 'importou', `${i.rows.length} lançamento(s) importado(s)`, null, { id: '', count: i.rows.length })
      return i.rows.length
    })
    return c.json({ count }, 201)
  })

  // ---------- Backup ----------
  r.get('/backup', async (c) => {
    const uid = c.get('uid'), tables: Row = {}
    for (const t of USER_TABLES) tables[t] = (await db.all(`SELECT * FROM ${t} WHERE user_id=?${t === 'audit_log' ? ' ORDER BY seq' : ''}`, uid)).map(({ user_id: _u, seq: _s, ...x }) => (t === 'attachments' ? { ...x, data: Buffer.from(x.data).toString('base64') } : x))
    return c.body(JSON.stringify({ app: 'prumo', version: 1, created_at: nowIso(), settings: await getSettings(db, uid), tables }), 200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="prumo-backup-${today()}.json"` })
  })
  /** Substitui todos os dados do usuário. Tudo ou nada: qualquer inconsistência desfaz a operação. */
  r.post('/restore', async (c) => {
    const uid = c.get('uid'), f = await upload(c, MAX_BACKUP)
    // Cada identificador ganha um novo valor, então um backup nunca aponta para dados de outra pessoa.
    const ids = new Map<string, string>()
    const text = f.buf.toString('utf8').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (x) => ids.get(x) ?? ids.set(x, newId()).get(x)!)
    let data: any
    try { data = JSON.parse(text) } catch { bad('O arquivo não é um backup válido') }
    if (data?.app !== 'prumo' || data.version !== 1 || typeof data.tables !== 'object') bad('O arquivo não é um backup do Prumo')
    try {
      await db.bulk(async () => {
        await db.run('SET CONSTRAINTS ALL DEFERRED')
        for (const t of [...USER_TABLES].reverse()) await db.run(`DELETE FROM ${t} WHERE user_id=?`, uid)
        const known = Object.fromEntries(USER_TABLES.map((t) => [t, new Set((data.tables[t] ?? []).map((x: Row) => x.id))]))
        for (const t of USER_TABLES) {
          const cols = new Set((await db.all(`SELECT column_name FROM information_schema.columns WHERE table_schema='prumo' AND table_name=?`, t)).map((x) => x.column_name).filter((x) => x !== 'seq')), fks = LINKS[t] ?? []
          for (const raw of data.tables[t] ?? []) {
            const row: Row = { ...Object.fromEntries(Object.entries(raw).filter(([k]) => cols.has(k))), user_id: uid }
            for (const [from, table] of fks) if (row[from] && !known[table].has(row[from])) throw new Error(`vínculo ausente em ${t}`)
            for (const k of Object.keys(row)) if (/(^|_)date$|^next_due$|^deadline$/.test(k) && row[k] && !isValidDate(row[k])) throw new Error(`data inválida em ${t}`)
            for (const k of Object.keys(row)) if (/_cents$/.test(k) && row[k] !== null && !Number.isSafeInteger(row[k])) throw new Error(`valor inválido em ${t}`)
            if (t === 'attachments') row.data = Buffer.from(String(row.data), 'base64')
            await db.insert(t, row)
          }
        }
        await db.run('UPDATE users SET settings=? WHERE id=?', JSON.stringify(zSettings.parse(data.settings ?? {})), uid)
        const check = await Ledger.load(db, uid)
        check.dashboard() // garante que os dados restaurados podem ser calculados antes de confirmar
        await audit(db, uid, 'backup', 'restaurou', `Backup de ${formatDate(data.created_at)}`, null, { id: '' })
      })
    } catch (e) { console.error('Falha ao restaurar backup:', e); throw new HttpError(400, 'O backup está incompleto ou corrompido. Nenhum dado foi alterado.') }
    await materialize(db, uid)
    return c.json({ ok: true })
  })
  return r
}
