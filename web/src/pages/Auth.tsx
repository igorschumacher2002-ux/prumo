import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api, asset, setUser } from '../lib/api'
import { Field } from '../components/ui'

export function Auth() {
  const nav = useNavigate(), [mode, setMode] = useState<'login' | 'register'>('login'), [f, setF] = useState({ name: '', email: '', password: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const reg = mode === 'register', set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  async function go(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('')
    try { const me = await api('POST', `/auth/${mode}`, f); setUser(me); if (reg) nav('/') } catch (x) { setErr((x as Error).message) } finally { setBusy(false) }
  }
  return <div className="auth">
    <div className="auth-side"><img src={asset('icon.svg')} width={56} alt="" /><h1>Seu dinheiro no prumo.</h1><p>Contas, cartões, parcelas, dívidas e metas em um só lugar. O saldo mostra o que você tem e também o que já está comprometido.</p></div>
    <form className="auth-form" onSubmit={go}>
      <div><h1>{reg ? 'Criar conta' : 'Entrar'}</h1><p className="muted" style={{ marginTop: 6 }}>{reg ? 'Leva menos de um minuto.' : 'Acesse seu controle financeiro.'}</p></div>
      {reg && <Field label="Nome"><input required autoComplete="name" value={f.name} onChange={set('name')} /></Field>}
      <Field label="E-mail"><input required type="email" autoComplete="email" value={f.email} onChange={set('email')} /></Field>
      <Field label="Senha" hint={reg ? 'Pelo menos 8 caracteres.' : undefined}><input required type="password" minLength={reg ? 8 : 1} autoComplete={reg ? 'new-password' : 'current-password'} value={f.password} onChange={set('password')} /></Field>
      {err && <p className="note bad" role="alert">{err}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Aguarde…' : reg ? 'Criar conta' : 'Entrar'}</button>
      <p className="muted">{reg ? 'Já tem uma conta?' : 'Primeira vez aqui?'} <button type="button" className="link" onClick={() => { setMode(reg ? 'login' : 'register'); setErr('') }}>{reg ? 'Entrar' : 'Criar conta'}</button></p>
    </form>
  </div>
}
