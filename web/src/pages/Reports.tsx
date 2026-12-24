import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { FileSpreadsheet, FileText, Filter } from 'lucide-react'
import { formatDate, monthName, periodOf, periodRange, ymAdd } from '../../../shared/dates'
import { PAYMENT_METHODS } from '../../../shared/defaults'
import { type Any, pct, useGet, useList, useMe, useMoney, useToast } from '../lib/api'
import { exportXlsx } from '../lib/files'
import { qs } from '../lib/util'
import { IncomeExpense, Ranking, Trend } from '../components/charts'
import { Empty, Loading, Seg, Stat, STATES } from '../components/ui'
import { FilterFields } from './Transactions'

export function Reports() {
  const me = useMe(), { today, settings } = me, money = useMoney(), nav = useNavigate(), toast = useToast(), [sp, setSp] = useSearchParams(), [panel, setPanel] = useState(false)
  const cats = useList('/categories'), accounts = useList('/accounts'), cards = useList('/cards')
  const month = periodOf(today, settings.monthStart), r1 = (a: string, b: string) => ({ from: periodRange(a, settings.monthStart).from, to: periodRange(b, settings.monthStart).to })
  const P: Record<string, Any> = { mes: r1(month, month), ant: r1(ymAdd(month, -1), ymAdd(month, -1)), s6: r1(ymAdd(month, -5), month), s12: r1(ymAdd(month, -11), month), ano: r1(`${month.slice(0, 4)}-01`, `${month.slice(0, 4)}-12`) }
  const v: Any = { ...P.mes, ...Object.fromEntries([...sp].filter(([, x]) => x)) }, preset = Object.keys(P).find((k) => P[k].from === v.from && P[k].to === v.to) ?? 'livre'
  const set = (o: Any) => { const n = { ...v, ...o }; setSp(Object.fromEntries(Object.entries(n).filter(([, x]) => x)) as any, { replace: true }) }
  const query = qs(v), q = useGet(`/reports?${query}`), r = q.data
  const prev = useGet(r && r.months.length === 1 ? `/reports?${qs({ ...v, ...r1(ymAdd(r.months[0].month, -1), ymAdd(r.months[0].month, -1)) })}` : null).data
  if (!r) return <Loading q={q} />
  const open = (o: Any) => nav(`/lancamentos?${qs({ from: v.from, to: v.to, status: 'realizado', ...o })}`)
  const many = r.months.length > 1
  const delta = (a: number, b?: number) => (!many && b ? `${a >= b ? 'aumento' : 'queda'} de ${pct(Math.abs(a - b) / b)} sobre o mês anterior` : undefined)
  const desc = [v.type && ({ income: 'receitas', expense: 'despesas', investment: 'investimentos' } as Any)[v.type], v.category && cats.find((c) => c.id === v.category)?.name, v.account && accounts.find((c) => c.id === v.account)?.name, v.card && cards.find((c) => c.id === v.card)?.name, v.method && PAYMENT_METHODS[v.method as 'pix'], v.status && (STATES[v.status]?.[0] ?? 'realizados e previstos')].filter(Boolean).join(', ')
  return <>
    <div className="head"><h1>Relatórios</h1><div className="row wrap"><button className="btn" onClick={async () => { try { (await import('../lib/pdf')).reportPdf(r, me, desc) } catch { toast('Não foi possível gerar o PDF', true) } }}><FileText size={18} />Exportar PDF</button><button className="btn" onClick={() => exportXlsx(query, settings.currency).catch((e) => toast(e.message, true))}><FileSpreadsheet size={18} />Exportar Excel</button></div></div>
    <div className="row wrap between"><Seg label="Período" value={preset} onChange={(k) => P[k] ? set(P[k]) : setPanel(true)} options={[['mes', 'Este mês'], ['ant', 'Mês anterior'], ['s6', '6 meses'], ['s12', '12 meses'], ['ano', 'Ano'], ['livre', 'Período livre']]} /><button className="btn sm" aria-expanded={panel} onClick={() => setPanel(!panel)}><Filter size={16} />Filtros</button></div>
    {panel && <div className="card"><div className="auto" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(210px, 100%), 1fr))', gap: 14 }}><FilterFields v={v} set={set} /></div><button className="btn sm" style={{ marginTop: 14 }} onClick={() => setSp({})}>Limpar filtros</button></div>}
    <p className="muted small">{formatDate(r.from)} a {formatDate(r.to)}. {v.status ? `Filtro: ${desc}.` : `Considera o que já foi recebido, pago ou comprado no cartão.${desc ? ` Filtro: ${desc}.` : ''}`}</p>
    <div className="card row wrap" style={{ gap: '16px 44px' }}><Stat label="Receitas" value={money(r.income)} tone="in" sub={delta(r.income, prev?.income)} /><Stat label="Despesas" value={money(r.expense)} tone="out" sub={delta(r.expense, prev?.expense)} /><Stat label="Economia" value={money(r.saved)} tone={r.saved < 0 ? 'out' : ''} /><Stat label="Taxa de economia" value={pct(r.savings_rate, 1)} /><Stat label="Investido" value={money(r.invested)} tone="info" /></div>
    {many && <section className="card"><h2 style={{ marginBottom: 12 }}>Comparativo entre meses</h2><IncomeExpense data={r.months} /></section>}
    <div className="g2"><section className="card"><h2 style={{ marginBottom: 12 }}>Despesas por categoria</h2>{r.expense_categories.length ? <Ranking data={r.expense_categories} onPick={(c) => open({ category: c.id })} /> : <Empty title="Sem despesas no período" />}</section>
      <section className="card"><h2 style={{ marginBottom: 12 }}>Receitas por categoria</h2>{r.income_categories.length ? <Ranking data={r.income_categories} onPick={(c) => open({ category: c.id, type: 'income' })} /> : <Empty title="Sem receitas no período" />}</section>
      <section className="card"><h2 style={{ marginBottom: 12 }}>Gastos por forma de pagamento</h2>{r.methods.length ? <Ranking data={r.methods.map((x: Any) => ({ ...x, name: PAYMENT_METHODS[x.key as 'pix'] ?? 'Não informada' }))} color="var(--info-fill)" onPick={(x) => x.key && open({ method: x.key })} /> : <Empty title="Sem despesas no período" />}</section>
      <section className="card"><h2 style={{ marginBottom: 12 }}>Gastos por cartão</h2>{r.cards.length ? <Ranking data={r.cards} onPick={(x) => open({ card: x.key })} /> : <Empty title="Sem compras no cartão" />}</section></div>
    <section className="card"><h2 style={{ marginBottom: 4 }}>Evolução do patrimônio</h2><p className="muted small" style={{ marginBottom: 10 }}>Contas e investimentos, menos cartões e dívidas. Os filtros não se aplicam aqui.</p>{r.evolution.length ? <Trend data={r.evolution} dataKey="total" name="Patrimônio líquido" extra={[['accounts', 'Contas'], ['investments', 'Investimentos'], ['cards', 'Cartões'], ['debts', 'Dívidas']]} /> : <Empty title="Sem dados no período" />}</section>
    <div className="g2"><section className="card"><h2 style={{ marginBottom: 10 }}>Evolução das dívidas</h2>{r.evolution.some((e: Any) => e.debts) ? <Trend data={r.evolution} dataKey="debts" name="Dívidas em aberto" color="var(--out-fill)" /> : <Empty title="Nenhuma dívida no período" />}</section>
      <section className="card"><h2 style={{ marginBottom: 10 }}>Taxa de economia mensal</h2>{r.months.some((e: Any) => e.savings_rate !== null) ? <Trend percent data={r.months} dataKey="savings_rate" name="Taxa de economia" color="var(--in-fill)" /> : <Empty title="Sem receitas no período" />}</section></div>
    <section className="card flush"><div className="card-head" style={{ marginBottom: 6 }}><h2>Tabela mensal</h2></div><div className="scroll"><table className="tbl"><thead><tr><th>Mês</th><th className="r">Receitas</th><th className="r">Despesas</th><th className="r">Economia</th><th className="r">Taxa</th><th className="r">Investido</th></tr></thead><tbody>{r.months.map((x: Any) => <tr key={x.month}><td className="nowrap">{monthName(x.month)}</td><td className="r num">{money(x.income)}</td><td className="r num">{money(x.expense)}</td><td className={`r num ${x.saved < 0 ? 'out' : x.saved ? 'in' : ''}`}>{money(x.saved)}</td><td className="r num">{pct(x.savings_rate, 1)}</td><td className="r num">{money(x.invested)}</td></tr>)}</tbody></table></div></section>
  </>
}
