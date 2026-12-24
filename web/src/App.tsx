import { Component, createContext, lazy, type ReactNode, Suspense, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import * as I from 'lucide-react'
import { formatDate } from '../../shared/dates'
import { type Any, api, ApiError, asset, client, MeCtx, session, setUser, useAct, useGet, useMe, useMoney } from './lib/api'
import { TxForm, type TxDraft } from './components/TxForm'
import { Chip, Empty, Loading } from './components/ui'
import { Auth } from './pages/Auth'
import { Dashboard } from './pages/Dashboard'
import { Transactions } from './pages/Transactions'
import { Accounts } from './pages/Accounts'
import { Cards } from './pages/Cards'
import { Debts } from './pages/Debts'
import { Budget } from './pages/Budget'
import { Goals } from './pages/Goals'
import { Calendar } from './pages/Calendar'
import { Assistant } from './pages/Assistant'
import { HistoryPage } from './pages/History'
const Reports = lazy(() => import('./pages/Reports').then((m) => ({ default: m.Reports })))
const Settings = lazy(() => import('./pages/Settings').then((m) => ({ default: m.Settings })))

const NAV: ([string, string, I.LucideIcon] | null)[] = [
  ['/', 'Visão geral', I.LayoutDashboard], ['/receitas', 'Receitas', I.ArrowDownLeft], ['/despesas', 'Despesas', I.ArrowUpRight], ['/calendario', 'Calendário', I.CalendarDays], null,
  ['/contas', 'Contas', I.Wallet], ['/cartoes', 'Cartões', I.CreditCard], ['/dividas', 'Dívidas', I.Landmark], null,
  ['/planejamento', 'Planejamento', I.SlidersHorizontal], ['/metas', 'Metas', I.Target], ['/relatorios', 'Relatórios', I.ChartColumn], ['/assistente', 'Assistente', I.Lightbulb], null,
  ['/historico', 'Histórico', I.History], ['/configuracoes', 'Configurações', I.Settings],
]
const ComposeCtx = createContext<(d: TxDraft) => void>(() => {})
/** Abre o formulário de lançamento de qualquer tela. */
export const useCompose = () => useContext(ComposeCtx)

class Boundary extends Component<{ children: ReactNode }, { err: boolean }> {
  state = { err: false }
  static getDerivedStateFromError() { return { err: true } }
  render() { return this.state.err ? <div className="page"><div className="card"><Empty icon={I.TriangleAlert} title="Esta tela encontrou um erro" text="Seus dados estão salvos. Recarregue para continuar."><button className="btn primary" onClick={() => location.reload()}>Recarregar</button></Empty></div></div> : this.props.children }
}

export function App() {
  const me = useQuery<Any | null>({ queryKey: ['/auth/me'], queryFn: async () => session.token ? api('GET', '/auth/me').catch((e) => { if ((e as ApiError).status === 401) return null; throw e }) : null, refetchInterval: 10 * 60e3 })
  const theme = me.data?.settings.theme ?? localStorage.getItem('theme') ?? 'escuro'
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('theme', theme); document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'claro' ? '#f3f4f5' : '#0f1114') }, [theme])
  if (me.data === undefined) return <div className="page">{me.error ? <Loading q={me} /> : null}</div>
  if (!me.data) return <Auth />
  return <MeCtx.Provider value={me.data}><Shell /></MeCtx.Provider>
}

