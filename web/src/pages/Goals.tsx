import { useState } from 'react'
import { Pencil, Plus, Target, Trash2 } from 'lucide-react'
import { formatDate, monthName } from '../../../shared/dates'
import { type Any, pct, useAct, useGet, useList, useMe, useMoney } from '../lib/api'
import { plural } from '../lib/util'
import { Bar, Chip, Confirm, Empty, Field, Loading, Modal, MoneyInput, Seg, Stat } from '../components/ui'

const PRESETS: [string, string][] = [['shield', 'Reserva de emergência'], ['phone', 'Comprar um celular'], ['car', 'Comprar um carro'], ['plane', 'Fazer uma viagem'], ['home', 'Comprar uma casa'], ['landmark', 'Quitar dívidas'], ['education', 'Fazer uma faculdade'], ['target', 'Outro objetivo']]
const ST: Record<string, [string, string]> = { concluida: ['Concluída', 'in'], vencida: ['Prazo vencido', 'out'], atrasada: ['Aporte abaixo do necessário', 'warn'], 'no ritmo': ['No ritmo', 'info'] }

function GoalForm({ old, onClose }: { old?: Any; onClose: () => void }) {
  const accounts = useList('/accounts').filter((a) => !a.archived), { act, busy } = useAct(), [f, setF] = useState<Any>(old ? { ...old, deadline: old.deadline ?? '', account_id: old.account_id ?? '' } : { name: '', icon: 'target', target_cents: 0, initial_cents: 0, deadline: '', monthly_cents: 0, account_id: '' }), set = (o: Any) => setF({ ...f, ...o })
  return <Modal title={old ? 'Editar meta' : 'Nova meta'} onClose={onClose} onSubmit={async () => { if (await act(old ? 'PUT' : 'POST', `/goals${old ? `/${old.id}` : ''}`, { ...f, deadline: f.deadline || null }, 'Meta salva')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.name.trim() || !f.target_cents}>Salvar meta</button></>}>
    <div className="form">{!old && <div className="full row wrap">{PRESETS.map(([i, l]) => <button type="button" key={l} className={`tag ${f.icon === i ? 'info' : ''}`} style={{ padding: '6px 11px' }} onClick={() => set({ icon: i, name: i === 'target' ? '' : l })}>{l}</button>)}</div>}
      <Field label="Nome" full><input value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field><Field label="Valor desejado"><MoneyInput value={f.target_cents} onChange={(v) => set({ target_cents: v })} /></Field><Field label="Já tenho guardado"><MoneyInput value={f.initial_cents} onChange={(v) => set({ initial_cents: v })} /></Field>
      <Field label="Prazo"><input type="date" value={f.deadline} onChange={(e) => set({ deadline: e.target.value })} /></Field><Field label="Contribuição mensal planejada"><MoneyInput value={f.monthly_cents} onChange={(v) => set({ monthly_cents: v })} /></Field>
      <Field label="Onde o dinheiro fica guardado (opcional)" full hint="Com uma conta vinculada, cada aporte pode virar uma transferência real."><select value={f.account_id} onChange={(e) => set({ account_id: e.target.value })}><option value="">Não vincular</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field></div>
  </Modal>
}
function Contribute({ g, onClose }: { g: Any; onClose: () => void }) {
  const { today } = useMe(), money = useMoney(), all = useList('/accounts'), accounts = all.filter((a) => !a.archived && a.id !== g.account_id), { act, busy } = useAct(), [f, setF] = useState<Any>({ amount_cents: g.left ? Math.min(g.left, g.monthly_cents || g.needed) : 0, date: today, note: '', account_id: '', mode: 'in' }), set = (o: Any) => setF({ ...f, ...o }), out = f.mode === 'out'
  return <Modal title={g.name} onClose={onClose} onSubmit={async () => { const { mode, ...x } = f; if (await act('POST', `/goals/${g.id}/contribute`, { ...x, withdraw: out }, out ? 'Resgate registrado' : 'Aporte registrado')) onClose() }} footer={<button className="btn primary" disabled={busy || !f.amount_cents}>{out ? 'Registrar resgate' : 'Registrar aporte'}</button>}>
    <div className="form"><div className="full"><Seg fill value={f.mode} onChange={(v) => set({ mode: v })} options={[['in', 'Guardar'], ['out', 'Resgatar']]} /></div><div className="full amount"><Field label="Valor"><MoneyInput autoFocus value={f.amount_cents} onChange={(v) => set({ amount_cents: v })} /></Field></div><Field label="Data"><input type="date" max={today} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
      {g.account_id ? <Field label={out ? 'Devolver para' : 'Tirar de'} hint={f.account_id ? `Será criada uma transferência ${out ? 'da' : 'para a'} conta ${all.find((a) => a.id === g.account_id)?.name}.` : undefined}><select value={f.account_id} onChange={(e) => set({ account_id: e.target.value })}><option value="">Só anotar, sem mover dinheiro</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field> : <Field label="Observação"><input value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>}</div>
    {g.contributions.length > 0 && <div style={{ marginTop: 20 }}><h3 style={{ marginBottom: 6 }}>Movimentos</h3>{g.contributions.map((c: Any) => <div key={c.id} className="row" style={{ padding: '6px 0' }}><span className="grow">{formatDate(c.date)}{c.note && ` · ${c.note}`}{c.transfer_id && <span className="faint small"> (transferência)</span>}</span><span className={`num ${c.amount_cents < 0 ? 'out' : 'in'}`}>{money(c.amount_cents, true)}</span><button type="button" className="ico sm" aria-label="Excluir movimento" onClick={async () => { if (await act('DELETE', `/contributions/${c.id}`, undefined, 'Movimento excluído')) onClose() }}><Trash2 size={15} /></button></div>)}</div>}
  </Modal>
}
export function Goals() {
  const q = useGet<Any[]>('/goals'), money = useMoney(), { act } = useAct(), [m, setM] = useState<{ k: string; g?: Any } | null>(null), close = () => setM(null)
  if (!q.data) return <Loading q={q} />
  const list = q.data, sum = (k: string) => list.reduce((s, g) => s + g[k], 0)
  return <>
    <div className="head"><h1>Metas</h1><button className="btn primary" onClick={() => setM({ k: 'form' })}><Plus size={18} />Nova meta</button></div>
    {list.length ? <><div className="card row wrap" style={{ gap: '14px 44px' }}><Stat label="Guardado" value={money(sum('saved'))} tone="in" /><Stat label="Falta guardar" value={money(sum('left'))} /><Stat label="Planejado por mês" value={money(sum('monthly_cents'))} /></div>
      <div className="auto" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(360px, 100%), 1fr))' }}>{list.map((g) => <section className="card stack" key={g.id}>
        <div className="row"><Chip icon={g.icon} color="#338ced" /><div className="grow"><h2>{g.name}</h2><span className="faint small">{g.deadline ? `Até ${formatDate(g.deadline)}` : 'Sem prazo'}</span></div><button className="ico sm" aria-label={`Editar ${g.name}`} onClick={() => setM({ k: 'form', g })}><Pencil size={17} /></button><button className="ico sm" aria-label={`Excluir ${g.name}`} onClick={() => setM({ k: 'delete', g })}><Trash2 size={17} /></button></div>
        <div className="row between" style={{ alignItems: 'baseline' }}><span><b className="num strong" style={{ fontSize: '1.35rem' }}>{money(g.saved)}</b> <span className="muted">de {money(g.target_cents)}</span></span><b className="num strong">{pct(g.progress)}</b></div><Bar label={`Progresso de ${g.name}`} value={g.progress} color="var(--in-fill)" />
        <p className="muted small">{g.status === 'concluida' ? 'Objetivo alcançado.' : g.needed ? <>Guarde <b className="strong" style={{ color: 'var(--text)' }}>{money(g.needed)} por mês</b> durante {plural(g.months, 'mês', 'meses')} para chegar no prazo.{g.monthly_cents > 0 && ` Você planejou ${money(g.monthly_cents)}.`}</> : g.eta ? `No ritmo planejado, termina em ${monthName(g.eta.slice(0, 7))}.` : 'Defina um prazo para calcular o valor mensal.'}</p>
        <div className="row wrap between"><span className={`tag ${ST[g.status][1]}`}>{ST[g.status][0]}</span><button className="btn sm" onClick={() => setM({ k: 'add', g })}>Guardar ou resgatar</button></div>
      </section>)}</div></> : <div className="card"><Empty icon={Target} title="Nenhuma meta ainda" text="Escolha um objetivo e um prazo. O Prumo calcula quanto guardar por mês."><button className="btn primary" onClick={() => setM({ k: 'form' })}>Criar primeira meta</button></Empty></div>}
    {m?.k === 'form' && <GoalForm old={m.g} onClose={close} />}{m?.k === 'add' && <Contribute g={m.g!} onClose={close} />}
    {m?.k === 'delete' && <Confirm title={`Excluir "${m.g!.name}"?`} text="O dinheiro e as transferências já feitas continuam nas suas contas." action="Excluir meta" onClose={close} onYes={async () => { if (await act('DELETE', `/goals/${m.g!.id}`, undefined, 'Meta excluída')) close() }} />}
  </>
}
