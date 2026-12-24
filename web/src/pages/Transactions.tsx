import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { BookmarkPlus, Filter, Minus, Plus, X } from 'lucide-react'
import { formatDate, monthName, periodOf, periodRange } from '../../../shared/dates'
import { PAYMENT_METHODS } from '../../../shared/defaults'
import { useCompose } from '../App'
import { type Any, useAct, useGet, useList, useMe, useMoney } from '../lib/api'
import { plural, qs } from '../lib/util'
import { TxForm } from '../components/TxForm'
import { TxItem } from '../components/tx'
import { CategoryPicker, Empty, Field, Loading, Modal, MonthNav, Stat } from '../components/ui'

const KEYS = ['from', 'to', 'type', 'category', 'account', 'card', 'status', 'method', 'q'] as const
export function FilterFields({ v, set, type }: { v: Any; set: (o: Any) => void; type?: string }) {
  const cats = useList('/categories'), accounts = useList('/accounts'), cards = useList('/cards'), t = type ?? v.type
  return <>
    <Field label="De"><input type="date" value={v.from ?? ''} onChange={(e) => set({ from: e.target.value })} /></Field><Field label="Até"><input type="date" value={v.to ?? ''} onChange={(e) => set({ to: e.target.value })} /></Field>
    {!type && <Field label="Tipo"><select value={v.type ?? ''} onChange={(e) => set({ type: e.target.value, category: '' })}><option value="">Todos</option><option value="income">Receitas</option><option value="expense">Despesas</option><option value="investment">Investimentos</option></select></Field>}
    <Field label="Status"><select value={v.status ?? ''} onChange={(e) => set({ status: e.target.value })}><option value="">Todos</option><option value="realizado">Realizados</option><option value="ativos">Realizados e previstos</option>{t !== 'income' && <option value="pago">Pagos</option>}{t !== 'expense' && <option value="recebida">Recebidas</option>}<option value="pendente">Pendentes ou previstos</option><option value="atrasado">Atrasados</option>{t !== 'income' && <option value="fatura">Na fatura</option>}<option value="cancelado">Cancelados</option></select></Field>
    <Field label="Categoria"><CategoryPicker cats={cats} kind={t === 'income' ? 'income' : 'expense'} value={v.category ?? ''} onChange={(category) => set({ category })} placeholder="Todas" /></Field>
    <Field label="Conta"><select value={v.account ?? ''} onChange={(e) => set({ account: e.target.value, card: '' })}><option value="">Todas</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
    {t !== 'income' && <><Field label="Cartão"><select value={v.card ?? ''} onChange={(e) => set({ card: e.target.value, account: '' })}><option value="">Todos</option>{cards.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Forma de pagamento"><select value={v.method ?? ''} onChange={(e) => set({ method: e.target.value })}><option value="">Todas</option>{Object.entries(PAYMENT_METHODS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field></>}
  </>
}

export function Transactions({ type }: { type?: 'income' | 'expense' }) {
  const { today, settings } = useMe(), money = useMoney(), compose = useCompose(), { act } = useAct(), [sp, setSp] = useSearchParams(), [panel, setPanel] = useState(false), [naming, setNaming] = useState<string | null>(null)
  const month = periodOf(today, settings.monthStart), range = periodRange(month, settings.monthStart), searching = sp.has('q') || sp.has('status') || sp.has('abrir')
  const v: Any = Object.fromEntries(KEYS.map((k) => [k, sp.get(k) ?? (k === 'from' && !searching ? range.from : k === 'to' && !searching ? range.to : '')]))
  const [page, setPage] = useState(1), key = sp.toString()
  useEffect(() => setPage(1), [key])
  const set = (o: Any) => { const n = new URLSearchParams(sp); for (const [k, x] of Object.entries({ from: v.from, to: v.to, ...o })) x || k === 'from' || k === 'to' ? n.set(k, x as string) : n.delete(k); n.delete('abrir'); setSp(n, { replace: true }) }
  const q = useGet(`/transactions?${qs({ ...v, type: type ?? v.type, page, sort: sp.get('sort') ?? '', dir: sp.get('dir') ?? '' })}`), d = q.data, path = type === 'income' ? '/receitas' : type === 'expense' ? '/despesas' : '/lancamentos'
  const m = v.from ? periodOf(v.from, settings.monthStart) : null, whole = m && periodRange(m, settings.monthStart).from === v.from && periodRange(m, settings.monthStart).to === v.to
  const active = ['category', 'account', 'card', 'status', 'method', 'q', ...(type ? [] : ['type'])].filter((k) => v[k]).length, saved = settings.filters.filter((f: Any) => f.path === path), abrir = sp.get('abrir')
  const byName = sp.get('sort') === 'amount' || sp.get('sort') === 'name'
  let last = ''
  return <>
    <div className="head"><h1>{type === 'income' ? 'Receitas' : type === 'expense' ? 'Despesas' : 'Lançamentos'}</h1><div className="row wrap">{type !== 'expense' && <button className="btn add-in" onClick={() => compose({ type: 'income' })}><Plus size={18} />Adicionar receita</button>}{type !== 'income' && <button className="btn add-out" onClick={() => compose({ type: 'expense' })}><Minus size={18} />Adicionar despesa</button>}</div></div>
    <div className="row wrap between">{whole ? <MonthNav month={m!} onChange={(x) => set(periodRange(x, settings.monthStart))} /> : <div className="row"><span className="strong">{v.from || v.to ? `${v.from ? formatDate(v.from) : 'Início'} a ${v.to ? formatDate(v.to) : 'sem fim'}` : 'Todo o período'}</span><button className="btn ghost sm" onClick={() => set(range)}>Ver {monthName(month)}</button></div>}
      <div className="row wrap">{v.q && <span className="tag info">"{v.q}"<button aria-label="Limpar pesquisa" onClick={() => set({ q: '' })}><X size={14} /></button></span>}
        <select aria-label="Ordenar" style={{ width: 'auto', minHeight: 34 }} value={`${sp.get('sort') ?? ''}:${sp.get('dir') ?? ''}`} onChange={(e) => { const [sort, dir] = e.target.value.split(':'); set({ sort, dir }) }}><option value=":">Mais recentes</option><option value="date:asc">Mais antigos</option><option value="amount:desc">Maior valor</option><option value="amount:asc">Menor valor</option><option value="name:asc">Nome</option></select>
        <button className="btn sm" aria-expanded={panel} onClick={() => setPanel(!panel)}><Filter size={16} />Filtros{active ? ` (${active})` : ''}</button></div></div>
    {saved.length > 0 && <div className="row wrap">{saved.map((f: Any) => <span className="tag" key={f.name} style={{ padding: '5px 10px' }}><button onClick={() => setSp(f.query)}>{f.name}</button><button aria-label={`Excluir filtro ${f.name}`} onClick={() => act('PUT', '/settings', { filters: settings.filters.filter((x: Any) => x !== f) })}><X size={14} /></button></span>)}</div>}
    {panel && <div className="card"><div className="auto" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(210px, 100%), 1fr))', gap: 14 }}><FilterFields v={v} set={set} type={type} /></div><div className="row wrap" style={{ marginTop: 14 }}><button className="btn sm" onClick={() => setSp({})}>Limpar filtros</button><button className="btn sm" onClick={() => setNaming('')}><BookmarkPlus size={16} />Salvar este filtro</button></div></div>}
    {!d ? <Loading q={q} /> : <>
      <div className="card row wrap" style={{ gap: '14px 40px' }}>
        {type !== 'expense' && <><Stat label="Recebido" value={money(d.totals.income)} tone="in" /><Stat label="A receber" value={money(d.totals.income_expected)} tone="info" /></>}
        {type !== 'income' && <><Stat label="Gasto realizado" value={money(d.totals.expense)} tone="out" /><Stat label="Ainda pendente" value={money(d.totals.expense_pending)} tone="warn" /></>}
        <Stat label="Lançamentos" value={d.total} /></div>
      <section className="card flush">{d.items.map((t: Any) => { const h = !byName && t.date !== last; last = t.date; return <div key={t.id}>{h && <div className="day">{t.date === today ? 'Hoje' : formatDate(t.date)}</div>}<TxItem t={t} showDate={byName} /></div> })}
        {!d.items.length && <Empty title="Nenhum lançamento encontrado" text={active ? 'Tente remover algum filtro ou ampliar o período.' : 'Adicione o primeiro lançamento deste período.'} />}</section>
      {d.total > d.size && <div className="row" style={{ justifyContent: 'center' }}><button className="btn sm" disabled={page < 2} onClick={() => setPage(page - 1)}>Anterior</button><span className="muted">Página {page} de {Math.ceil(d.total / d.size)} ({plural(d.total, 'lançamento')})</span><button className="btn sm" disabled={page * d.size >= d.total} onClick={() => setPage(page + 1)}>Próxima</button></div>}
    </>}
    {abrir && <TxForm id={abrir} onClose={() => { const n = new URLSearchParams(sp); n.delete('abrir'); setSp(n, { replace: true }) }} />}
    {naming !== null && <Modal title="Salvar filtro" onClose={() => setNaming(null)} onSubmit={async () => { if (naming.trim() && await act('PUT', '/settings', { filters: [...settings.filters, { name: naming, path, query: key }] }, 'Filtro salvo')) setNaming(null) }} footer={<button className="btn primary">Salvar filtro</button>}><Field label="Nome do filtro"><input autoFocus value={naming} maxLength={60} onChange={(e) => setNaming(e.target.value)} placeholder="Ex.: Mercado no cartão" /></Field></Modal>}
  </>
}