function Shell() {
  const [draft, setDraft] = useState<TxDraft | null>(null), [side, setSide] = useState(false), [add, setAdd] = useState(false), loc = useLocation()
  useEffect(() => { setSide(false); setAdd(false); window.scrollTo(0, 0) }, [loc.pathname])
  useEffect(() => { document.title = `${NAV.find((n) => n?.[0] === loc.pathname)?.[1] ?? 'Controle financeiro'} · Prumo` }, [loc.pathname])
  return <ComposeCtx.Provider value={setDraft}>
    <div className="shell">
      {side && <div className="scrim" onClick={() => setSide(false)} />}
      <nav className={`side ${side ? 'open' : ''}`} aria-label="Principal">
        <Link to="/" className="brand"><img src={asset('icon.svg')} alt="" />Prumo</Link>
        {NAV.map((n, i) => { if (!n) return <div key={i} className="nav-gap" />; const [to, l, C] = n; return <NavLink key={to} to={to} end={to === '/'} className="nav"><C size={19} aria-hidden />{l}</NavLink> })}
      </nav>
      <div className="main">
        <Top />
        <Boundary key={loc.pathname}><main className="page"><Suspense fallback={<div className="skeleton" />}><Routes>
          <Route path="/" element={<Dashboard />} /><Route path="/receitas" element={<Transactions key="i" type="income" />} /><Route path="/despesas" element={<Transactions key="e" type="expense" />} /><Route path="/lancamentos" element={<Transactions key="a" />} />
          <Route path="/calendario" element={<Calendar />} /><Route path="/contas" element={<Accounts />} /><Route path="/cartoes" element={<Cards />} /><Route path="/dividas" element={<Debts />} /><Route path="/planejamento" element={<Budget />} /><Route path="/metas" element={<Goals />} />
          <Route path="/relatorios" element={<Reports />} /><Route path="/assistente" element={<Assistant />} /><Route path="/historico" element={<HistoryPage />} /><Route path="/configuracoes" element={<Settings />} />
          <Route path="*" element={<div className="card"><Empty title="Página não encontrada"><Link className="btn" to="/">Ir para a visão geral</Link></Empty></div>} />
        </Routes></Suspense></main></Boundary>
      </div>
      <nav className="tabbar" aria-label="Atalhos">
        <NavLink to="/" end><I.LayoutDashboard size={21} />Início</NavLink><NavLink to="/lancamentos"><I.List size={21} />Lançamentos</NavLink>
        <div style={{ position: 'relative' }}><button className="plus" aria-label="Adicionar lançamento" aria-expanded={add} onClick={() => setAdd(!add)}><I.Plus size={26} /></button>
          {add && <div className="pop menu" style={{ top: 'auto', bottom: 70, right: '50%', transform: 'translateX(50%)' }}><button className="in" style={{ display: 'flex' }} onClick={() => { setAdd(false); setDraft({ type: 'income' }) }}><I.Plus size={18} />Adicionar receita</button><button className="out" style={{ display: 'flex' }} onClick={() => { setAdd(false); setDraft({ type: 'expense' }) }}><I.Minus size={18} />Adicionar despesa</button></div>}</div>
        <NavLink to="/cartoes"><I.CreditCard size={21} />Cartões</NavLink><button onClick={() => setSide(true)}><I.Menu size={21} />Mais</button>
      </nav>
    </div>
    {draft && <TxForm draft={draft} onClose={() => setDraft(null)} />}
  </ComposeCtx.Provider>
}

function useOutside(close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close() }; document.addEventListener('mousedown', f); return () => document.removeEventListener('mousedown', f) })
  return ref
}

