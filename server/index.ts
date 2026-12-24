import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { get } from 'node:http'
import { resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { compress } from 'hono/compress'
import { Hono } from 'hono'
import { createApp } from './app.ts'
import { DB } from './db.ts'
import { localDriver } from './local.ts'
import { pgDriver } from './pg.ts'

const root = resolve(import.meta.dirname, '..')
// Com DATABASE_URL usa esse Postgres; sem ela, um banco embutido gravado na pasta data.
const db = new DB(process.env.DATABASE_URL ? pgDriver(process.env.DATABASE_URL, 10) : await localDriver(process.env.DATABASE_PATH || resolve(root, 'data/banco')))
const dist = resolve(root, 'dist')
let port = Number(process.env.PORT) || 3000
const local = process.env.PRUMO_LOCAL === '1' // ligado pelo iniciar.bat: só este computador acessa e o navegador abre sozinho
if (!process.env.DATABASE_URL && existsSync(resolve(root, 'data/prumo.db'))) console.warn('Há dados da versão anterior em data/prumo.db. Para trazê-los, faça um backup na versão antiga e restaure aqui.')
if (!existsSync(dist)) console.warn('Interface não compilada: rode "npm run build" (ou use "npm run dev").')
const app = new Hono()
app.use(compress())
app.route('/', createApp(db, { ip: (c) => (process.env.TRUST_PROXY === '1' && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || (c.env as any)?.incoming?.socket?.remoteAddress || 'local' }))
if (existsSync(dist)) {
  app.use('/assets/*', async (c, next) => { await next(); if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable') })
  app.use('*', serveStatic({ root: dist }))
  app.get('*', (c) => c.html(readFileSync(`${dist}/index.html`, 'utf8')))
}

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
  for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, () => { server.close(async () => { await db.driver.close(); process.exit(0) }); setTimeout(() => process.exit(0), 3000).unref() })
}
start()
