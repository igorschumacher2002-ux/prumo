import { Lightbulb } from 'lucide-react'
import { type Any, useGet } from '../lib/api'
import { InsightList } from '../components/insights'
import { Bar, Empty, Loading } from '../components/ui'
import { Health } from './Dashboard'

export function Assistant() {
  const q = useGet('/insights'), d = q.data
  if (!d) return <Loading q={q} />
  return <>
    <div className="head"><h1>Assistente financeiro</h1></div>
    <div className="g-main">
      <section className="card flush"><div className="card-head"><h2>O que seus dados mostram</h2></div>{d.items.length ? <InsightList items={d.items} /> : <Empty icon={Lightbulb} title="Ainda não há o que analisar" text="As análises usam apenas o que você registra. Lance receitas e despesas para começar." />}</section>
      <div className="stack"><section className="card stack"><h2>Saúde financeira</h2><div className="row" style={{ gap: 18 }}><Health h={d.health} /><p className="muted small">{d.health.basis}</p></div>{d.health.parts.map((p: Any) => <div key={p.name} className="stack tight"><div className="row between"><span>{p.name}</span><span className="num muted">{p.points} de {p.max}</span></div><Bar label={p.name} value={p.points / p.max} color={p.points / p.max >= .6 ? 'var(--in-fill)' : p.points / p.max >= .35 ? 'var(--warn-fill)' : 'var(--out-fill)'} /><span className="faint small">{p.detail}</span></div>)}</section>
        <p className="faint small">As análises são calculadas a partir dos seus lançamentos. Projeções são estimativas, não garantias, e não substituem orientação profissional.</p></div>
    </div>
  </>
}
