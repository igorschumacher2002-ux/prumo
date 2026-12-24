import { useState } from 'react'
import { useNavigate } from 'react-router'
import { addDays, daysInMonth, formatDate, weekday } from '../../../shared/dates'
import { type Any, useGet, useMe, useMoney } from '../lib/api'
import { TxForm } from '../components/TxForm'
import { Empty, Loading, MonthNav, Stat } from '../components/ui'

const K: Record<string, [string, string]> = { entrada: ['Entrada recebida', '#22b573'], prevista: ['Entrada prevista', '#338ced'], pendente: ['Conta pendente', '#d9961c'], pago: ['Pagamento feito', '#7d8590'], atrasado: ['Atrasado', '#e5484d'], cartao: ['Assinatura no cartão', '#9887ef'] }

export function Calendar() {
  const { today } = useMe(), money = useMoney(), nav = useNavigate(), [month, setMonth] = useState(today.slice(0, 7)), [sel, setSel] = useState(today), [edit, setEdit] = useState<string | null>(null), q = useGet<Any[]>(`/calendar?month=${month}`)
  if (!q.data) return <Loading q={q} />
  const ev = q.data, first = `${month}-01`, start = addDays(first, -weekday(first)), n = Math.ceil((weekday(first) + daysInMonth(month)) / 7) * 7, of = (d: string) => ev.filter((e) => e.date === d), sum = (...k: string[]) => ev.filter((e) => k.includes(e.kind)).reduce((s, e) => s + e.amount, 0), inMonth = sel.startsWith(month)
  const late = ev.filter((e) => e.kind === 'atrasado' && e.type === 'expense').reduce((s, e) => s + e.amount, 0), days = inMonth ? [sel] : []
  return <>
    <div className="head"><h1>Calendário</h1><MonthNav month={month} onChange={(m) => { setMonth(m); setSel(m === today.slice(0, 7) ? today : `${m}-01`) }} /></div>
    <div className="card row wrap" style={{ gap: '14px 40px' }}><Stat label="Entrou" value={money(sum('entrada'))} tone="in" /><Stat label="Vai entrar" value={money(sum('prevista'))} tone="info" /><Stat label="A pagar" value={money(sum('pendente'))} tone="warn" /><Stat label="Pago" value={money(sum('pago'))} /><Stat label="Em atraso" value={money(late)} tone={late ? 'out' : ''} /></div>
    <div className="legend">{Object.values(K).map(([l, c]) => <span key={l}><i className="key" style={{ background: c }} />{l}</span>)}</div>
    <div className="g-main"><section className="card flush"><div className="cal">{['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => <div className="wd" key={d}>{d}</div>)}
      {Array.from({ length: n }, (_, i) => addDays(start, i)).map((d) => { if (!d.startsWith(month)) return <div key={d} className="cell off" />; const l = of(d); return <button key={d} className={`cell ${d === today ? 'now' : ''} ${d === sel ? 'sel' : ''}`} aria-label={`${formatDate(d)}, ${l.length} eventos`} aria-pressed={d === sel} onClick={() => setSel(d)}><span className="d">{Number(d.slice(8))}</span>{l.slice(0, 3).map((e) => <span key={e.id} className="ev" style={{ '--e': K[e.kind][1] } as any}>{e.name}</span>)}{l.length > 3 && <span className="faint hide-m" style={{ fontSize: '.77rem' }}>mais {l.length - 3}</span>}<span className="evdots">{l.slice(0, 6).map((e) => <i key={e.id} style={{ background: K[e.kind][1] }} />)}</span></button> })}</div></section>
      <section className="card flush"><div className="card-head"><h2>{inMonth ? (sel === today ? 'Hoje' : formatDate(sel)) : 'Escolha um dia'}</h2></div>{days.flatMap(of).map((e) => <button key={e.id} className="item" onClick={() => (e.source === 'invoice' ? nav(`/cartoes?card=${e.card_id}&fatura=${e.id}`) : setEdit(e.id))}><i className="key" style={{ background: K[e.kind][1], margin: 0 }} /><span className="grow"><span className="t" style={{ display: 'block' }}>{e.name}</span><span className="s">{e.kind === 'atrasado' && e.type === 'income' ? 'Entrada não recebida' : K[e.kind][0]}</span></span><span className={`num strong ${e.type === 'income' ? 'in' : ''}`}>{money(e.amount)}</span></button>)}{!days.flatMap(of).length && <Empty title="Nenhum evento neste dia" />}</section></div>
    {edit && <TxForm id={edit} onClose={() => setEdit(null)} />}
  </>
}
