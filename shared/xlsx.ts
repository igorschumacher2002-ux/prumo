import type ExcelJS from 'exceljs'
import { isValidDate, pad } from './dates.ts'
import { PAYMENT_METHODS } from './defaults.ts'

/** Planilhas são lidas e montadas no aparelho da pessoa: o servidor não precisa receber o arquivo. */
type Lib = typeof ExcelJS
type Row = Record<string, any>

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

export async function readRows(lib: Lib, name: string, buf: Uint8Array): Promise<string[][]> {
  let rows: string[][] = []
  if (/\.xlsx$/i.test(name) || (buf[0] === 0x50 && buf[1] === 0x4b)) {
    const wb = new lib.Workbook()
    try { await wb.xlsx.load(buf as any) } catch { throw new Error('Não foi possível ler a planilha. Salve como .xlsx ou .csv.') }
    wb.worksheets[0]?.eachRow((row) => { const v: string[] = []; for (let i = 1; i <= Math.min(row.cellCount, 50); i++) v.push(cellText(row.getCell(i).value).trim()); if (v.some(Boolean)) rows.push(v) })
  } else {
    if (buf[0] === 0xd0 && buf[1] === 0xcf) throw new Error('Planilhas .xls antigas não são aceitas. Salve como .xlsx ou .csv.')
    let text = new TextDecoder().decode(buf)
    if (text.includes('\ufffd')) text = new TextDecoder('latin1').decode(buf) // extratos antigos costumam vir em ISO-8859-1
    rows = parseCsv(text.replace(/^\ufeff/, ''))
  }
  if (rows.length > 5001) throw new Error('Importe no máximo 5.000 linhas por vez')
  if (rows.length < 2) throw new Error('O arquivo não tem linhas para importar')
  return rows
}

/** Recebe a resposta de /reports e devolve o arquivo .xlsx pronto. */
export async function buildXlsx(lib: Lib, rep: Row, nw: Row, cur: string): Promise<Uint8Array> {
  const wb = new lib.Workbook()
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
  const v = (n: number) => n / 100
  sheet('Resumo', [['Indicador', 34], ['Valor', 20, 'money']], [['Receitas do período', v(rep.income)], ['Despesas do período', v(rep.expense)], ['Economia do período', v(rep.saved)], ['Investido no período', v(rep.invested)], ['Saldo em contas hoje', v(nw.accounts)], ['Investimentos hoje', v(nw.investments)], ['Usado nos cartões hoje', v(nw.cards)], ['Dívidas em aberto hoje', v(nw.debts)], ['Patrimônio líquido hoje', v(nw.total)]])
  sheet('Lançamentos', [['Data', 12, 'date'], ['Pagamento', 12, 'date'], ['Tipo', 14], ['Nome', 34], ['Categoria', 28], ['Subcategoria', 26], ['Valor', 16, 'money'], ['Status', 13], ['Forma', 20], ['Conta', 20], ['Cartão', 18], ['Fatura', 11], ['Parcela', 10], ['Descrição', 34], ['Observações', 34]],
    rep.items.map((t: Row) => [day(t.date), day(t.paid_date), t.type === 'income' ? 'Receita' : t.nature === 'investimento' ? 'Investimento' : 'Despesa', t.name, t.top_name, t.category_name === t.top_name ? '' : t.category_name, v(t.type === 'income' ? t.amount_cents : -t.amount_cents), STATE[t.state], PAYMENT_METHODS[t.payment_method as 'pix'] ?? '', t.account_name ?? '', t.card_name ?? '', t.invoice_label ?? '', t.installment_no ? `${t.installment_no}/${t.installment_total}` : '', t.description, t.notes]))
  sheet('Meses', [['Mês', 12], ['Receitas', 16, 'money'], ['Despesas', 16, 'money'], ['Investido', 16, 'money'], ['Economia', 16, 'money'], ['Taxa de economia', 17, 'pct']], rep.months.map((m: Row) => [m.label, v(m.income), v(m.expense), v(m.invested), v(m.saved), m.savings_rate]))
  const catRows = (list: Row[]) => list.flatMap((g) => [[g.name, '', v(g.total)], ...g.subs.map((s: Row) => [g.name, s.name, v(s.total)])])
  sheet('Despesas por categoria', [['Categoria', 34], ['Subcategoria', 30], ['Total', 16, 'money']], catRows(rep.expense_categories))
  sheet('Receitas por categoria', [['Categoria', 34], ['Subcategoria', 30], ['Total', 16, 'money']], catRows(rep.income_categories))
  sheet('Patrimônio', [['Mês', 12], ['Contas', 16, 'money'], ['Investimentos', 16, 'money'], ['Cartões', 16, 'money'], ['Dívidas', 16, 'money'], ['Líquido', 16, 'money']], rep.evolution.map((e: Row) => [e.label, v(e.accounts), v(e.investments), v(-e.cards), v(-e.debts), v(e.total)]))
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer)
}
