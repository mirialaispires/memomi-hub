import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });

export const database = new Database(config.databasePath);

database.pragma('journal_mode = WAL');
database.pragma('foreign_keys = ON');
database.pragma('busy_timeout = 5000');
database.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    data TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS nuvemshop_products (
    store_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (store_id, product_id)
  );

  CREATE TABLE IF NOT EXISTS nuvemshop_variants (
    store_id TEXT NOT NULL,
    variant_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    sku TEXT,
    price REAL,
    stock INTEGER,
    stock_management INTEGER NOT NULL DEFAULT 0,
    payload TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (store_id, variant_id)
  );

  CREATE INDEX IF NOT EXISTS nuvemshop_variants_product_idx
    ON nuvemshop_variants(store_id, product_id);

  CREATE TABLE IF NOT EXISTS nuvemshop_customers (
    store_id TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (store_id, customer_id)
  );

  CREATE TABLE IF NOT EXISTS nuvemshop_orders (
    store_id TEXT NOT NULL,
    order_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (store_id, order_id)
  );

  CREATE TABLE IF NOT EXISTS nuvemshop_categories (
    store_id TEXT NOT NULL,
    category_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    synced_at TEXT NOT NULL,
    PRIMARY KEY (store_id, category_id)
  );

  CREATE TABLE IF NOT EXISTS nuvemshop_sync_runs (
    sync_id TEXT PRIMARY KEY,
    store_id TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    counts TEXT NOT NULL DEFAULT '{}',
    error_code TEXT
  );

  CREATE INDEX IF NOT EXISTS nuvemshop_sync_runs_store_idx
    ON nuvemshop_sync_runs(store_id, started_at DESC);

  CREATE TABLE IF NOT EXISTS financial_transactions (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    date TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL,
    payment_method TEXT NOT NULL CHECK (payment_method IN ('pix', 'card', 'cash', 'other')),
    status TEXT NOT NULL CHECK (status IN ('paid', 'pending')),
    notes TEXT NOT NULL DEFAULT '',
    cost_behavior TEXT NOT NULL DEFAULT 'unknown' CHECK (cost_behavior IN ('fixed', 'variable', 'unknown')),
    recurring INTEGER NOT NULL DEFAULT 0 CHECK (recurring IN (0, 1)),
    recurrence_frequency TEXT CHECK (recurrence_frequency IN ('weekly', 'monthly', 'quarterly', 'yearly')),
    linked_order_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id),
    CHECK (type = 'expense' OR (cost_behavior = 'unknown' AND recurring = 0 AND recurrence_frequency IS NULL)),
    CHECK (recurring = 1 OR recurrence_frequency IS NULL)
  );

  CREATE INDEX IF NOT EXISTS financial_transactions_user_date_idx
    ON financial_transactions(user_id, date DESC);
  CREATE UNIQUE INDEX IF NOT EXISTS financial_transactions_linked_order_idx
    ON financial_transactions(user_id, linked_order_id)
    WHERE linked_order_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS financial_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    cash_balance_cents INTEGER CHECK (cash_balance_cents IS NULL OR cash_balance_cents >= 0),
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS operational_records (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    collection TEXT NOT NULL CHECK (collection IN ('products', 'customers', 'sales', 'stockMovements')),
    record_id TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'local' CHECK (source = 'local'),
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, collection, record_id)
  );

  CREATE INDEX IF NOT EXISTS idx_operational_records_user_collection
    ON operational_records(user_id, collection);

  CREATE TABLE IF NOT EXISTS account_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS data_migrations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    imported_at TEXT NOT NULL,
    result TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assistant_conversations (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );

  CREATE INDEX IF NOT EXISTS assistant_conversations_user_updated_idx
    ON assistant_conversations(user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS assistant_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id, conversation_id)
      REFERENCES assistant_conversations(user_id, id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS assistant_messages_conversation_idx
    ON assistant_messages(user_id, conversation_id, created_at, id);

  CREATE TABLE IF NOT EXISTS assistant_intents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL UNIQUE REFERENCES assistant_messages(id) ON DELETE CASCADE,
    intent TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id, conversation_id)
      REFERENCES assistant_conversations(user_id, id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS assistant_interactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL REFERENCES assistant_messages(id) ON DELETE CASCADE,
    intent_id TEXT NOT NULL REFERENCES assistant_intents(id) ON DELETE CASCADE,
    source TEXT NOT NULL CHECK (source = 'rules'),
    requires_human INTEGER NOT NULL CHECK (requires_human IN (0, 1)),
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id, conversation_id)
      REFERENCES assistant_conversations(user_id, id) ON DELETE CASCADE
  );
`);
database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(Date.now());

const findUserByEmail = database.prepare(`
  SELECT id, email, name, password_hash
  FROM users
  WHERE email = ?
`);

const findUserById = database.prepare(`
  SELECT id, email, name
  FROM users
  WHERE id = ?
`);

const addUser = database.prepare(`
  INSERT INTO users (id, email, name, password_hash, created_at)
  VALUES (@id, @email, @name, @passwordHash, @createdAt)
`);

export function getUserByEmail(email) {
  return findUserByEmail.get(email) ?? null;
}

export function getUserById(id) {
  return findUserById.get(id) ?? null;
}

export function getSyncContactEmail() {
  return database.prepare('SELECT email FROM users ORDER BY created_at LIMIT 1').get()?.email ?? '';
}

export function createUser({ id, email, name, passwordHash }) {
  addUser.run({
    id,
    email,
    name,
    passwordHash,
    createdAt: new Date().toISOString(),
  });
}

export function closeDatabase() {
  if (database.open) database.close();
}
