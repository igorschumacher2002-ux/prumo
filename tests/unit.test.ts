import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addMonths, occurrence, periodOf, periodRange } from '../shared/dates.ts'
import { invoiceDates, invoiceRef } from '../shared/invoice.ts'
import { formatMoney, parseMoney, splitCents } from '../shared/money.ts'
import { quickParse } from '../shared/quickparse.ts'
import { parseCsv } from '../server/routes/files.ts'

test('dinheiro: leitura e formato brasileiro', () => {
  const cases: [any, number | null][] = [['1.234,56', 123456], ['R$ 35', 3500], ['35,5', 3550], ['1.234', 123400], ['12.50', 1250], ['1,234.56', 123456], ['-10,00', -1000], ['(10,00)', -1000], [0.29, 29], [1.005, 101], ['abc', null], ['', null]]
  for (const [i, o] of cases) assert.equal(parseMoney(i), o, String(i))
  assert.equal(formatMoney(123456), 'R$ 1.234,56')
  assert.deepEqual(splitCents(10000, 3), [3334, 3333, 3333])
})
test('datas: fim de mês, ano bissexto e mês financeiro', () => {
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28')
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29')
  assert.equal(occurrence('2026-12-31', 'mensal', 3), '2027-03-31')
  assert.equal(occurrence('2026-12-05', 'quinzenal', 1), '2026-12-20')
  assert.equal(occurrence('2026-12-05', 'quinzenal', 2), '2027-01-05')
  assert.deepEqual(periodRange('2026-12', 5), { from: '2026-12-05', to: '2027-01-04' })
  assert.equal(periodOf('2027-01-04', 5), '2026-12')
})
test('fatura: fechamento e vencimento', () => {
  assert.equal(invoiceRef('2026-12-19', 20), '2026-12')
  assert.equal(invoiceRef('2026-12-20', 20), '2027-01')
  assert.deepEqual(invoiceDates('2026-12', 20, 5), { closing_date: '2026-12-20', due_date: '2027-01-05' })
  assert.deepEqual(invoiceDates('2026-12', 3, 10), { closing_date: '2026-12-03', due_date: '2026-12-10' })
  assert.equal(invoiceRef('2027-02-27', 31), '2027-02')
  assert.equal(invoiceRef('2027-02-28', 31), '2027-03')
})
test('lançamento rápido em português', () => {
  const ctx = {
    today: '2026-12-10', // quinta-feira
    categories: [{ id: 'al', name: 'Alimentação', kind: 'expense', parent_id: null }, { id: 're', name: 'Restaurantes', kind: 'expense', parent_id: 'al' }, { id: 'su', name: 'Supermercado', kind: 'expense', parent_id: 'al' },
      { id: 'tr', name: 'Transporte', kind: 'expense', parent_id: null }, { id: 'ap', name: 'Aplicativos de transporte', kind: 'expense', parent_id: 'tr' },
      { id: 'cp', name: 'Compras pessoais', kind: 'expense', parent_id: null }, { id: 'ce', name: 'Celulares', kind: 'expense', parent_id: 'cp' }, { id: 'sa', name: 'Salário', kind: 'income', parent_id: null }] as any,
    accounts: [{ id: 'itau', name: 'Itaú' }], cards: [{ id: 'nu', name: 'Nubank' }],
  }
  const p = (s: string) => quickParse(s, ctx)
  const has = (s: string, o: object) => assert.deepEqual({ ...p(s), ...o }, p(s), `${s} -> ${JSON.stringify(p(s))}`)
  has('Hoje gastei R$ 35,00 no almoço.', { type: 'expense', name: 'Almoço', amount_cents: 3500, date: '2026-12-10', category_id: 're' })
  has('ontem paguei 1.250,90 no supermercado com pix', { name: 'Supermercado', amount_cents: 125090, date: '2026-12-09', category_id: 'su', payment_method: 'pix' })
  has('Recebi 3 mil de salário dia 5', { type: 'income', amount_cents: 300000, date: '2026-12-05', category_id: 'sa' })
  has('comprei um celular de R$ 2.400 em 12x no nubank', { name: 'Celular', amount_cents: 240000, installments: 12, card_id: 'nu', payment_method: 'credito', category_id: 'ce' })
  has('celular 10x de 199,90 no cartão', { amount_cents: 199900, installments: 10, card_id: 'nu' })
  has('uber 23 segunda', { amount_cents: 2300, date: '2026-12-07', category_id: 'ap', name: 'Uber' })
  has('mercado 87,40 no itaú 02/12', { amount_cents: 8740, date: '2026-12-02', account_id: 'itau', name: 'Mercado' })
  has('99 18,50', { amount_cents: 1850 })
  assert.equal(p('almoço com a Ana').amount_cents, null)
})
test('CSV: delimitador, aspas e quebras', () => {
  assert.deepEqual(parseCsv('Data;Nome;Valor\n01/12/2026;"Café; pão";-12,50\n'), [['Data', 'Nome', 'Valor'], ['01/12/2026', 'Café; pão', '-12,50']])
  assert.deepEqual(parseCsv('a,b\n"x ""y""",2'), [['a', 'b'], ['x "y"', '2']])
})
