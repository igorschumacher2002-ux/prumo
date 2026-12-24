import ExcelJS from 'exceljs'
import { Hono } from 'hono'
import { z } from 'zod'
import { formatDate, isValidDate, pad } from '../../shared/dates.ts'
import { PAYMENT_METHODS } from '../../shared/defaults.ts'
import { guessCategory, normalize } from '../../shared/quickparse.ts'
import { type DB, newId, nowIso, type Row, USER_TABLES } from '../db.ts'
import { createEntry, materialize } from '../entries.ts'
import { Ledger } from '../ledger.ts'
import { audit, bad, body, type Ctx, type Env, getSettings, HttpError, own, today, zDate, zName, zOptId, zSettings } from '../lib.ts'

const MIMES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf' }
/** Confere os primeiros bytes: o tipo declarado pelo navegador não é confiável. */
const sniff = (b: Buffer) => b.subarray(0, 4).toString('latin1') === '%PDF' ? 'application/pdf' : b.subarray(1, 4).toString('latin1') === 'PNG' ? 'image/png'
  : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'image/webp' : null

export const STATE: Record<string, string> = { prevista: 'Prevista', recebida: 'Recebida', pendente: 'Pendente', pago: 'Pago', atrasado: 'Atrasado', fatura: 'Na fatura', cancelado: 'Cancelado' }