function Top() {
  const me = useMe(), money = useMoney(), nav = useNavigate(), { act } = useAct(), s = me.settings
  const [q, setQ] = useState(''), [term, setTerm] = useState(''), [open, setOpen] = useState<'' | 'search' | 'bell' | 'user'>('')
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 220); return () => clearTimeout(t) }, [q])
  const found = useGet(term.length > 1 ? `/transactions?size=8&q=${encodeURIComponent(term)}` : null), notes = useGet<Any[]>('/notifications'), items = notes.data ?? [], ref = useOutside(() => setOpen(''))
  useEffect(() => { // avisos do navegador: só com permissão e uma vez por aviso
    if (!s.alertBrowser || !notes.data || !('Notification' in window) || Notification.permission !== 'granted') return
    const seen: string[] = JSON.parse(localStorage.getItem('avisados') ?? '[]')
    for (const n of notes.data.filter((n) => !seen.includes(n.key)).slice(0, 5)) { try { new Notification(n.title, { body: n.text, icon: asset('icon-192.png'), tag: n.key }) } catch { /* alguns celulares não permitem */ } seen.push(n.key) }
    localStorage.setItem('avisados', JSON.stringify(seen.slice(-300)))
  }, [notes.data, s.alertBrowser])
  const save = async (patch: Any) => { client.setQueryData(['/auth/me'], { ...me, settings: { ...s, ...patch } }); await act('PUT', '/settings', patch) }
  return <header className="top" ref={ref}>
    <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { nav(`/lancamentos?q=${encodeURIComponent(q.trim())}`); setOpen('') } }}>
      <I.Search size={18} /><input type="search" aria-label="Pesquisar lançamentos" placeholder="Pesquisar lançamentos" value={q} onChange={(e) => { setQ(e.target.value); setOpen('search') }} onFocus={() => setOpen('search')} />
      {open === 'search' && term.length > 1 && found.data && <div className="pop" style={{ left: 0, right: 'auto', width: '100%' }}>{found.data.items.map((t: Any) => <button type="button" className="item" key={t.id} onClick={() => { setOpen(''); nav(`/lancamentos?q=${encodeURIComponent(term)}&abrir=${t.id}`) }}><Chip sm icon={t.icon} color={t.color} /><span className="grow"><span className="t" style={{ display: 'block' }}>{t.name}</span><span className="s">{formatDate(t.date)}</span></span><span className={`num ${t.type === 'income' ? 'in' : 'out'}`}>{money(t.amount_cents)}</span></button>)}
        {found.data.total ? found.data.total > 8 && <button className="item link">Ver os {found.data.total} resultados</button> : <p className="muted" style={{ padding: 16 }}>Nenhum lançamento com "{term}".</p>}</div>}
    </form>
    <span className="grow" />
    <button className="ico" aria-label={s.hideValues ? 'Mostrar valores' : 'Ocultar valores'} title={s.hideValues ? 'Mostrar valores' : 'Ocultar valores'} onClick={() => save({ hideValues: !s.hideValues })}>{s.hideValues ? <I.EyeOff size={20} /> : <I.Eye size={20} />}</button>
    <button className="ico hide-m" aria-label={s.theme === 'claro' ? 'Usar tema escuro' : 'Usar tema claro'} title="Alternar tema" onClick={() => save({ theme: s.theme === 'claro' ? 'escuro' : 'claro' })}>{s.theme === 'claro' ? <I.Moon size={20} /> : <I.Sun size={20} />}</button>
    <div style={{ position: 'relative' }}><button className="ico" aria-label={`Notificações (${items.length})`} aria-expanded={open === 'bell'} onClick={() => setOpen(open === 'bell' ? '' : 'bell')}><I.Bell size={20} />{items.length > 0 && <span className="dot">{items.length > 9 ? '9+' : items.length}</span>}</button>
      {open === 'bell' && <div className="pop"><div className="row between" style={{ padding: '12px 8px 8px 16px' }}><h2>Notificações</h2>{items.length > 0 && <button className="btn ghost sm" onClick={() => act('POST', '/notifications/dismiss', { keys: items.map((n) => n.key) })}>Dispensar todas</button>}</div>
        {items.map((n) => <Link className="item" key={n.key} to={n.link} onClick={() => setOpen('')}>{n.tone === 'critico' ? <I.CircleAlert size={19} className="out" /> : <I.Clock size={19} className="warn" />}<span className="grow"><span className="t" style={{ display: 'block' }}>{n.title}</span><span className="s">{n.text}</span></span><button className="ico sm" aria-label="Dispensar" onClick={(e) => { e.preventDefault(); act('POST', '/notifications/dismiss', { keys: [n.key] }) }}><I.X size={16} /></button></Link>)}
        {!items.length && <p className="muted" style={{ padding: '6px 16px 20px' }}>Nada vencendo nos próximos dias.</p>}</div>}</div>
    <div style={{ position: 'relative' }}><button className="ico" aria-label="Sua conta" aria-expanded={open === 'user'} onClick={() => setOpen(open === 'user' ? '' : 'user')}><I.CircleUser size={22} /></button>
      {open === 'user' && <div className="pop menu"><div style={{ padding: '8px 11px 10px' }}><strong>{me.name}</strong><div className="faint small" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{me.email}</div></div><button onClick={() => { setOpen(''); nav('/configuracoes') }}><I.Settings size={17} />Configurações</button><button onClick={() => save({ theme: s.theme === 'claro' ? 'escuro' : 'claro' })}>{s.theme === 'claro' ? <I.Moon size={17} /> : <I.Sun size={17} />}Tema {s.theme === 'claro' ? 'escuro' : 'claro'}</button><button onClick={async () => { await api('POST', '/auth/logout').catch(() => {}); setUser(null) }}><I.LogOut size={17} />Sair</button></div>}</div>
  </header>
}
