import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { ChevronLeft, ChevronRight, CreditCard, Minus, Pencil, Plus, Trash2 } from 'lucide-react'
import { formatDate } from '../../../shared/dates'
import { useCompose } from '../App'
import { type Any, pct, useAct, useGet, useList, useMe, useMoney } from '../lib/api'
import { PALETTE } from '../lib/util'
import { Ranking } from '../components/charts'
import { TxItem } from '../components/tx'
import { Bar, Check, Confirm, Empty, Field, Loading, Modal, MoneyInput, Seg, Stat } from '../components/ui'

const ST: Record<string, [string, string]> = { aberta: ['Fatura aberta', 'info'], fechada: ['Fechada, a pagar', 'warn'], vencida: ['Vencida', 'out'], paga: ['Paga', 'in'], futura: ['Fatura futura', ''] }

function CardForm({ old, onClose }: { old?: Any; onClose: () => void }) {
  const { act, busy } = useAct(), [f, setF] = useState<Any>(old ? { ...old, archived: !!old.archived } : { name: '', bank: '', brand: 'Visa', limit_cents: 0, closing_day: 20, due_day: 28, color: PALETTE[6], archived: false }), set = (o: Any) => setF({ ...f, ...o }), num = (k: string) => (e: any) => set({ [k]: Number(e.target.value) })
  return <Modal title={old ? 'Editar cartão' : 'Novo cartão'} onClose={onClose} onSubmit={async () => { if (await act(old ? 'PUT' : 'POST', `/cards${old ? `/${old.id}` : ''}`, f, 'Cartão salvo')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.name.trim() || !f.limit_cents}>Salvar cartão</button></>}>
    <div className="form"><Field label="Nome do cartão"><input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Nubank" /></Field><Field label="Banco"><input value={f.bank} onChange={(e) => set({ bank: e.target.value })} /></Field>
      <Field label="Bandeira"><select value={f.brand} onChange={(e) => set({ brand: e.target.value })}>{['Visa', 'Mastercard', 'Elo', 'American Express', 'Hipercard', 'Outra'].map((b) => <option key={b}>{b}</option>)}</select></Field><Field label="Limite total"><MoneyInput value={f.limit_cents} onChange={(v) => set({ limit_cents: v })} /></Field>
      <Field label="Dia de fechamento" hint={`Melhor dia de compra: dia ${f.closing_day || '–'}. A partir dele, a compra entra na próxima fatura.`}><input type="number" min={1} max={31} value={f.closing_day || ''} onChange={num('closing_day')} /></Field><Field label="Dia de vencimento"><input type="number" min={1} max={31} value={f.due_day || ''} onChange={num('due_day')} /></Field>
      <Field label="Cor"><input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} /></Field>{old && <div className="full"><Check checked={f.archived} onChange={(v) => set({ archived: v })} hint="Some das opções de lançamento, mas mantém as faturas.">Cartão arquivado</Check></div>}</div>
  </Modal>
}
function PayInvoice({ v, onClose }: { v: Any; onClose: () => void }) {
  const { today } = useMe(), money = useMoney(), accounts = useList('/accounts').filter((a) => !a.archived && a.type !== 'investimento'), { act, busy } = useAct(), [f, setF] = useState<Any>({ amount_cents: v.remaining, date: today, account_id: '' })
  return <Modal title={`Pagar fatura de ${v.label}`} onClose={onClose} onSubmit={async () => { if (await act('POST', `/invoices/${v.id}/pay`, { ...f, account_id: f.account_id || accounts[0]?.id || '' }, 'Pagamento da fatura registrado')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.amount_cents || !accounts.length}>Registrar pagamento</button></>}>
    <div className="form"><div className="full amount"><Field label="Valor pago" hint={`Em aberto: ${money(v.remaining)}. Pagamentos parciais são aceitos.`}><MoneyInput value={f.amount_cents} onChange={(x) => setF({ ...f, amount_cents: x })} /></Field></div>
      <Field label="Conta"><select value={f.account_id || accounts[0]?.id} onChange={(e) => setF({ ...f, account_id: e.target.value })}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({money(a.balance)})</option>)}</select></Field><Field label="Data"><input type="date" max={today} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
      <p className="full note">O pagamento só tira o dinheiro da conta. As compras já foram contadas como gasto quando você as registrou.</p></div>
  </Modal>
}
function Invoice({ id }: { id: string }) {
  const q = useGet(`/invoices/${id}`), money = useMoney(), { act } = useAct(), [pay, setPay] = useState(false), [del, setDel] = useState<Any | null>(null), [tab, setTab] = useState<'c' | 'g'>('c')
  const v = q.data; if (!v) return <Loading q={q} />
  return <>
    <div className="card stack"><div className="row wrap between"><div className="stat"><span className="muted small">Total da fatura</span><b className="num" style={{ fontSize: '1.9rem' }}>{money(v.total)}</b><span className="muted small">{v.status === 'aberta' || v.status === 'futura' ? 'Fecha' : 'Fechou'} em {formatDate(v.closing_date)}, vence em {formatDate(v.due_date)}</span></div><div className="stack tight" style={{ justifyItems: 'end' }}><span className={`tag ${ST[v.status][1]}`}>{ST[v.status][0]}</span>{v.remaining > 0 && <button className="btn primary" onClick={() => setPay(true)}>Pagar fatura</button>}</div></div>
      {v.paid > 0 && <><Bar label="Parte paga da fatura" value={v.total ? v.paid / v.total : 1} color="var(--in-fill)" /><div className="row wrap between small"><span>Pago {money(v.paid)}</span><span>{v.credit ? `Crédito de ${money(v.credit)}` : `Em aberto ${money(v.remaining)}`}</span></div>{v.payments.map((p: Any) => <div key={p.id} className="row small muted"><span className="grow">{formatDate(p.date)}, {p.account_name}</span><span className="num">{money(p.amount_cents)}</span><button className="ico sm" aria-label="Excluir pagamento" onClick={() => setDel(p)}><Trash2 size={15} /></button></div>)}</>}</div>
    <Seg value={tab} onChange={setTab} options={[['c', `Compras (${v.items.length})`], ['g', 'Por categoria']]} />
    {tab === 'c' ? <div className="card flush">{v.items.map((t: Any) => <TxItem key={t.id} t={t} showDate />)}{!v.items.length && <Empty title="Nenhuma compra nesta fatura" />}</div> : <div className="card">{v.categories.length ? <Ranking data={v.categories} /> : <Empty title="Nenhuma compra nesta fatura" />}</div>}
    {pay && <PayInvoice v={v} onClose={() => setPay(false)} />}
    {del && <Confirm title="Excluir pagamento?" text={`${money(del.amount_cents)} voltam para ${del.account_name} e a fatura fica em aberto.`} action="Excluir pagamento" onClose={() => setDel(null)} onYes={async () => { if (await act('DELETE', `/invoice-payments/${del.id}`, undefined, 'Pagamento excluído')) setDel(null) }} />}
  </>
}

