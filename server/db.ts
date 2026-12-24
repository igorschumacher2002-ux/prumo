import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'

/** Cada item é uma migração; nunca edite uma já publicada, acrescente outra ao final. */
const MIGRATIONS = [/* sql */ `
CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL
);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, institution TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, initial_cents INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#338ced', in_total INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE cards (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, bank TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', limit_cents INTEGER NOT NULL,
  closing_day INTEGER NOT NULL CHECK (closing_day BETWEEN 1 AND 31), due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  color TEXT NOT NULL DEFAULT '#9887ef', archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE categories (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('income','expense')), parent_id TEXT REFERENCES categories(id),
  name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'more', color TEXT NOT NULL DEFAULT '#7d8590',
  nature TEXT NOT NULL DEFAULT 'consumo' CHECK (nature IN ('consumo','investimento','divida')), sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE recurrences (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, name TEXT NOT NULL, frequency TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT,
  next_index INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, template TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE invoices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, ref TEXT NOT NULL,
  closing_date TEXT NOT NULL, due_date TEXT NOT NULL, UNIQUE (card_id, ref)
);
CREATE TABLE debts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, name TEXT NOT NULL, institution TEXT NOT NULL DEFAULT '', original_cents INTEGER NOT NULL,
  interest_rate REAL, installments_total INTEGER NOT NULL, installments_paid_before INTEGER NOT NULL DEFAULT 0,
  installment_cents INTEGER NOT NULL, start_date TEXT NOT NULL, next_due TEXT NOT NULL,
  account_id TEXT REFERENCES accounts(id), notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE transactions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('income','expense')), name TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0), gross_cents INTEGER,
  category_id TEXT NOT NULL REFERENCES categories(id), date TEXT NOT NULL, paid_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('prevista','recebida','pendente','pago','fatura','cancelado')),
  account_id TEXT REFERENCES accounts(id), dest_account_id TEXT REFERENCES accounts(id),
  card_id TEXT REFERENCES cards(id), invoice_id TEXT REFERENCES invoices(id), purchase_date TEXT,
  payment_method TEXT, description TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  recurrence_id TEXT REFERENCES recurrences(id) ON DELETE SET NULL, recurrence_index INTEGER,
  installment_group TEXT, installment_no INTEGER, installment_total INTEGER,
  debt_id TEXT REFERENCES debts(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((card_id IS NULL) = (invoice_id IS NULL)),
  CHECK (status NOT IN ('pago','recebida') OR (paid_date IS NOT NULL AND account_id IS NOT NULL))
);
CREATE INDEX tx_user_date ON transactions(user_id, date);
CREATE INDEX tx_invoice ON transactions(invoice_id);
CREATE UNIQUE INDEX tx_occurrence ON transactions(recurrence_id, recurrence_index) WHERE recurrence_id IS NOT NULL;
CREATE TABLE invoice_payments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES invoices(id) ON DELETE CASCADE, account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), date TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE transfers (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  from_account_id TEXT NOT NULL REFERENCES accounts(id), to_account_id TEXT NOT NULL REFERENCES accounts(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), date TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
  CHECK (from_account_id <> to_account_id)
);
CREATE TABLE adjustments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id), amount_cents INTEGER NOT NULL, date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', debt_id TEXT REFERENCES debts(id) ON DELETE CASCADE, created_at TEXT NOT NULL
);
CREATE TABLE goals (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'target', target_cents INTEGER NOT NULL, initial_cents INTEGER NOT NULL DEFAULT 0,
  deadline TEXT, monthly_cents INTEGER NOT NULL DEFAULT 0, account_id TEXT REFERENCES accounts(id), created_at TEXT NOT NULL
);
CREATE TABLE goal_contributions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE, transfer_id TEXT REFERENCES transfers(id) ON DELETE CASCADE,
  amount_cents INTEGER NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE budgets (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month TEXT NOT NULL, category_id TEXT NOT NULL REFERENCES categories(id) ON DELETE CASCADE, limit_cents INTEGER NOT NULL,
  UNIQUE (user_id, month, category_id)
);
CREATE TABLE attachments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL, label TEXT NOT NULL,
  before TEXT, after TEXT, created_at TEXT NOT NULL
);
CREATE INDEX audit_user ON audit_log(user_id, created_at);
CREATE TABLE dismissals (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, PRIMARY KEY (user_id, key)
);
`]

/** Tabelas com dados do usuário, na ordem em que podem ser reinseridas. */
export const USER_TABLES = ['accounts', 'cards', 'categories', 'recurrences', 'invoices', 'debts', 'transactions', 'invoice_payments',
  'transfers', 'adjustments', 'goals', 'goal_contributions', 'budgets', 'attachments', 'audit_log'] as const

export type Row = Record<string, any>
export const newId = () => randomUUID()
export const nowIso = () => new Date().toISOString()

export class DB {
  raw: DatabaseSync
  private stmts = new Map<string, StatementSync>()
  private depth = 0

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.raw = new DatabaseSync(path)
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;')
    const { user_version } = this.get<Row>('PRAGMA user_version')!
    for (let v = user_version; v < MIGRATIONS.length; v++) this.tx(() => this.raw.exec(`${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1}`))
  }
  private prep(sql: string) {
    let s = this.stmts.get(sql)
    if (!s) this.stmts.set(sql, (s = this.raw.prepare(sql)))
    return s
  }
  all<T = Row>(sql: string, ...p: SQLInputValue[]) { return this.prep(sql).all(...p) as T[] }
  get<T = Row>(sql: string, ...p: SQLInputValue[]) { return this.prep(sql).get(...p) as T | undefined }
  run(sql: string, ...p: SQLInputValue[]) { return this.prep(sql).run(...p) }

  /** Nomes de colunas vêm sempre do código (nunca do cliente). */
  insert(table: string, row: Row) {
    const k = Object.keys(row)
    this.run(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...k.map((x) => row[x] ?? null))
    return row
  }
  update(table: string, userId: string, id: string, row: Row) {
    const k = Object.keys(row)
    if (k.length) this.run(`UPDATE ${table} SET ${k.map((x) => `${x}=?`).join(',')} WHERE id=? AND user_id=?`, ...k.map((x) => row[x] ?? null), id, userId)
  }
  tx<T>(fn: () => T): T {
    if (this.depth) return fn()
    this.raw.exec('BEGIN IMMEDIATE')
    this.depth++
    try {
      const r = fn()
      this.raw.exec('COMMIT')
      return r
    } catch (e) {
      this.raw.exec('ROLLBACK')
      throw e
    } finally { this.depth-- }
  }
}
