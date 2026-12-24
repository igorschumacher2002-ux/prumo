/** Todo valor monetário do sistema é um inteiro em centavos. */
const cache = new Map<string, Intl.NumberFormat>()
export function formatMoney(cents: number, currency = 'BRL') {
  let f = cache.get(currency)
  if (!f) cache.set(currency, (f = new Intl.NumberFormat('pt-BR', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 })))
  return f.format((cents || 0) / 100).replace(/\u00a0/g, ' ')
}

/** Aceita "1.234,56", "R$ 35", "-12.50", "1,234.56", "(10,00)". Retorna centavos ou null. */
export function parseMoney(input: unknown): number | null {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(Number((input * 100).toFixed(4))) : null
  let s = String(input ?? '').trim()
  if (!s) return null
  const negative = /^\(.*\)$/.test(s) || /-/.test(s) || /\bD$/i.test(s)
  s = s.replace(/[^\d.,]/g, '')
  if (!/\d/.test(s)) return null
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.')
  let dec = Math.max(comma, dot)
  // Um único separador seguido de exatamente 3 dígitos é separador de milhar ("1.234").
  if (dec >= 0 && s.length - dec - 1 === 3 && (comma < 0 || dot < 0)) dec = -1
  const int = (dec >= 0 ? s.slice(0, dec) : s).replace(/\D/g, '') || '0'
  const frac = dec >= 0 ? s.slice(dec + 1).replace(/\D/g, '').padEnd(2, '0').slice(0, 2) : '00'
  const cents = Number(int) * 100 + Number(frac)
  return Number.isSafeInteger(cents) ? (negative ? -cents : cents) : null
}

/** Divide sem perder centavos: 100,00 em 3x = 33,34 + 33,33 + 33,33. */
export function splitCents(total: number, parts: number): number[] {
  const base = Math.floor(total / parts), rest = total - base * parts
  return Array.from({ length: parts }, (_, i) => base + (i < rest ? 1 : 0))
}
