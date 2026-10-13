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
