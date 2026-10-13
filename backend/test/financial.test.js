import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzeFinancials, simulateFinancialScenario } from '../../js/financial-analytics.js';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.resolve(backendDir, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memomi-financial-test-'));
process.env.SESSION_SECRET = randomBytes(32).toString('base64');
process.env.DATABASE_PATH = path.join(tempDir, 'financial-test.sqlite');
process.env.FRONTEND_DIR = frontendDir;

const [{ createApp }, databaseModule, passwords] = await Promise.all([
  import('../src/app.js'),
  import('../src/database.js'),
  import('../src/auth/passwords.js'),
]);
const { closeDatabase, createUser, database } = databaseModule;
const { hashPassword } = passwords;
const email = `${randomUUID()}@example.test`;
const password = randomBytes(24).toString('base64url');
const secondEmail = `${randomUUID()}@example.test`;
const secondPassword = randomBytes(24).toString('base64url');

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  const baseUrl = await new Promise((resolve, reject) => {
    server.once('listening', () => resolve(`http://127.0.0.1:${server.address().port}`));
    server.once('error', reject);
  });
  return { server, baseUrl };
}

const primary = await listen(createApp());
const second = await listen(createApp());

before(async () => {
  createUser({ id: randomUUID(), email, name: 'Financial Test User', passwordHash: await hashPassword(password) });
  createUser({ id: randomUUID(), email: secondEmail, name: 'Other User', passwordHash: await hashPassword(secondPassword) });
});

after(async () => {
  await Promise.all([primary, second].map(({ server }) => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  })));
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function cookie(response) {
  const value = response.headers.get('set-cookie');
  assert.ok(value);
  return value.split(';', 1)[0];
}

async function login(baseUrl, userEmail, userPassword) {
  const csrfResponse = await fetch(`${baseUrl}/api/auth/csrf`);
  const csrfToken = (await csrfResponse.json()).csrfToken;
  const csrfCookie = cookie(csrfResponse);
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { Cookie: csrfCookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: userEmail, password: userPassword }),
  });
  assert.equal(loginResponse.status, 200);
  return { cookie: cookie(loginResponse), csrfToken: (await loginResponse.json()).csrfToken };
}

