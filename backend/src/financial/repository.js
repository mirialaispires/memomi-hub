import { randomUUID } from 'node:crypto';
import { database } from '../database.js';

const toApiTransaction = (row) => ({
  id: row.id,
  type: row.type,
  amount: row.amount_cents / 100,
  date: row.date,
  description: row.description,
  category: row.category,
  paymentMethod: row.payment_method,
  status: row.status,
  notes: row.notes,
  costBehavior: row.cost_behavior,
  recurring: Boolean(row.recurring),
  recurrenceFrequency: row.recurrence_frequency,
  linkedOrderId: row.linked_order_id,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const listTransactions = database.prepare(`
  SELECT * FROM financial_transactions WHERE user_id = ? ORDER BY date DESC, created_at DESC, id DESC
`);
const findTransaction = database.prepare(`
  SELECT * FROM financial_transactions WHERE user_id = ? AND id = ?
`);
const insertTransaction = database.prepare(`
  INSERT INTO financial_transactions (
    id, user_id, type, amount_cents, date, description, category, payment_method,
    status, notes, cost_behavior, recurring, recurrence_frequency, linked_order_id,
    created_at, updated_at
  ) VALUES (
    @id, @userId, @type, @amountCents, @date, @description, @category, @paymentMethod,
    @status, @notes, @costBehavior, @recurring, @recurrenceFrequency, @linkedOrderId,
    @createdAt, @updatedAt
  )
  ON CONFLICT(user_id, id) DO UPDATE SET
    type = excluded.type, amount_cents = excluded.amount_cents, date = excluded.date,
    description = excluded.description, category = excluded.category,
    payment_method = excluded.payment_method, status = excluded.status,
    notes = excluded.notes, cost_behavior = excluded.cost_behavior,
    recurring = excluded.recurring, recurrence_frequency = excluded.recurrence_frequency,
    linked_order_id = excluded.linked_order_id, updated_at = excluded.updated_at
`);
const insertImportedTransaction = database.prepare(`
  INSERT INTO financial_transactions (
    id, user_id, type, amount_cents, date, description, category, payment_method,
    status, notes, cost_behavior, recurring, recurrence_frequency, linked_order_id,
    created_at, updated_at
  ) VALUES (
    @id, @userId, @type, @amountCents, @date, @description, @category, @paymentMethod,
    @status, @notes, @costBehavior, @recurring, @recurrenceFrequency, @linkedOrderId,
    @createdAt, @updatedAt
  )
  ON CONFLICT(user_id, id) DO NOTHING
`);
const updateTransaction = database.prepare(`
  UPDATE financial_transactions SET
    type = @type, amount_cents = @amountCents, date = @date, description = @description,
    category = @category, payment_method = @paymentMethod, status = @status,
    notes = @notes, cost_behavior = @costBehavior, recurring = @recurring,
    recurrence_frequency = @recurrenceFrequency, linked_order_id = @linkedOrderId,
    updated_at = @updatedAt
  WHERE user_id = @userId AND id = @id
`);
const deleteTransaction = database.prepare(`
  DELETE FROM financial_transactions WHERE user_id = ? AND id = ?
`);
const getSettings = database.prepare('SELECT cash_balance_cents FROM financial_settings WHERE user_id = ?');
const upsertSettings = database.prepare(`
  INSERT INTO financial_settings (user_id, cash_balance_cents, updated_at)
  VALUES (?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET
    cash_balance_cents = excluded.cash_balance_cents, updated_at = excluded.updated_at
`);

function values(userId, input, id) {
  const now = new Date().toISOString();
  return {
    id: id ?? input.id ?? randomUUID(),
    userId,
    ...input,
    recurring: input.recurring ? 1 : 0,
    createdAt: now,
    updatedAt: now,
  };
}

export function getTransactions(userId) {
  return listTransactions.all(userId).map(toApiTransaction);
}

export function createTransaction(userId, input) {
  const row = values(userId, input);
  insertTransaction.run(row);
  return toApiTransaction(findTransaction.get(userId, row.id));
}

export function updateTransactionById(userId, id, input) {
  const existing = findTransaction.get(userId, id);
  if (!existing) return null;
  updateTransaction.run({ ...values(userId, input, id), createdAt: existing.created_at });
  return toApiTransaction(findTransaction.get(userId, id));
}

export function deleteTransactionById(userId, id) {
  return deleteTransaction.run(userId, id).changes > 0;
}

export function importTransactions(userId, items) {
  const run = database.transaction(() => items.map((item) => {
    const row = values(userId, item);
    insertImportedTransaction.run(row);
    return toApiTransaction(findTransaction.get(userId, row.id));
  }));
  return run();
}

export function getFinancialSettings(userId) {
  const row = getSettings.get(userId);
  return { cashBalance: row?.cash_balance_cents == null ? null : row.cash_balance_cents / 100 };
}

export function saveCashBalance(userId, cashBalanceCents) {
  upsertSettings.run(userId, cashBalanceCents, new Date().toISOString());
  return getFinancialSettings(userId);
}
