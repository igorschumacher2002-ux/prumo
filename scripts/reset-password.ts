/** Uso: npm run reset-password -- email@exemplo.com "nova senha" */
import { resolve } from 'node:path'
import { hashPassword } from '../server/auth.ts'
import { DB } from '../server/db.ts'

const [email, password] = process.argv.slice(2)
if (!email || !password || password.length < 8) { console.error('Informe o e-mail e uma nova senha com pelo menos 8 caracteres.'); process.exit(1) }
const db = new DB(process.env.DATABASE_PATH || resolve(import.meta.dirname, '../data/prumo.db'))
const u = db.get('SELECT id FROM users WHERE email=?', email)
if (!u) { console.error('Usuário não encontrado.'); process.exit(1) }
db.run('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(password), u.id)
db.run('DELETE FROM sessions WHERE user_id=?', u.id)
console.log('Senha alterada. As sessões abertas foram encerradas.')
