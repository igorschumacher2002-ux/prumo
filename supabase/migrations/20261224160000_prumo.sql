-- O esquema "prumo" não é exposto pela API pública do Supabase: só a função do servidor acessa.
CREATE SCHEMA prumo;
CREATE TABLE prumo.users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL,
  recurrences_on TEXT NOT NULL DEFAULT ''
);
CREATE TABLE prumo.sessions (
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE, expires_at BIGINT NOT NULL
);
CREATE TABLE prumo.accounts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, institution TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, initial_cents BIGINT NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#338ced', in_total INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE prumo.cards (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, bank TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', limit_cents BIGINT NOT NULL,
  closing_day INTEGER NOT NULL CHECK (closing_day BETWEEN 1 AND 31), due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  color TEXT NOT NULL DEFAULT '#9887ef', archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE prumo.categories (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('income','expense')), parent_id TEXT REFERENCES prumo.categories(id) DEFERRABLE,
  name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'more', color TEXT NOT NULL DEFAULT '#7d8590',
  nature TEXT NOT NULL DEFAULT 'consumo' CHECK (nature IN ('consumo','investimento','divida')), sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE prumo.recurrences (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, name TEXT NOT NULL, frequency TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT,
  next_index INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, template TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE prumo.invoices (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL REFERENCES prumo.cards(id) ON DELETE CASCADE DEFERRABLE, ref TEXT NOT NULL,
  closing_date TEXT NOT NULL, due_date TEXT NOT NULL, UNIQUE (card_id, ref)
);
CREATE TABLE prumo.debts (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL, name TEXT NOT NULL, institution TEXT NOT NULL DEFAULT '', original_cents BIGINT NOT NULL,
  interest_rate DOUBLE PRECISION, installments_total INTEGER NOT NULL, installments_paid_before INTEGER NOT NULL DEFAULT 0,
  installment_cents BIGINT NOT NULL, start_date TEXT NOT NULL, next_due TEXT NOT NULL,
  account_id TEXT REFERENCES prumo.accounts(id) DEFERRABLE, notes TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE prumo.transactions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('income','expense')), name TEXT NOT NULL,
  amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0), gross_cents BIGINT,
  category_id TEXT NOT NULL REFERENCES prumo.categories(id) DEFERRABLE, date TEXT NOT NULL, paid_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('prevista','recebida','pendente','pago','fatura','cancelado')),
  account_id TEXT REFERENCES prumo.accounts(id) DEFERRABLE, dest_account_id TEXT REFERENCES prumo.accounts(id) DEFERRABLE,
  card_id TEXT REFERENCES prumo.cards(id) DEFERRABLE, invoice_id TEXT REFERENCES prumo.invoices(id) DEFERRABLE, purchase_date TEXT,
  payment_method TEXT, description TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  recurrence_id TEXT REFERENCES prumo.recurrences(id) ON DELETE SET NULL DEFERRABLE, recurrence_index INTEGER,
  installment_group TEXT, installment_no INTEGER, installment_total INTEGER,
  debt_id TEXT REFERENCES prumo.debts(id) ON DELETE SET NULL DEFERRABLE, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK ((card_id IS NULL) = (invoice_id IS NULL)),
  CHECK (status NOT IN ('pago','recebida') OR (paid_date IS NOT NULL AND account_id IS NOT NULL))
);
CREATE INDEX tx_user_date ON prumo.transactions(user_id, date);
CREATE INDEX tx_invoice ON prumo.transactions(invoice_id);
CREATE UNIQUE INDEX tx_occurrence ON prumo.transactions(recurrence_id, recurrence_index) WHERE recurrence_id IS NOT NULL;
CREATE TABLE prumo.invoice_payments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  invoice_id TEXT NOT NULL REFERENCES prumo.invoices(id) ON DELETE CASCADE DEFERRABLE, account_id TEXT NOT NULL REFERENCES prumo.accounts(id) DEFERRABLE,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0), date TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE prumo.transfers (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  from_account_id TEXT NOT NULL REFERENCES prumo.accounts(id) DEFERRABLE, to_account_id TEXT NOT NULL REFERENCES prumo.accounts(id) DEFERRABLE,
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0), date TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL,
  CHECK (from_account_id <> to_account_id)
);
CREATE TABLE prumo.adjustments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES prumo.accounts(id) DEFERRABLE, amount_cents BIGINT NOT NULL, date TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '', debt_id TEXT REFERENCES prumo.debts(id) ON DELETE CASCADE DEFERRABLE, created_at TEXT NOT NULL
);
CREATE TABLE prumo.goals (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, icon TEXT NOT NULL DEFAULT 'target', target_cents BIGINT NOT NULL, initial_cents BIGINT NOT NULL DEFAULT 0,
  deadline TEXT, monthly_cents BIGINT NOT NULL DEFAULT 0, account_id TEXT REFERENCES prumo.accounts(id) DEFERRABLE, created_at TEXT NOT NULL
);
CREATE TABLE prumo.goal_contributions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  goal_id TEXT NOT NULL REFERENCES prumo.goals(id) ON DELETE CASCADE DEFERRABLE, transfer_id TEXT REFERENCES prumo.transfers(id) ON DELETE CASCADE DEFERRABLE,
  amount_cents BIGINT NOT NULL, date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE prumo.budgets (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  month TEXT NOT NULL, category_id TEXT NOT NULL REFERENCES prumo.categories(id) ON DELETE CASCADE DEFERRABLE, limit_cents BIGINT NOT NULL,
  UNIQUE (user_id, month, category_id)
);
CREATE TABLE prumo.attachments (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  transaction_id TEXT NOT NULL REFERENCES prumo.transactions(id) ON DELETE CASCADE DEFERRABLE,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BYTEA NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE prumo.audit_log (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE,
  entity TEXT NOT NULL, entity_id TEXT NOT NULL, action TEXT NOT NULL, label TEXT NOT NULL,
  before TEXT, after TEXT, created_at TEXT NOT NULL,
  seq BIGINT GENERATED BY DEFAULT AS IDENTITY
);
CREATE INDEX audit_user ON prumo.audit_log(user_id, seq);
CREATE TABLE prumo.dismissals (
  user_id TEXT NOT NULL REFERENCES prumo.users(id) ON DELETE CASCADE, key TEXT NOT NULL, PRIMARY KEY (user_id, key)
);
-- Tentativas de senha: ficam no banco porque o servidor pode rodar em várias cópias.
CREATE TABLE prumo.attempts (key TEXT PRIMARY KEY, n INTEGER NOT NULL, until BIGINT NOT NULL);
CREATE TABLE prumo.config (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- Índices das chaves estrangeiras.
CREATE INDEX sessions_user_id_idx ON prumo.sessions(user_id);
CREATE INDEX accounts_user_id_idx ON prumo.accounts(user_id);
CREATE INDEX cards_user_id_idx ON prumo.cards(user_id);
CREATE INDEX categories_user_id_idx ON prumo.categories(user_id);
CREATE INDEX categories_parent_id_idx ON prumo.categories(parent_id);
CREATE INDEX recurrences_user_id_idx ON prumo.recurrences(user_id);
CREATE INDEX invoices_user_id_idx ON prumo.invoices(user_id);
CREATE INDEX debts_user_id_idx ON prumo.debts(user_id);
CREATE INDEX debts_account_id_idx ON prumo.debts(account_id);
CREATE INDEX transactions_category_id_idx ON prumo.transactions(category_id);
CREATE INDEX transactions_account_id_idx ON prumo.transactions(account_id);
CREATE INDEX transactions_dest_account_id_idx ON prumo.transactions(dest_account_id);
CREATE INDEX transactions_card_id_idx ON prumo.transactions(card_id);
CREATE INDEX transactions_debt_id_idx ON prumo.transactions(debt_id);
CREATE INDEX invoice_payments_user_id_idx ON prumo.invoice_payments(user_id);
CREATE INDEX invoice_payments_invoice_id_idx ON prumo.invoice_payments(invoice_id);
CREATE INDEX invoice_payments_account_id_idx ON prumo.invoice_payments(account_id);
CREATE INDEX transfers_user_id_idx ON prumo.transfers(user_id);
CREATE INDEX transfers_from_account_id_idx ON prumo.transfers(from_account_id);
CREATE INDEX transfers_to_account_id_idx ON prumo.transfers(to_account_id);
CREATE INDEX adjustments_user_id_idx ON prumo.adjustments(user_id);
CREATE INDEX adjustments_account_id_idx ON prumo.adjustments(account_id);
CREATE INDEX adjustments_debt_id_idx ON prumo.adjustments(debt_id);
CREATE INDEX goals_user_id_idx ON prumo.goals(user_id);
CREATE INDEX goals_account_id_idx ON prumo.goals(account_id);
CREATE INDEX goal_contributions_user_id_idx ON prumo.goal_contributions(user_id);
CREATE INDEX goal_contributions_goal_id_idx ON prumo.goal_contributions(goal_id);
CREATE INDEX goal_contributions_transfer_id_idx ON prumo.goal_contributions(transfer_id);
CREATE INDEX budgets_category_id_idx ON prumo.budgets(category_id);
CREATE INDEX attachments_user_id_idx ON prumo.attachments(user_id);
CREATE INDEX attachments_transaction_id_idx ON prumo.attachments(transaction_id);
CREATE INDEX transactions_installment_idx ON prumo.transactions(installment_group);

-- Segunda barreira: sem políticas, ninguém além do dono do banco lê ou grava.
ALTER TABLE prumo.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.cards ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.recurrences ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.debts ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.invoice_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.goal_contributions ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.dismissals ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE prumo.config ENABLE ROW LEVEL SECURITY;
