import { randomUUID } from 'node:crypto';
import { database } from '../database.js';

export const DATA_COLLECTIONS = ['products', 'customers', 'sales', 'stockMovements'];

const findRecord = database.prepare(`
  SELECT * FROM operational_records
  WHERE user_id = ? AND collection = ? AND record_id = ?
`);
const listRecords = database.prepare(`
  SELECT * FROM operational_records
  WHERE user_id = ? AND collection = ?
  ORDER BY created_at, record_id
`);
const insertRecord = database.prepare(`
  INSERT INTO operational_records (user_id, collection, record_id, payload, created_at, updated_at)
  VALUES (@userId, @collection, @id, @payload, @createdAt, @updatedAt)
`);
const updateRecord = database.prepare(`
  UPDATE operational_records SET payload = ?, updated_at = ?
  WHERE user_id = ? AND collection = ? AND record_id = ?
`);
const deleteRecord = database.prepare(`
  DELETE FROM operational_records WHERE user_id = ? AND collection = ? AND record_id = ?
`);

function present(row) {
  if (!row) return null;
  return {
    ...JSON.parse(row.payload),
    id: row.record_id,
    source: 'manual',
    sourceId: `local:${row.record_id}`,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listRecordsForUser(userId, collection) {
  return listRecords.all(userId, collection).map(present);
}

export function findRecordForUser(userId, collection, id) {
  return present(findRecord.get(userId, collection, id));
}

export function insertRecordForUser(userId, collection, input) {
  const now = new Date().toISOString();
  const id = input.id ?? randomUUID();
  const payload = { ...input };
  delete payload.id;
  delete payload.source;
  delete payload.sourceId;
  delete payload.createdAt;
  delete payload.updatedAt;
  insertRecord.run({
    userId, collection, id, payload: JSON.stringify(payload),
    createdAt: input.createdAt ?? now, updatedAt: now,
  });
  return findRecordForUser(userId, collection, id);
}

export function updateRecordForUser(userId, collection, id, input) {
  const current = findRecord.get(userId, collection, id);
  if (!current) return null;
  const payload = { ...input };
  delete payload.id;
  delete payload.source;
  delete payload.sourceId;
  delete payload.createdAt;
  delete payload.updatedAt;
  updateRecord.run(JSON.stringify(payload), new Date().toISOString(), userId, collection, id);
  return findRecordForUser(userId, collection, id);
}

export function deleteRecordForUser(userId, collection, id) {
  return deleteRecord.run(userId, collection, id).changes > 0;
}

export function getAccountSettings(userId) {
  const row = database.prepare('SELECT payload FROM account_settings WHERE user_id = ?').get(userId);
  return row ? JSON.parse(row.payload) : {};
}

export function saveAccountSettings(userId, changes) {
  const current = getAccountSettings(userId);
  const payload = { ...current, ...changes };
  database.prepare(`
    INSERT INTO account_settings (user_id, payload, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at
  `).run(userId, JSON.stringify(payload), new Date().toISOString());
  return payload;
}

export function findNaturalDuplicate(userId, collection, item) {
  const rows = listRecords.all(userId, collection);
  const field = collection === 'products' ? 'sku'
    : collection === 'customers' ? 'email'
      : collection === 'sales' ? 'number' : null;
  if (!field || typeof item[field] !== 'string' || !item[field].trim()) return null;
  const candidate = item[field].trim().toLocaleLowerCase();
  const match = rows.find((row) => {
    const value = JSON.parse(row.payload)[field];
    return typeof value === 'string' && value.trim().toLocaleLowerCase() === candidate;
  });
  return match ? present(match) : null;
}

export function recordExists(userId, collection, id) {
  return Boolean(findRecord.get(userId, collection, id));
}

export function saveMigrationResult(userId, result) {
  database.prepare('INSERT INTO data_migrations (id, user_id, imported_at, result) VALUES (?, ?, ?, ?)')
    .run(randomUUID(), userId, new Date().toISOString(), JSON.stringify(result));
}

export function clearAccountData(userId) {
  const remove = database.transaction(() => {
    database.prepare('DELETE FROM operational_records WHERE user_id = ?').run(userId);
    database.prepare('DELETE FROM financial_transactions WHERE user_id = ?').run(userId);
    database.prepare('DELETE FROM financial_settings WHERE user_id = ?').run(userId);
    database.prepare('DELETE FROM account_settings WHERE user_id = ?').run(userId);
    database.prepare('DELETE FROM data_migrations WHERE user_id = ?').run(userId);
  });
  remove();
}

export function mutateOwnedRecord(userId, collection, id, mutate) {
  const run = database.transaction(() => {
    const row = findRecord.get(userId, collection, id);
    if (!row) throw Object.assign(new Error('Registro não encontrado.'), { status: 404 });
    const current = present(row);
    return mutate(current);
  });
  return run();
}

export function insertRecordsBatch(userId, collection, records) {
  const run = database.transaction(() => records.map((record) => insertRecordForUser(userId, collection, record)));
  return run();
}