test('financial routes persist cents safely and isolate users without affecting inventory', async () => {
  const user = await login(primary.baseUrl, email, password);
  const otherUser = await login(second.baseUrl, secondEmail, secondPassword);
  const beforeInventory = database.prepare('SELECT COUNT(*) AS count FROM nuvemshop_variants').get().count;
  const request = (url, options = {}) => fetch(`${primary.baseUrl}${url}`, {
    ...options,
    headers: { Cookie: user.cookie, ...(options.headers ?? {}) },
  });

  assert.equal((await fetch(`${primary.baseUrl}/api/financial/transactions`)).status, 401);
  const missingCsrf = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'income', amount: 100, date: '2026-10-01', description: 'Income',
      category: 'Other', paymentMethod: 'pix', status: 'paid',
    }),
  });
  assert.equal(missingCsrf.status, 403);

  const incomeResponse = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({
      type: 'income', amount: 125.33, date: '2026-10-01', description: 'Manual client payment',
      category: 'Services', paymentMethod: 'pix', status: 'paid',
    }),
  });
  assert.equal(incomeResponse.status, 201);
  const income = (await incomeResponse.json()).data;
  assert.equal(income.amount, 125.33);
  assert.equal(income.type, 'income');

  const expenseResponse = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({
      type: 'expense', amount: 42.71, date: '2026-10-02', description: 'Monthly rent',
      category: 'Rent', paymentMethod: 'other', status: 'paid', costBehavior: 'fixed',
      recurring: true, recurrenceFrequency: 'monthly',
    }),
  });
  assert.equal(expenseResponse.status, 201);
  const expense = (await expenseResponse.json()).data;
  assert.equal(expense.amount, 42.71);
  assert.equal(expense.costBehavior, 'fixed');
  assert.equal(expense.recurring, true);

  const invalidExpense = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({
      type: 'expense', amount: 2, date: '2026-02-30', description: 'Bad date',
      category: 'Other', paymentMethod: 'pix', status: 'paid',
    }),
  });
  assert.equal(invalidExpense.status, 400);
  const excessPrecision = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({
      type: 'income', amount: 1.005, date: '2026-10-02', description: 'Sub-cent value',
      category: 'Other', paymentMethod: 'pix', status: 'paid',
    }),
  });
  assert.equal(excessPrecision.status, 400);

  const linked = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({
      type: 'income', amount: 100, date: '2026-10-03', description: 'Order settlement',
      category: 'Sales', paymentMethod: 'card', status: 'paid', linkedOrderId: 'nuvemshop_order_4',
    }),
  });
  assert.equal(linked.status, 201);
  const duplicateLink = await request('/api/financial/transactions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({
      type: 'income', amount: 100, date: '2026-10-03', description: 'Duplicate settlement',
      category: 'Sales', paymentMethod: 'card', status: 'paid', linkedOrderId: 'nuvemshop_order_4',
    }),
  });
  assert.equal(duplicateLink.status, 409);

  const update = await request(`/api/financial/transactions/${expense.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({ ...expense, amount: 50, category: 'Occupancy' }),
  });
  assert.equal(update.status, 200);
  assert.equal((await update.json()).data.amount, 50);

  const cash = await request('/api/financial/settings/cash-balance', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({ cashBalance: 500.25 }),
  });
  assert.equal(cash.status, 200);
  assert.equal((await cash.json()).data.cashBalance, 500.25);

  const secondUserRows = await fetch(`${second.baseUrl}/api/financial/transactions`, {
    headers: { Cookie: otherUser.cookie },
  });
  assert.equal(secondUserRows.status, 200);
  assert.deepEqual((await secondUserRows.json()).data, []);

  const listed = await request('/api/financial/transactions');
  const records = (await listed.json()).data;
  assert.equal(records.length, 3);
  assert.ok(records.some((item) => item.id === income.id));

  const legacyTransaction = {
    id: 'fin_legacy_import_test', type: 'income', amount: 12.34, date: '2026-10-04',
    description: 'Migrated legacy income', category: 'Other', paymentMethod: 'pix', status: 'paid',
  };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const imported = await request('/api/financial/transactions/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': user.csrfToken },
    body: JSON.stringify({ transactions: [{
      ...legacyTransaction,
      description: attempt ? 'Stale duplicate should not overwrite the first import' : legacyTransaction.description,
    }] }),
    });
    assert.equal(imported.status, 200);
  }
  const afterImport = await request('/api/financial/transactions');
  const importedRows = (await afterImport.json()).data.filter((item) => item.id === legacyTransaction.id);
  assert.equal(importedRows.length, 1);
  assert.equal(importedRows[0].description, legacyTransaction.description);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM nuvemshop_variants').get().count, beforeInventory);

  const restarted = await listen(createApp());
  try {
    const afterRestart = await fetch(`${restarted.baseUrl}/api/financial/transactions`, {
      headers: { Cookie: user.cookie },
    });
    assert.equal(afterRestart.status, 200);
    assert.equal((await afterRestart.json()).data.length, 4);
  } finally {
    await new Promise((resolve, reject) => restarted.server.close((error) => (error ? reject(error) : resolve())));
  }

  const deleted = await request(`/api/financial/transactions/${income.id}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': user.csrfToken },
  });
  assert.equal(deleted.status, 204);
  const deletedAgain = await request(`/api/financial/transactions/${income.id}`, {
    method: 'DELETE',
    headers: { 'X-CSRF-Token': user.csrfToken },
  });
  assert.equal(deletedAgain.status, 404);
});

