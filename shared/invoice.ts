import { clampDay, ymAdd } from './dates.ts'

/** Mês (AAAA-MM) de fechamento da fatura que recebe a compra. No dia do fechamento a compra já vai para a próxima. */
export const invoiceRef = (date: string, closingDay: number) => {
  const ym = date.slice(0, 7)
  return date < clampDay(ym, closingDay) ? ym : ymAdd(ym, 1)
}
/** O vencimento é a primeira data com o dia de vencimento posterior ao fechamento. */
export const invoiceDates = (ref: string, closingDay: number, dueDay: number) => {
  const closing_date = clampDay(ref, closingDay)
  const same = clampDay(ref, dueDay)
  return { closing_date, due_date: same > closing_date ? same : clampDay(ymAdd(ref, 1), dueDay) }
}
