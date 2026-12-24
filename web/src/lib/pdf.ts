import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { formatDate, monthShort } from '../../../shared/dates'
import { PAYMENT_METHODS } from '../../../shared/defaults'
import { formatMoney } from '../../../shared/money'
import type { Any } from './api'

const STATE: Any = { prevista: 'Prevista', recebida: 'Recebida', pendente: 'Pendente', pago: 'Pago', atrasado: 'Atrasado', fatura: 'Na fatura', cancelado: 'Cancelado' }
export function reportPdf(r: Any, me: Any, filters: string) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' }), m = (n: number) => formatMoney(n, me.settings.currency), p = (n: number | null) => (n === null ? '-' : `${(n * 100).toFixed(1).replace('.', ',')}%`)
  doc.setFont('helvetica', 'bold').setFontSize(18).text('Relatório financeiro', 14, 18)
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(90).text(`${me.name}. Período de ${formatDate(r.from)} a ${formatDate(r.to)}. Gerado em ${formatDate(me.today)}.`, 14, 25)
  let y = 32
  if (filters) { const l = doc.splitTextToSize(`Filtros: ${filters}`, 180); doc.text(l, 14, y - 2); y += l.length * 5 }
  const table = (title: string, head: string[], body: any[][], right: number[] = []) => {
    if (!body.length) return
    if (y > 258) { doc.addPage(); y = 18 }
    doc.setFont('helvetica', 'bold').setFontSize(12).setTextColor(20).text(title, 14, y + 4)
    autoTable(doc, { startY: y + 7, head: [head], body, margin: { left: 14, right: 14, bottom: 16 }, styles: { fontSize: 8.5, cellPadding: 1.8 }, headStyles: { fillColor: [34, 38, 43], textColor: 255 }, alternateRowStyles: { fillColor: [246, 247, 248] }, columnStyles: Object.fromEntries(right.map((i) => [i, { halign: 'right' }])), didParseCell: (d) => { if (d.section === 'head' && right.includes(d.column.index)) d.cell.styles.halign = 'right' } })
    y = (doc as any).lastAutoTable.finalY + 8
  }
  table('Resumo', ['Receitas', 'Despesas', 'Economia', 'Taxa de economia', 'Investido'], [[m(r.income), m(r.expense), m(r.saved), p(r.savings_rate), m(r.invested)]])
  table('Comparativo mensal', ['Mês', 'Receitas', 'Despesas', 'Economia', 'Taxa'], r.months.map((x: Any) => [monthShort(x.month), m(x.income), m(x.expense), m(x.saved), p(x.savings_rate)]), [1, 2, 3, 4])
  const cats = (l: Any[], t: number) => l.map((c) => [c.name, String(c.count), m(c.total), p(t ? c.total / t : 0)])
  table('Despesas por categoria', ['Categoria', 'Lançamentos', 'Total', 'Parte'], cats(r.expense_categories, r.expense), [1, 2, 3])
  table('Receitas por categoria', ['Categoria', 'Lançamentos', 'Total', 'Parte'], cats(r.income_categories, r.income), [1, 2, 3])
  table('Gastos por forma de pagamento', ['Forma', 'Lançamentos', 'Total'], r.methods.map((x: Any) => [PAYMENT_METHODS[x.key as 'pix'] ?? 'Não informada', String(x.count), m(x.total)]), [1, 2])
  table('Gastos por cartão', ['Cartão', 'Lançamentos', 'Total'], r.cards.map((x: Any) => [x.name, String(x.count), m(x.total)]), [1, 2])
  table('Evolução do patrimônio', ['Mês', 'Contas', 'Investimentos', 'Cartões', 'Dívidas', 'Líquido'], r.evolution.map((x: Any) => [monthShort(x.month), m(x.accounts), m(x.investments), m(-x.cards), m(-x.debts), m(x.total)]), [1, 2, 3, 4, 5])
  table('Lançamentos', ['Data', 'Nome', 'Categoria', 'Conta ou cartão', 'Status', 'Valor'], r.items.map((t: Any) => [formatDate(t.date), t.name + (t.installment_no ? ` ${t.installment_no}/${t.installment_total}` : ''), t.category_name, t.card_name ?? t.account_name ?? '', STATE[t.state], m(t.type === 'income' ? t.amount_cents : -t.amount_cents)]), [5])
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) doc.setPage(i).setFont('helvetica', 'normal').setFontSize(8).setTextColor(120).text(`Prumo, página ${i} de ${n}`, 196, 290, { align: 'right' })
  doc.save(`prumo-relatorio-${r.from}-a-${r.to}.pdf`)
}
