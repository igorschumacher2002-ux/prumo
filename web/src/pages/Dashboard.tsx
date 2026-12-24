import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { CircleCheck, Minus, Plus } from 'lucide-react'
import { diffDays, formatDate } from '../../../shared/dates'
import { useCompose } from '../App'
import { type Any, pct, useGet, useMe, useMoney } from '../lib/api'
import { plural } from '../lib/util'
import { Donut, IncomeExpense, Ranking } from '../components/charts'
import { InsightList } from '../components/insights'
import { Quick } from '../components/Quick'
import { TxItem } from '../components/tx'
import { Chip, Empty, Loading, MonthNav, Seg } from '../components/ui'

const Line = ({ l, v, tone = '', sub, to }: { l: string; v: string; tone?: string; sub?: string; to?: string }) => <div><dt>{to ? <Link to={to} className="hover">{l}</Link> : l}{sub && <small>{sub}</small>}</dt><dd className={`num ${tone}`}>{v}</dd></div>

export function Health({ h }: { h: Any }) {
  const c = h.score === null ? 'var(--line-strong)' : h.score >= 60 ? 'var(--in-fill)' : h.score >= 40 ? 'var(--warn-fill)' : 'var(--out-fill)', len = 2 * Math.PI * 50
  return <div className="score" role="img" aria-label={h.score === null ? 'Saúde financeira: sem dados' : `Saúde financeira: ${h.score} de 100, ${h.label}`}><svg viewBox="0 0 116 116"><circle cx="58" cy="58" r="50" fill="none" stroke="var(--raised)" strokeWidth="10" /><circle cx="58" cy="58" r="50" fill="none" stroke={c} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${((h.score ?? 0) / 100) * len} ${len}`} style={{ transition: 'stroke-dasharray .7s' }} /></svg><div><b>{h.score ?? '–'}</b><span className="small muted">{h.score === null ? '' : h.label}</span></div></div>
}

export function Dashboard() {
  const me = useMe(), money = useMoney(), nav = useNavigate(), compose = useCompose(), [month, setMonth] = useState<string | null>(null), [span, setSpan] = useState<'6' | '12'>('6')
  const q = useGet(month ? `/dashboard?month=${month}` : '/dashboard'), d = q.data
  if (!d) return <Loading q={q} />
  const total = Math.max(d.balance, 0), used = total ? Math.min(1, d.committed / total) : d.committed ? 1 : 0, first = me.name.split(' ')[0]
  const spend = d.categories.reduce((s: number, c: Any) => s + c.total, 0), range = `from=${d.from}&to=${d.to}`, setup = d.setup
  return <>
    <div className="head"><h1>Olá, {first}</h1><div className="row wrap"><button className="btn add-in" onClick={() => compose({ type: 'income' })}><Plus size={18} />Adicionar receita</button><button className="btn add-out" onClick={() => compose({ type: 'expense' })}><Minus size={18} />Adicionar despesa</button></div></div>

    {(!setup.accounts || !setup.txs) && <section className="card"><div className="card-head"><h2>Primeiros passos</h2></div><ul className="stack">{([[setup.accounts, 'Cadastre sua conta e o saldo de hoje', '/contas?nova=1'], [setup.cards, 'Adicione seus cartões de crédito', '/cartoes?novo=1'], [setup.txs, 'Lance seu salário e suas contas fixas', '/receitas'], [setup.budgets, 'Defina limites por categoria', '/planejamento']] as [number, string, string][]).map(([done, l, to]) => <li key={l} className="row"><CircleCheck size={20} className={done ? 'in' : 'faint'} /><Link to={to} className={done ? 'muted' : 'link'}>{l}</Link></li>)}</ul></section>}

    <section className="card hero">
      <div>
        <span className="muted">Saldo total disponível em contas</span>
        <div className="big num">{money(d.balance)}</div>
        <div className="plumb" role="img" aria-label={`${money(d.committed)} comprometidos e ${money(d.free)} livres`}><i style={{ width: `${used * 100}%`, background: 'var(--out-fill)' }} /><i style={{ flex: 1, background: d.free > 0 ? 'var(--in-fill)' : 'var(--raised)' }} /></div>
        <div className="row wrap between"><span><i className="key" style={{ background: 'var(--out-fill)' }} />Comprometido até o fim do mês <b className="num strong">{money(d.committed)}</b></span><span><i className="key" style={{ background: 'var(--in-fill)' }} />{d.free < 0 ? 'Falta' : 'Livre'} <b className={`num strong ${d.free < 0 ? 'out' : ''}`}>{money(Math.abs(d.free))}</b></span></div>
        <div style={{ marginTop: 22 }}><Quick /><p className="faint small" style={{ marginTop: 7 }}>Escreva como falaria. Você confere antes de salvar.</p></div>
      </div>
      <div className="hero-side"><dl className="facts">
        <Line l="Quanto ganhei?" v={money(d.income)} tone="in" /><Line l="Quanto gastei?" v={money(d.expense)} tone="out" /><Line l="Quanto economizei?" v={money(d.saved)} tone={d.saved < 0 ? 'out' : 'in'} sub={d.savings_rate !== null ? `${pct(d.savings_rate)} da renda` : undefined} />
        <Line l="Quanto ainda posso gastar?" v={money(Math.max(0, d.can_spend))} tone="info" sub="Saldo e receitas previstas, menos contas e faturas do mês" /><Line l="Quanto tenho comprometido?" v={money(d.committed + d.committed_future)} sub={`${money(d.committed_future)} vencem depois deste mês`} />
      </dl></div>
    </section>

    <div className="head"><h2>Movimento do mês</h2><MonthNav month={d.month} onChange={setMonth} /></div>
    <div className="g3">
      <section className="card"><h2 style={{ marginBottom: 14 }}>Receitas e despesas</h2><dl className="facts"><Line l="Receitas recebidas" v={money(d.income)} tone="in" to={`/receitas?${range}&status=recebida`} /><Line l="Despesas realizadas" v={money(d.expense)} tone="out" to={`/despesas?${range}&status=realizado`} sub={d.invested ? `Mais ${money(d.invested)} investidos` : undefined} /><Line l="Saldo restante do mês" v={money(d.projected)} tone={d.projected < 0 ? 'out' : ''} sub={`Inclui ${money(d.income_expected)} a receber e ${money(d.expense_pending)} a pagar`} /></dl></section>
      <section className="card"><h2 style={{ marginBottom: 14 }}>Contas e faturas</h2><dl className="facts"><Line l="A pagar" v={money(d.to_pay.total)} tone="warn" sub={plural(d.to_pay.count, 'conta')} to={`/despesas?${range}&status=pendente`} /><Line l="Já pagas" v={money(d.paid.total)} tone="in" sub={plural(d.paid.count, 'conta')} to={`/despesas?${range}&status=pago`} /><Line l="Vencidas" v={money(d.overdue.total)} tone={d.overdue.count ? 'out' : ''} sub={plural(d.overdue.count, 'conta')} to="/despesas?status=atrasado&from=&to=" /></dl></section>
      <section className="card"><h2 style={{ marginBottom: 14 }}>Hoje e adiante</h2><dl className="facts"><Line l="Previsto para entrar" v={money(d.expected)} tone="info" sub={d.expected_late ? `Mais ${money(d.expected_late)} não recebidos no prazo` : 'Até o fim do mês'} to="/receitas" /><Line l="Usado nos cartões" v={money(d.card_used)} sub={`${money(d.card_available)} de limite disponível`} to="/cartoes" /><Line l="Dívidas em aberto" v={money(d.debt_total)} tone={d.debt_total ? 'out' : ''} sub={plural(d.debt_count, 'dívida')} to="/dividas" /></dl></section>
    </div>

    <div className="g-main">
      <section className="card"><div className="card-head"><h2>Receitas x despesas</h2><Seg label="Período" value={span} onChange={setSpan} options={[['6', '6 meses'], ['12', '12 meses']]} /></div><IncomeExpense data={d.series.slice(-Number(span))} /></section>
      <section className="card"><div className="card-head"><h2>Saúde financeira</h2><Link className="link small" to="/assistente">Ver análise</Link></div><div className="row" style={{ gap: 18, marginBottom: 14 }}><Health h={d.health} /><ul className="stack tight grow">{d.health.parts.map((p: Any) => <li key={p.name} className="row between small"><span className="muted">{p.name}</span><span className="num">{p.points}/{p.max}</span></li>)}{d.health.score === null && <li className="muted small">{d.health.basis}</li>}</ul></div><InsightList items={d.insights} compact /></section>
    </div>

    <section className="card"><div className="card-head"><h2>Para onde vai o dinheiro</h2><Link className="link small" to={`/relatorios?${range}`}>Ver relatório</Link></div>
      {d.categories.length ? <div className="g2" style={{ alignItems: 'center', gridTemplateColumns: 'minmax(0, 240px) minmax(0, 1fr)' }} data-stack><Donut data={d.categories} center={['Total do mês', money(spend)]} onPick={(id) => nav(`/despesas?category=${id}&${range}`)} /><Ranking limit={7} data={d.categories} onPick={(c) => nav(`/despesas?category=${c.id}&${range}`)} /></div> : <Empty title="Nenhum gasto neste mês" text="Quando você lançar despesas, a divisão por categoria aparece aqui." />}</section>

    <div className="g2">
      <section className="card flush"><div className="card-head"><h2>Próximos vencimentos</h2><Link className="link small" to="/calendario">Abrir calendário</Link></div>
        {d.upcoming.slice(0, 7).map((u: Any) => { const n = diffDays(d.today, u.date); return <Link className="item" key={u.kind + u.id} to={u.kind === 'fatura' ? `/cartoes?card=${u.card_id}&fatura=${u.id}` : `/despesas?abrir=${u.id}&from=&to=`}><Chip icon={u.icon} color={u.color} /><span className="grow"><span className="t" style={{ display: 'block' }}>{u.name}{u.no ? ` ${u.no}/${u.total}` : ''}</span><span className={`s ${u.late ? 'out' : ''}`}>{u.late ? `Venceu em ${formatDate(u.date)}` : n === 0 ? 'Vence hoje' : n === 1 ? 'Vence amanhã' : `Vence em ${formatDate(u.date)}`}</span></span><b className="num strong">{money(u.amount)}</b></Link> })}
        {!d.upcoming.length && <Empty icon={CircleCheck} title="Nada vence nos próximos 7 dias" />}</section>
      <section className="card flush"><div className="card-head"><h2>Últimos lançamentos</h2><Link className="link small" to="/lancamentos">Ver todos</Link></div>{d.recent.map((t: Any) => <TxItem key={t.id} t={t} showDate />)}{!d.recent.length && <Empty title="Nenhum lançamento ainda" text="Use os botões no topo para começar." />}</section>
    </div>
  </>
}
