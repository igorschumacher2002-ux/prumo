import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { get } from 'node:http'
import { resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { DB } from './db.ts'

const root = resolve(import.meta.dirname, '..')
const db = new DB(process.env.DATABASE_PATH || resolve(root, 'data/prumo.db'))
const dist = resolve(root, 'dist')
let port = Number(process.env.PORT) || 3000
const local = process.env.PRUMO_LOCAL === '1' // ligado pelo iniciar.bat: só este computador acessa e o navegador abre sozinho
if (!existsSync(dist)) console.warn('Interface não compilada: rode "npm run build" (ou use "npm run dev").')
const app = createApp(db, existsSync(dist) ? dist : undefined)

function ready(text: string) {
  const url = `http://localhost:${port}`
  console.log(`${text} ${url}`)
  if (local && process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', windowsHide: true }).on('error', () => {})
}
const isPrumo = () => new Promise<boolean>((done) => {
  const req = get({ host: '127.0.0.1', port, path: '/api/health', timeout: 2000 }, (r) => {
    let body = ''
    r.setEncoding('utf8').on('data', (d) => { body += d }).on('end', () => done(body.includes('"app":"prumo"')))
  })
  req.on('error', () => done(false)).on('timeout', () => req.destroy())
})

function start() {
  const server = serve({ fetch: app.fetch, port, hostname: process.env.HOST || (local ? '127.0.0.1' : undefined) }, () => ready('Prumo rodando em'))
  server.on('error', async (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') { console.error('Não foi possível iniciar o Prumo:', e.message); process.exit(1) }
    if (await isPrumo()) { ready('O Prumo já estava aberto em'); process.exit(0) }
    if (local && port < 3010) { port++; return start() }
    console.error(`A porta ${port} já está em uso por outro programa. Feche-o ou defina outra na variável PORT.`); process.exit(1)
  })
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => { server.close(() => { db.raw.close(); process.exit(0) }); setTimeout(() => process.exit(0), 3000).unref() })
}
start()