export function Cards() {
  const q = useGet<Any[]>('/cards'), money = useMoney(), compose = useCompose(), { act } = useAct(), [sp, setSp] = useSearchParams(), [m, setM] = useState<{ k: 'form' | 'delete'; c?: Any } | null>(sp.has('novo') ? { k: 'form' } : null)
  if (!q.data) return <Loading q={q} />
  const cards = [...q.data].sort((a, b) => a.archived - b.archived), c = cards.find((x) => x.id === sp.get('card')) ?? cards[0], close = () => { setM(null); if (sp.has('novo')) setSp({}, { replace: true }) }
  // Ao abrir, mostra primeiro o que exige ação: fatura vencida ou fechada; senão, a atual.
  const list: Any[] = c?.invoices ?? [], def = c && (c.due[0] ?? c.current ?? list.find((v) => v.status === 'futura') ?? list.at(-1)), inv = list.find((v) => v.id === sp.get('fatura')) ?? def, at = list.findIndex((v) => v.id === inv?.id), go = (v?: Any) => v && setSp({ card: c.id, fatura: v.id }, { replace: true })
  return <>
    <div className="head"><h1>Cartões</h1><button className="btn primary" onClick={() => setM({ k: 'form' })}><Plus size={18} />Novo cartão</button></div>
    {!c ? <div className="card"><Empty icon={CreditCard} title="Nenhum cartão cadastrado" text="Informe limite, fechamento e vencimento. O Prumo coloca cada compra na fatura certa."><button className="btn primary" onClick={() => setM({ k: 'form' })}>Cadastrar cartão</button></Empty></div> : <>
      <div className="hscroll">{cards.map((x) => <button key={x.id} className="plastic" aria-pressed={x.id === c.id} style={{ '--c': x.color, opacity: x.archived ? .55 : 1 } as any} onClick={() => setSp({ card: x.id }, { replace: true })}><span className="row between"><strong>{x.name}</strong><span className="small">{x.brand}</span></span><span><span className="small" style={{ opacity: .85 }}>{x.archived ? 'Arquivado' : 'Limite disponível'}</span><b className="num" style={{ display: 'block', fontSize: '1.35rem' }}>{money(x.available)}</b></span></button>)}</div>
      <div className="g-main"><div className="stack">
        <div className="row between"><button className="ico" aria-label="Fatura anterior" disabled={at < 1} onClick={() => go(list[at - 1])}><ChevronLeft size={20} /></button><select aria-label="Escolher fatura" style={{ flex: '0 1 auto', width: 'auto', fontWeight: 560 }} value={inv?.id ?? ''} onChange={(e) => go(list.find((v) => v.id === e.target.value))}>{list.map((v) => <option key={v.id} value={v.id}>Fatura de {v.label} · {ST[v.status][0]}</option>)}{!list.length && <option>Sem faturas</option>}</select><button className="ico" aria-label="Próxima fatura" disabled={at < 0 || at >= list.length - 1} onClick={() => go(list[at + 1])}><ChevronRight size={20} /></button></div>
        {inv ? <Invoice key={inv.id} id={inv.id} /> : <div className="card"><Empty title="Nenhuma compra neste cartão" text="Registre a primeira compra para ver a fatura." /></div>}</div>
        <div className="stack">
          {!c.archived && <button className="btn add-out" onClick={() => compose({ type: 'expense', payment_method: 'credito', card_id: c.id })}><Minus size={18} />Registrar compra</button>}
          <section className="card stack"><div className="row between"><h2>Limite</h2><span className="row" style={{ gap: 0 }}><button className="ico sm" aria-label="Editar cartão" onClick={() => setM({ k: 'form', c })}><Pencil size={17} /></button><button className="ico sm" aria-label="Excluir cartão" onClick={() => setM({ k: 'delete', c })}><Trash2 size={17} /></button></span></div><Bar label="Limite utilizado" value={c.used / c.limit_cents} color={c.used / c.limit_cents > .8 ? 'var(--out-fill)' : 'var(--info-fill)'} /><dl className="facts"><div><dt>Utilizado</dt><dd className="num">{money(c.used)} <span className="faint small">({pct(c.used / c.limit_cents)})</span></dd></div><div><dt>Disponível</dt><dd className="num">{money(c.available)}</dd></div><div><dt>Limite total</dt><dd className="num">{money(c.limit_cents)}</dd></div></dl><p className="faint small">As parcelas futuras também ocupam o limite.</p></section>
          <section className="card"><dl className="facts"><div><dt>Fechamento</dt><dd>dia {c.closing_day}</dd></div><div><dt>Vencimento</dt><dd>dia {c.due_day}</dd></div><div><dt>Melhor dia de compra</dt><dd>dia {c.best_day}</dd></div>{c.bank && <div><dt>Banco</dt><dd>{c.bank}</dd></div>}</dl></section>
          <section className="card"><Stat label="Peso nos gastos deste mês" value={pct(c.month_share)} sub={`${money(c.month_spent)} em compras neste cartão`} /></section>
          {list.some((v) => v.status === 'futura') && <section className="card flush"><div className="card-head"><h2>Próximas faturas</h2></div>{list.filter((v) => v.status === 'futura').slice(0, 6).map((v) => <button key={v.id} className="item" onClick={() => go(v)}><span className="grow">{v.label}</span><span className="num">{money(v.total)}</span></button>)}</section>}
        </div></div></>}
    {m?.k === 'form' && <CardForm old={m.c} onClose={close} />}
    {m?.k === 'delete' && <Confirm title={`Excluir "${m.c!.name}"?`} text="Só é possível excluir cartões sem compras. Se houver histórico, edite e marque como arquivado." action="Excluir" onClose={close} onYes={async () => { if (await act('DELETE', `/cards/${m.c!.id}`, undefined, 'Cartão excluído')) { close(); setSp({}) } }} />}
  </>
}