test('financial analytics reconcile explicitly linked income and ignore unpaid orders', () => {
  const transactions = [
    { type: 'income', amount: 100, date: '2026-10-05', status: 'paid', linkedOrderId: 'nuvemshop_order_1' },
    { type: 'income', amount: 25, date: '2026-10-06', status: 'paid', linkedOrderId: null },
    { type: 'income', amount: 80, date: '2026-10-07', status: 'pending', linkedOrderId: null },
    { type: 'expense', amount: 20, date: '2026-10-08', status: 'paid', costBehavior: 'fixed', category: 'Rent' },
    { type: 'expense', amount: 10, date: '2026-10-08', status: 'paid', costBehavior: 'variable', category: 'Fees' },
  ];
  const sales = [
    { id: 'nuvemshop_order_1', source: 'nuvemshop', status: 'paid', total: 100, date: '2026-10-05' },
    { id: 'nuvemshop_order_2', source: 'nuvemshop', status: 'pending', total: 500, date: '2026-10-06' },
    { id: 'sale_local', source: 'manual', status: 'cancelled', total: 250, date: '2026-10-06' },
  ];
  const analysis = analyzeFinancials({ transactions, sales, now: new Date('2026-10-13T12:00:00') });
  assert.equal(analysis.sources.nuvemshopRevenueCents, 10000);
  assert.equal(analysis.sources.manualIncomeCents, 12500);
  assert.equal(analysis.sources.consolidatedRevenueCents, 12500);
  assert.equal(analysis.sources.duplicateManualIncomeExcludedCents, 10000);
  assert.equal(analysis.sources.paidNuvemshopOrders, 1);
  assert.equal(analysis.profitability.operatingResultCents, 9500);
  assert.equal(analysis.profitability.contributionMarginCents, 11500);
  assert.equal(analysis.activity.pendingInflowsCents, 8000);
  assert.equal(analysis.profitability.grossProfitAvailable, false);
  assert.equal(analysis.liquidity.workingCapitalCents, null);
});

test('historical forecasts require sufficient data and simulator uses precise cent arithmetic', () => {
  const sales = ['2026-07-10', '2026-08-10', '2026-09-10'].map((date, index) => ({
    id: `sale-${index}`,
    source: 'manual',
    status: 'paid',
    total: [1000, 1100, 1200][index],
    date,
  }));
  const transactions = ['2026-07-10', '2026-08-10', '2026-09-10'].map((date, index) => ({
    id: `expense-${index}`,
    type: 'expense',
    amount: [500, 550, 600][index],
    date,
    status: 'paid',
    costBehavior: 'fixed',
    category: 'Rent',
  }));
  const analysis = analyzeFinancials({
    transactions,
    sales,
    cashBalance: 3000,
    now: new Date('2026-10-13T12:00:00'),
  });
  assert.equal(analysis.forecast.available, true);
  assert.equal(analysis.forecast.scenarios.baseline[0].revenueCents, 110000);
  assert.equal(analysis.forecast.scenarios.baseline[0].expensesCents, 55000);
  assert.equal(analysis.forecast.scenarios.baseline[2].projectedCashBalanceCents, 630000);
  assert.equal(analysis.health.status, 'assessed');
  assert.equal(analysis.profitability.breakEvenRevenueCents, 55000);

  const incomplete = analyzeFinancials({ transactions: [], sales: [], now: new Date('2026-10-13T12:00:00') });
  assert.equal(incomplete.forecast.available, false);
  assert.equal(incomplete.health.status, 'insufficient');

  const simulation = simulateFinancialScenario({
    monthlyRevenue: 1000,
    fixedExpenses: 400,
    variableCostPercent: 20,
    processingFeePercent: 2,
    taxPercent: 8,
    growthPercent: 10,
    declinePercent: 10,
  });
  assert.equal(simulation.profitCents, 30000);
  assert.equal(simulation.profitMargin, 0.3);
  assert.equal(simulation.breakEvenRevenueCents, 57143);
  assert.equal(simulation.threeMonthGrowth.profitCents, 53170);
  assert.equal(simulation.threeMonthDecline.profitCents, 11030);
  assert.equal(simulateFinancialScenario({
    monthlyRevenue: 1000, fixedExpenses: 400, variableCostPercent: 90,
    processingFeePercent: 10, taxPercent: 1, growthPercent: 10, declinePercent: 10,
  }), null);
});
