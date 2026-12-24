/** Datas são sempre strings ISO 'AAAA-MM-DD'; meses são 'AAAA-MM'. Sem fuso, sem objetos Date vazando. */
export const pad = (n: number) => String(n).padStart(2, '0')
const split = (d: string) => d.split('-').map(Number) as [number, number, number]

export const daysInMonth = (ym: string) => {
  const [y, m] = split(ym)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function isValidDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const [y, m, d] = split(s)
  return y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(s.slice(0, 7))
}

export const ymAdd = (ym: string, n: number) => {
  const [y, m] = split(ym)
  const t = y * 12 + (m - 1) + n
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`
}
export const ymDiff = (a: string, b: string) => {
  const [ya, ma] = split(a), [yb, mb] = split(b)
  return (yb - ya) * 12 + (mb - ma)
}

/** Dia dentro do mês, limitado ao último dia existente (31 em fevereiro vira 28/29). */
export const clampDay = (ym: string, day: number) => `${ym}-${pad(Math.min(day, daysInMonth(ym)))}`
export const addMonths = (date: string, n: number) => clampDay(ymAdd(date.slice(0, 7), n), Number(date.slice(8)))

export const addDays = (date: string, n: number) => {
  const [y, m, d] = split(date)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
export const diffDays = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86400000
export const weekday = (date: string) => new Date(date + 'T00:00:00Z').getUTCDay()

/** Mês financeiro: com início no dia 5, "2026-12" vai de 05/12 a 04/01. */
export const periodOf = (date: string, startDay: number) =>
  Number(date.slice(8)) >= startDay ? date.slice(0, 7) : ymAdd(date.slice(0, 7), -1)
export const periodRange = (ym: string, startDay: number) => ({
  from: `${ym}-${pad(startDay)}`,
  to: addDays(`${ymAdd(ym, 1)}-${pad(startDay)}`, -1),
})

export type Frequency = 'semanal' | 'quinzenal' | 'mensal' | 'anual'

/** Data da k-ésima ocorrência, sempre calculada a partir do início para o dia 31 não "escorregar". */
export function occurrence(start: string, freq: Frequency, k: number) {
  if (freq === 'semanal') return addDays(start, 7 * k)
  if (freq === 'mensal') return addMonths(start, k)
  if (freq === 'anual') return addMonths(start, 12 * k)
  const base = addMonths(start, Math.floor(k / 2))
  return k % 2 ? addDays(base, 15) : base
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
export const formatDate = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—')
export const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} de ${ym.slice(0, 4)}`
export const monthShort = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1].slice(0, 3)}/${ym.slice(2, 4)}`

export const todayIn = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
