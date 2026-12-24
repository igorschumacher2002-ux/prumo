import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { DB } from './db.ts'

const root = resolve(import.meta.dirname, '..')
const db = new DB(process.env.DATABASE_PATH || resolve(root, 'data/prumo.db'))
const dist = resolve(root, 'dist')
const port = Number(process.env.PORT) || 3000
if (!existsSync(dist)) console.warn('Interface não compilada: rode "npm run build" (ou use "npm run dev").')
const server = serve({ fetch: createApp(db, existsSync(dist) ? dist : undefined).fetch, port }, () => console.log(`Prumo rodando em http://localhost:${port}`))
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { server.close(() => { db.raw.close(); process.exit(0) }); setTimeout(() => process.exit(0), 3000).unref() })
