import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { ArrowLeftRight, Pencil, Plus, Scale, Trash2, Wallet } from 'lucide-react'
import { formatDate } from '../../../shared/dates'
import { ACCOUNT_TYPES } from '../../../shared/defaults'
import { type Any, useAct, useGet, useList, useMe, useMoney } from '../lib/api'
import { PALETTE } from '../lib/util'
import { Check, Chip, Confirm, Empty, Field, Loading, Modal, MoneyInput, Seg, Stat } from '../components/ui'

const ICON: Record<string, string> = { corrente: 'landmark', poupanca: 'piggy', digital: 'phone', dinheiro: 'briefcase', beneficio: 'food', investimento: 'trending' }

export function TransferForm({ old, onClose }: { old?: Any; onClose: () => void }) {
  const { today } = useMe(), money = useMoney(), accounts = useList('/accounts').filter((a) => !a.archived || a.id === old?.from_account_id || a.id === old?.to_account_id), { act, busy } = useAct()
  const [f, setF] = useState<Any>(old ?? { from_account_id: '', to_account_id: '', amount_cents: 0, date: today, description: '' }), set = (o: Any) => setF({ ...f, ...o })
  const from = f.from_account_id || accounts[0]?.id || '', to = f.to_account_id || accounts.find((a) => a.id !== from)?.id || ''
  return <Modal title={old ? 'Editar transferência' : 'Transferir entre contas'} onClose={onClose} onSubmit={async () => { if (await act(old ? 'PUT' : 'POST', `/transfers${old ? `/${old.id}` : ''}`, { ...f, from_account_id: from, to_account_id: to }, 'Transferência registrada')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.amount_cents}>{old ? 'Salvar' : 'Transferir'}</button></>}>
    <div className="form"><div className="full amount"><Field label="Valor" hint="Transferências não contam como receita nem despesa."><MoneyInput autoFocus value={f.amount_cents} onChange={(v) => set({ amount_cents: v })} /></Field></div>
      {([['from_account_id', 'De', from], ['to_account_id', 'Para', to]] as const).map(([k, l, v]) => <Field key={k} label={l}><select value={v} onChange={(e) => set({ [k]: e.target.value })}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({money(a.balance)})</option>)}</select></Field>)}
      <Field label="Data"><input type="date" max={today} value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field><Field label="Descrição"><input value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field></div>
  </Modal>
}
function AccountForm({ old, onClose }: { old?: Any; onClose: () => void }) {
  const { act, busy } = useAct(), [f, setF] = useState<Any>(old ? { ...old, in_total: !!old.in_total, archived: !!old.archived } : { name: '', institution: '', type: 'corrente', initial_cents: 0, color: PALETTE[0], in_total: true, archived: false }), set = (o: Any) => setF({ ...f, ...o })
  return <Modal title={old ? 'Editar conta' : 'Nova conta'} onClose={onClose} onSubmit={async () => { if (await act(old ? 'PUT' : 'POST', `/accounts${old ? `/${old.id}` : ''}`, f, 'Conta salva')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy || !f.name.trim()}>Salvar conta</button></>}>
    <div className="form"><Field label="Nome"><input autoFocus value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ex.: Conta do dia a dia" /></Field><Field label="Instituição financeira"><input value={f.institution} onChange={(e) => set({ institution: e.target.value })} placeholder="Ex.: Banco do Brasil" /></Field>
      <Field label="Tipo"><select value={f.type} onChange={(e) => set({ type: e.target.value, in_total: e.target.value !== 'investimento' })}>{Object.entries(ACCOUNT_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Saldo inicial" hint={old ? 'Mudar este valor altera todo o histórico de saldo.' : 'Quanto há na conta agora. Use o sinal de menos se estiver negativa.'}><MoneyInput allowNegative value={f.initial_cents} onChange={(v) => set({ initial_cents: v })} /></Field>
      <Field label="Cor"><input type="color" value={f.color} onChange={(e) => set({ color: e.target.value })} /></Field>
      <div className="full stack"><Check checked={f.in_total} onChange={(v) => set({ in_total: v })} hint="Desmarque para reservas que você não quer contar no dia a dia.">Somar no saldo disponível</Check>{old && <Check checked={f.archived} onChange={(v) => set({ archived: v })} hint="Some das opções de lançamento, mas mantém o histórico.">Conta arquivada</Check>}</div></div>
  </Modal>
}
const KIND: Record<string, string> = { receita: 'Receita', despesa: 'Despesa', transferencia: 'Transferência', investimento: 'Investimento', fatura: 'Pagamento de fatura', ajuste: 'Ajuste' }

function Statement({ a, onClose }: { a: Any; onClose: () => void }) {
  const q = useGet<Any[]>(`/accounts/${a.id}/statement`), money = useMoney(), { act } = useAct(), transfers = useList('/transfers'), [edit, setEdit] = useState<Any | null>(null), [del, setDel] = useState<Any | null>(null)
  const path = (m: Any) => m.kind === 'transferencia' ? `/transfers/${m.id}` : m.kind === 'fatura' ? `/invoice-payments/${m.id}` : m.kind === 'ajuste' ? `/adjustments/${m.id}` : null
  return <Modal wide title={`Movimentações de ${a.name}`} onClose={onClose}>
    {q.data?.length ? <div className="scroll"><table className="tbl"><thead><tr><th>Data</th><th>Movimentação</th><th className="r">Valor</th><th className="r">Saldo</th><th><span className="sr">Ações</span></th></tr></thead><tbody>{q.data.map((m, i) => <tr key={m.id + i}><td className="num">{formatDate(m.date)}</td><td>{m.label}<div className="faint small">{KIND[m.kind]}</div></td><td className={`r num ${m.amount < 0 ? 'out' : 'in'}`}>{money(m.amount, true)}</td><td className="r num">{money(m.balance)}</td><td className="nowrap r">{m.kind === 'transferencia' && <button className="ico sm" aria-label="Editar transferência" onClick={() => setEdit(transfers.find((t) => t.id === m.id) ?? null)}><Pencil size={16} /></button>}{path(m) && <button className="ico sm" aria-label={`Excluir ${m.label}`} onClick={() => setDel(m)}><Trash2 size={16} /></button>}</td></tr>)}</tbody></table></div> : <Empty title="Nenhuma movimentação" text="Lançamentos pagos e transferências aparecem aqui." />}
    {edit && <TransferForm old={edit} onClose={() => setEdit(null)} />}
    {del && <Confirm title="Excluir movimentação?" text={`${del.label}, ${money(Math.abs(del.amount))}. Os saldos serão recalculados.`} action="Excluir" onClose={() => setDel(null)} onYes={async () => { if (await act('DELETE', path(del)!, undefined, 'Movimentação excluída')) setDel(null) }} />}
  </Modal>
}
function Adjust({ a, onClose }: { a: Any; onClose: () => void }) {
  const { act, busy } = useAct(), [v, setV] = useState(a.balance), [d, setD] = useState(''), inv = a.type === 'investimento'
  return <Modal title={inv ? 'Atualizar valor do investimento' : 'Corrigir saldo'} onClose={onClose} onSubmit={async () => { if (await act('POST', `/accounts/${a.id}/adjust`, { balance_cents: v, description: d }, 'Saldo atualizado')) onClose() }} footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={busy}>Salvar saldo</button></>}>
    <div className="stack"><p className="muted">{inv ? 'Informe quanto o investimento vale hoje. A diferença entra no patrimônio, sem contar como receita.' : 'Informe o saldo que aparece no banco. A diferença vira um ajuste no histórico, sem contar como receita ou despesa.'}</p><div className="amount"><Field label="Saldo atual"><MoneyInput autoFocus allowNegative value={v} onChange={setV} /></Field></div><Field label="Descrição (opcional)"><input value={d} onChange={(e) => setD(e.target.value)} /></Field></div>
  </Modal>
}

export function Accounts() {
  const q = useGet<Any[]>('/accounts'), money = useMoney(), { act } = useAct(), [sp, setSp] = useSearchParams(), [view, setView] = useState<'ativas' | 'arquivadas'>('ativas')
  const [m, setM] = useState<{ k: 'form' | 'transfer' | 'statement' | 'adjust' | 'delete'; a?: Any } | null>(sp.has('nova') ? { k: 'form' } : null), close = () => { setM(null); if (sp.has('nova')) setSp({}, { replace: true }) }
  if (!q.data) return <Loading q={q} />
  const list = q.data, shown = list.filter((a) => !!a.archived === (view === 'arquivadas')), sum = (f: (a: Any) => boolean) => list.filter(f).reduce((s, a) => s + a.balance, 0)
  return <>
    <div className="head"><h1>Contas</h1><div className="row wrap">{list.length > 1 && <button className="btn" onClick={() => setM({ k: 'transfer' })}><ArrowLeftRight size={18} />Transferir</button>}<button className="btn primary" onClick={() => setM({ k: 'form' })}><Plus size={18} />Nova conta</button></div></div>
    {list.length > 0 && <div className="card row wrap between" style={{ gap: '14px 40px' }}><div className="row wrap" style={{ gap: '14px 40px' }}><Stat label="Saldo disponível" value={money(sum((a) => a.in_total))} /><Stat label="Investimentos e reservas" value={money(sum((a) => a.type === 'investimento'))} tone="info" /><Stat label="Soma de todas" value={money(sum(() => true))} /></div>{list.some((a) => a.archived) && <Seg value={view} onChange={setView} options={[['ativas', 'Ativas'], ['arquivadas', 'Arquivadas']]} />}</div>}
    {shown.length ? <div className="auto">{shown.map((a) => <section className="card stack" key={a.id}>
      <div className="row"><Chip icon={ICON[a.type]} color={a.color} /><div className="grow"><h2>{a.name}</h2><span className="faint small">{[ACCOUNT_TYPES[a.type as 'corrente'], a.institution].filter(Boolean).join(' · ')}</span></div><button className="ico sm" aria-label={`Editar ${a.name}`} onClick={() => setM({ k: 'form', a })}><Pencil size={17} /></button></div>
      <div className="stat"><b className={`num ${a.balance < 0 ? 'out' : ''}`} style={{ fontSize: '1.6rem' }}>{money(a.balance)}</b>{!a.in_total && <span className="faint small">Fora do saldo disponível</span>}</div>
      <div className="row"><button className="btn sm grow" onClick={() => setM({ k: 'statement', a })}>Movimentações</button><button className="ico sm" title={a.type === 'investimento' ? 'Atualizar valor' : 'Corrigir saldo'} aria-label={a.type === 'investimento' ? 'Atualizar valor' : 'Corrigir saldo'} onClick={() => setM({ k: 'adjust', a })}><Scale size={17} /></button><button className="ico sm" aria-label={`Excluir ${a.name}`} onClick={() => setM({ k: 'delete', a })}><Trash2 size={17} /></button></div>
    </section>)}</div> : <div className="card"><Empty icon={Wallet} title="Nenhuma conta cadastrada" text="Comece pela conta em que você recebe. Depois adicione carteira, poupança e investimentos."><button className="btn primary" onClick={() => setM({ k: 'form' })}>Cadastrar conta</button></Empty></div>}
    {m?.k === 'form' && <AccountForm old={m.a} onClose={close} />}{m?.k === 'transfer' && <TransferForm onClose={close} />}{m?.k === 'statement' && <Statement a={m.a!} onClose={close} />}{m?.k === 'adjust' && <Adjust a={m.a!} onClose={close} />}
    {m?.k === 'delete' && <Confirm title={`Excluir "${m.a!.name}"?`} text="Só é possível excluir contas sem movimentações. Se houver histórico, edite a conta e marque como arquivada." action="Excluir" onClose={close} onYes={async () => { if (await act('DELETE', `/accounts/${m.a!.id}`, undefined, 'Conta excluída')) close() }} />}
  </>
}