export function parseCsv(text: string): string[][] {
  const head = text.slice(0, 5000).split(/\r?\n/).slice(0, 5).join('\n')
  const delim = [';', '\t', ','].map((d) => [d, head.split(d).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += ch }
    else if (ch === '"' && !cell) quoted = true
    else if (ch === delim) { row.push(cell.trim()); cell = '' }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = '' }
    else if (ch !== '\r') cell += ch
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row) }
  return rows.filter((r) => r.some(Boolean))
}
const cellText = (v: any): string => {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`
  if (typeof v === 'number') return v.toFixed(2).replace(/\.00$/, '').replace('.', ',')
  if (typeof v === 'object') return 'result' in v ? cellText(v.result) : 'richText' in v ? v.richText.map((x: any) => x.text).join('') : 'text' in v ? cellText(v.text) : ''
  return String(v)
}

async function upload(c: Ctx, max: number) {
  const f = (await c.req.parseBody())['file']
  if (!(f instanceof File)) throw new HttpError(400, 'Envie um arquivo')
  if (f.size > max) bad(`O arquivo passa do limite de ${max / 1048576} MB`)
  return { name: f.name, buf: Buffer.from(await f.arrayBuffer()) }
}

export function fileRoutes(db: DB) {
  const r = new Hono<Env>()

  // ---------- Comprovantes ----------
  r.post('/transactions/:id/attachments', async (c) => {
    const uid = c.get('uid'), t = own(db, 'transactions', uid, c.req.param('id'), 'Lançamento'), f = await upload(c, 5 * 1048576), mime = sniff(f.buf)
    if (!mime) throw new HttpError(400, 'Formato não aceito. Envie PDF, JPG, PNG ou WEBP.')
    if (db.get('SELECT count(*) n FROM attachments WHERE transaction_id=?', t.id)!.n >= 10) bad('Limite de 10 anexos por lançamento')
    const a = db.insert('attachments', { id: newId(), user_id: uid, transaction_id: t.id, filename: f.name.slice(0, 150) || `anexo.${MIMES[mime]}`, mime, size: f.buf.length, data: f.buf, created_at: nowIso() })
    return c.json({ id: a.id, filename: a.filename, mime, size: a.size }, 201)
  })
  r.get('/attachments/:id', (c) => {
    const a = own(db, 'attachments', c.get('uid'), c.req.param('id'), 'Anexo')
    if (!MIMES[a.mime]) throw new HttpError(404, 'Anexo não encontrado')
    return c.body(a.data, 200, { 'Content-Type': a.mime, 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.filename)}`, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'private, max-age=3600' })
  })
  r.delete('/attachments/:id', (c) => { const a = own(db, 'attachments', c.get('uid'), c.req.param('id'), 'Anexo'); db.run('DELETE FROM attachments WHERE id=?', a.id); return c.json({ ok: true }) })

  // ---------- Importação ----------
  r.post('/import/read', async (c) => {
    const f = await upload(c, 10 * 1048576)
    let rows: string[][]
    if (/\.xlsx$/i.test(f.name) || f.buf.subarray(0, 2).toString() === 'PK') {
      const wb = new ExcelJS.Workbook()
      try { await wb.xlsx.load(f.buf as any) } catch { bad('Não foi possível ler a planilha. Salve como .xlsx ou .csv.') }
      rows = []
      wb.worksheets[0]?.eachRow((row) => { const v: string[] = []; for (let i = 1; i <= Math.min(row.cellCount, 50); i++) v.push(cellText(row.getCell(i).value).trim()); if (v.some(Boolean)) rows.push(v) })
    } else {
      if (f.buf.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) bad('Planilhas .xls antigas não são aceitas. Salve como .xlsx ou .csv.')
      let text = f.buf.toString('utf8')
      if (text.includes('\ufffd')) text = f.buf.toString('latin1') // extratos antigos costumam vir em ISO-8859-1
      rows = parseCsv(text.replace(/^\ufeff/, ''))
    }
    if (rows.length > 5001) bad('Importe no máximo 5.000 linhas por vez')
    if (rows.length < 2) bad('O arquivo não tem linhas para importar')
    return c.json({ rows })
  })
  const zRow = z.object({ date: zDate, name: zName, amount_cents: z.number().int().min(1).max(1e13), type: z.enum(['income', 'expense']), category: z.string().max(200).default(''), category_id: zOptId })
  const zTarget = { account_id: zOptId, card_id: zOptId }
  const sameKey = (t: Row) => `${t.date}|${t.amount_cents}|${t.type}|${normalize(t.name)}`
  r.post('/import/preview', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ ...zTarget, rows: z.array(zRow).max(5000) }))
    const cats = db.all('SELECT id, name, kind, parent_id FROM categories WHERE user_id=?', uid) as any[]
    const seen = new Set(db.all('SELECT date, amount_cents, type, name FROM transactions WHERE user_id=? AND (account_id IS ? OR card_id IS ?)', uid, i.account_id ?? '-', i.card_id ?? '-').map(sameKey))
    const other = (k: string) => cats.find((x) => x.kind === k && !x.parent_id && /^outr/i.test(x.name))?.id ?? cats.find((x) => x.kind === k && !x.parent_id)?.id
    return c.json(i.rows.map((x) => {
      const exact = x.category && cats.find((k) => k.kind === x.type && normalize(k.name) === normalize(x.category))
      return { duplicate: seen.has(sameKey(x)), category_id: (exact as any)?.id ?? guessCategory(`${x.name} ${x.category}`, x.type, cats) ?? other(x.type) ?? null }
    }))
  })
  r.post('/import', async (c) => {
    const uid = c.get('uid'), i = await body(c, z.object({ ...zTarget, rows: z.array(zRow).min(1).max(5000) }))
    if (!i.account_id === !i.card_id) bad('Escolha a conta ou o cartão de destino')
    const count = db.tx(() => {
      for (const x of i.rows) {
        if (i.card_id && x.type === 'income') bad('Receitas não podem ser importadas para um cartão')
        const future = x.date > today()
        createEntry(db, uid, {
          type: x.type, name: x.name, amount_cents: x.amount_cents, category_id: x.category_id ?? '', date: x.date, paid_date: null, account_id: i.account_id, card_id: i.card_id, dest_account_id: null,
          status: i.card_id ? 'fatura' : x.type === 'income' ? (future ? 'prevista' : 'recebida') : future ? 'pendente' : 'pago',
          payment_method: i.card_id ? 'credito' : null, description: '', notes: 'Importado de arquivo', recurrence: 'unica', installments: 1, installment_start: 1,
        }, { quiet: true })
      }
      audit(db, uid, 'import', 'importou', `${i.rows.length} lançamento(s) importado(s)`, null, { id: '', count: i.rows.length })
      return i.rows.length
    })
    return c.json({ count }, 201)
  })

  // ---------- Excel ----------
  r.get('/export.xlsx', async (c) => {
    const uid = c.get('uid'), l = new Ledger(db, uid), q = c.req.query(), { from, to } = z.object({ from: zDate, to: zDate }).parse(q)
    const rep = l.report({ from, to, type: q.type, category: q.category, account: q.account, card: q.card, status: q.status, method: q.method, q: q.q })
    const wb = new ExcelJS.Workbook(), cur = l.settings.currency
    const money = cur === 'BRL' ? '"R$" #,##0.00;[Red]-"R$" #,##0.00' : `"${cur}" #,##0.00;[Red]-"${cur}" #,##0.00`
    const day = (d?: string | null) => (d && isValidDate(d) ? new Date(d + 'T00:00:00Z') : null)
    const sheet = (name: string, cols: [string, number, ('money' | 'date' | 'pct')?][], rows: any[][]) => {
      const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
      ws.columns = cols.map(([header, width, kind]) => ({ header, width, style: { numFmt: kind === 'money' ? money : kind === 'date' ? 'dd/mm/yyyy' : kind === 'pct' ? '0.0%' : undefined } as any }))
      ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
      ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF22262B' } }
      ws.addRows(rows)
      if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } }
    }
    const v = (n: number) => n / 100, nw = l.netWorth()
    sheet('Resumo', [['Indicador', 34], ['Valor', 20, 'money']], [['Receitas do período', v(rep.income)], ['Despesas do período', v(rep.expense)], ['Economia do período', v(rep.saved)], ['Investido no período', v(rep.invested)], ['Saldo em contas hoje', v(nw.accounts)], ['Investimentos hoje', v(nw.investments)], ['Usado nos cartões hoje', v(nw.cards)], ['Dívidas em aberto hoje', v(nw.debts)], ['Patrimônio líquido hoje', v(nw.total)]])
    sheet('Lançamentos', [['Data', 12, 'date'], ['Pagamento', 12, 'date'], ['Tipo', 14], ['Nome', 34], ['Categoria', 28], ['Subcategoria', 26], ['Valor', 16, 'money'], ['Status', 13], ['Forma', 20], ['Conta', 20], ['Cartão', 18], ['Fatura', 11], ['Parcela', 10], ['Descrição', 34], ['Observações', 34]],
      rep.items.map((t) => [day(t.date), day(t.paid_date), t.type === 'income' ? 'Receita' : t.nature === 'investimento' ? 'Investimento' : 'Despesa', t.name, t.top_name, t.category_name === t.top_name ? '' : t.category_name, v(t.type === 'income' ? t.amount_cents : -t.amount_cents), STATE[t.state], PAYMENT_METHODS[t.payment_method as 'pix'] ?? '', t.account_name ?? '', t.card_name ?? '', t.invoice_label ?? '', t.installment_no ? `${t.installment_no}/${t.installment_total}` : '', t.description, t.notes]))
    sheet('Meses', [['Mês', 12], ['Receitas', 16, 'money'], ['Despesas', 16, 'money'], ['Investido', 16, 'money'], ['Economia', 16, 'money'], ['Taxa de economia', 17, 'pct']], rep.months.map((m) => [m.label, v(m.income), v(m.expense), v(m.invested), v(m.saved), m.savings_rate]))
    const catRows = (list: Row[]) => list.flatMap((g) => [[g.name, '', v(g.total)], ...g.subs.map((s: Row) => [g.name, s.name, v(s.total)])])
    sheet('Despesas por categoria', [['Categoria', 34], ['Subcategoria', 30], ['Total', 16, 'money']], catRows(rep.expense_categories))
    sheet('Receitas por categoria', [['Categoria', 34], ['Subcategoria', 30], ['Total', 16, 'money']], catRows(rep.income_categories))
    sheet('Patrimônio', [['Mês', 12], ['Contas', 16, 'money'], ['Investimentos', 16, 'money'], ['Cartões', 16, 'money'], ['Dívidas', 16, 'money'], ['Líquido', 16, 'money']], rep.evolution.map((e) => [e.label, v(e.accounts), v(e.investments), v(-e.cards), v(-e.debts), v(e.total)]))
    return c.body(await wb.xlsx.writeBuffer() as ArrayBuffer, 200, { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="prumo-${from}-a-${to}.xlsx"` })
  })

  // ---------- Backup ----------
  r.get('/backup', (c) => {
    const uid = c.get('uid'), tables: Row = {}
    for (const t of USER_TABLES) tables[t] = db.all(`SELECT * FROM ${t} WHERE user_id=?`, uid).map(({ user_id: _u, ...x }) => (t === 'attachments' ? { ...x, data: Buffer.from(x.data).toString('base64') } : x))
    return c.body(JSON.stringify({ app: 'prumo', version: 1, created_at: nowIso(), settings: getSettings(db, uid), tables }), 200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="prumo-backup-${today()}.json"` })
  })
  /** Substitui todos os dados do usuário. Tudo ou nada: qualquer inconsistência desfaz a operação. */
  r.post('/restore', async (c) => {
    const uid = c.get('uid'), f = await upload(c, 200 * 1048576)
    // Cada identificador ganha um novo valor, então um backup nunca aponta para dados de outra pessoa.
    const ids = new Map<string, string>()
    const text = f.buf.toString('utf8').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (x) => ids.get(x) ?? ids.set(x, newId()).get(x)!)
    let data: any
    try { data = JSON.parse(text) } catch { bad('O arquivo não é um backup válido') }
    if (data?.app !== 'prumo' || data.version !== 1 || typeof data.tables !== 'object') bad('O arquivo não é um backup do Prumo')
    try {
      db.tx(() => {
        db.raw.exec('PRAGMA defer_foreign_keys = ON')
        for (const t of [...USER_TABLES].reverse()) db.run(`DELETE FROM ${t} WHERE user_id=?`, uid)
        for (const t of USER_TABLES) {
          const cols = new Set(db.all(`PRAGMA table_info(${t})`).map((x) => x.name)), fks = db.all(`PRAGMA foreign_key_list(${t})`).filter((k) => k.from !== 'user_id')
          for (const raw of data.tables[t] ?? []) {
            const row: Row = { ...Object.fromEntries(Object.entries(raw).filter(([k]) => cols.has(k))), user_id: uid }
            for (const k of fks) if (row[k.from] && !(k.table === t ? data.tables[t] : data.tables[k.table])?.some((p: Row) => p.id === row[k.from])) throw new Error(`vínculo ausente em ${t}`)
            for (const k of Object.keys(row)) if (/(^|_)date$|^next_due$|^deadline$/.test(k) && row[k] && !isValidDate(row[k])) throw new Error(`data inválida em ${t}`)
            for (const k of Object.keys(row)) if (/_cents$/.test(k) && row[k] !== null && !Number.isSafeInteger(row[k])) throw new Error(`valor inválido em ${t}`)
            if (t === 'attachments') row.data = Buffer.from(String(row.data), 'base64')
            db.insert(t, row)
          }
        }
        db.run('UPDATE users SET settings=? WHERE id=?', JSON.stringify(zSettings.parse(data.settings ?? {})), uid)
        new Ledger(db, uid).dashboard() // garante que os dados restaurados podem ser calculados antes de confirmar
        audit(db, uid, 'backup', 'restaurou', `Backup de ${formatDate(data.created_at)}`, null, { id: '' })
      })
    } catch (e) { console.error('Falha ao restaurar backup:', e); throw new HttpError(400, 'O backup está incompleto ou corrompido. Nenhum dado foi alterado.') }
    materialize(db, uid)
    return c.json({ ok: true })
  })
  return r
}
