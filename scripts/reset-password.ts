/** Uso: npm run reset-password -- email@exemplo.com "nova senha" */
import { resolve } from 'node:path'
import { hashPassword } from '../server/auth.ts'
import { DB } from '../server/db.ts'
import { localDriver } from '../server/local.ts'
import { pgDriver } from '../server/pg.ts'

const [email, password] = process.argv.slice(2)
if (!email || !password || password.length < 8) { console.error('Informe o e-mail e uma nova senha com pelo menos 8 caracteres.'); process.exit(1) }
const db = new DB(process.env.DATABASE_URL ? pgDriver(process.env.DATABASE_URL, 1) : await localDriver(process.env.DATABASE_PATH || resolve(import.meta.dirname, '../data/banco')))
const u = await db.get('SELECT id FROM users WHERE email=?', email.trim().toLowerCase())
if (!u) { console.error('Usuário não encontrado.'); process.exit(1) }
await db.run('UPDATE users SET password_hash=? WHERE id=?', await hashPassword(password), u.id)
await db.run('DELETE FROM sessions WHERE user_id=?', u.id)
console.log('Senha alterada. As sessões abertas foram encerradas.')
await db.driver.close()
