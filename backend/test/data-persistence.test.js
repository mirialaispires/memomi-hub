import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.resolve(backendDir, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memomi-data-test-'));
process.env.SESSION_SECRET = randomBytes(32).toString('base64');
process.env.DATABASE_PATH = path.join(tempDir, 'data-test.sqlite');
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
const otherEmail = `${randomUUID()}@example.test`;
const otherPassword = randomBytes(24).toString('base64url');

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
  createUser({ id: randomUUID(), email, name: 'Data Test User', passwordHash: await hashPassword(password) });
  createUser({ id: randomUUID(), email: otherEmail, name: 'Other Data User', passwordHash: await hashPassword(otherPassword) });
});

after(async () => {
  await Promise.all([primary, second].map(({ server }) => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  })));
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function cookie(response) {
  return response.headers.get('set-cookie').split(';', 1)[0];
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

async function jsonRequest(baseUrl, session, route, method = 'GET', body) {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Cookie: session.cookie,
      ...(method === 'GET' ? {} : {
        'Content-Type': 'application/json',
        'X-CSRF-Token': session.csrfToken,
      }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('authenticated SQLite operations isolate users and atomically maintain sale inventory', async () => {
  const user = await login(primary.baseUrl, email, password);
  const other = await login(second.baseUrl, otherEmail, otherPassword);
  assert.equal((await fetch(`${primary.baseUrl}/api/data/products`)).status, 401);

  const missingCsrf = await fetch(`${primary.baseUrl}/api/data/products`, {
    method: 'POST',
    headers: { Cookie: user.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Rejected', price: 1 }),
  });
  assert.equal(missingCsrf.status, 403);

  const productResponse = await jsonRequest(primary.baseUrl, user, '/api/data/products', 'POST', {
    name: 'Caderno', category: 'Papelaria', sku: `SKU-${randomUUID()}`,
    price: 12.35, promoPrice: null, stock: 5, minStock: 1, status: 'active',
  });
  assert.equal(productResponse.status, 201);
  const product = (await productResponse.json()).data;
  assert.equal(product.source, 'manual');
  assert.equal(product.stock, 5);

  const customerResponse = await jsonRequest(primary.baseUrl, user, '/api/data/customers', 'POST', {
    name: 'Cliente de teste', email: `${randomUUID()}@example.test`, phone: '', status: 'active',
  });
  assert.equal(customerResponse.status, 201);
  const customer = (await customerResponse.json()).data;
  const customerUpdate = await jsonRequest(primary.baseUrl, user, `/api/data/customers/${customer.id}`, 'PATCH', {
    phone: '11999990000',
  });
  assert.equal(customerUpdate.status, 200);
  assert.equal((await customerUpdate.json()).data.phone, '11999990000');

  const duplicate = await jsonRequest(primary.baseUrl, user, '/api/data/products', 'POST', {
    name: 'Outro nome', category: 'Papelaria', sku: product.sku,
    price: 10, stock: 1, minStock: 0, status: 'active',
  });
  assert.equal(duplicate.status, 409);

  const unauthenticatedOtherRows = await jsonRequest(second.baseUrl, other, '/api/data/products');
  assert.deepEqual((await unauthenticatedOtherRows.json()).data, []);

  const saleResponse = await jsonRequest(primary.baseUrl, user, '/api/data/sales', 'POST', {
    number: `PED-${randomUUID()}`, customerId: customer.id, date: '2026-10-02',
    items: [{ productId: product.id, quantity: 2, unitPrice: 999 }],
    subtotal: 24.7, discount: 2, total: 22.7, paymentMethod: 'pix', status: 'pending',
  });
  assert.equal(saleResponse.status, 201);
  const sale = (await saleResponse.json()).data;
  assert.equal(sale.items[0].unitPrice, 12.35);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data[0].stock, 3);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/stockMovements')).json()).data.length, 1);

  const failedSale = await jsonRequest(primary.baseUrl, user, '/api/data/sales', 'POST', {
    number: `PED-${randomUUID()}`, customerId: null, date: '2026-10-02',
    items: [{ productId: product.id, quantity: 4 }], subtotal: 49.4, discount: 0, total: 49.4,
    paymentMethod: 'cash', status: 'pending',
  });
  assert.equal(failedSale.status, 409);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/stockMovements')).json()).data.length, 1);

  const cancelResponse = await jsonRequest(primary.baseUrl, user, `/api/data/sales/${sale.id}/cancel`, 'POST', {});
  assert.equal(cancelResponse.status, 200);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data[0].stock, 5);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/stockMovements')).json()).data.length, 2);

  const duplicateSale = await jsonRequest(primary.baseUrl, user, '/api/data/sales', 'POST', {
    number: sale.number, customerId: null, date: '2026-10-02',
    items: [{ productId: product.id, quantity: 1 }], subtotal: 12.35, discount: 0, total: 12.35,
    paymentMethod: 'cash', status: 'pending',
  });
  assert.equal(duplicateSale.status, 409);

  const secondSaleResponse = await jsonRequest(primary.baseUrl, user, '/api/data/sales', 'POST', {
    number: `PED-${randomUUID()}`, customerId: null, date: '2026-10-02',
    items: [{ productId: product.id, quantity: 1 }], subtotal: 12.35, discount: 0, total: 12.35,
    paymentMethod: 'cash', status: 'pending',
  });
  assert.equal(secondSaleResponse.status, 201);
  const secondSale = (await secondSaleResponse.json()).data;
  assert.equal((await jsonRequest(primary.baseUrl, user, `/api/data/sales/${secondSale.id}`, 'DELETE')).status, 204);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data[0].stock, 5);

  const movementResponse = await jsonRequest(primary.baseUrl, user, '/api/data/stock-movements', 'POST', {
    productId: product.id, type: 'in', quantity: 2, reason: 'Reposição', date: '2026-10-02',
  });
  assert.equal(movementResponse.status, 201);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data[0].stock, 7);

  const financeBefore = await jsonRequest(primary.baseUrl, user, '/api/financial/transactions');
  assert.equal((await financeBefore.json()).data.length, 0);
  const manualIncome = await jsonRequest(primary.baseUrl, user, '/api/financial/transactions', 'POST', {
    type: 'income', amount: 5, date: '2026-10-02', description: 'Independent income',
    category: 'Other', paymentMethod: 'pix', status: 'paid',
  });
  assert.equal(manualIncome.status, 201);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data[0].stock, 7);

  const ownSettings = await jsonRequest(primary.baseUrl, user, '/api/data/settings', 'PUT', {
    productCategories: ['Papelaria'],
  });
  assert.equal(ownSettings.status, 200);
  const otherSettings = await jsonRequest(second.baseUrl, other, '/api/data/settings');
  assert.deepEqual((await otherSettings.json()).data, {});
});

test('legacy migration previews, skips duplicates, preserves remote records, and is explicit', async () => {
  const user = await login(primary.baseUrl, email, password);
  const product = (await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data[0];
  const legacy = {
    products: [
      { id: 'legacy_new', name: 'Produto legado', sku: 'LEGACY-NEW', price: 9.99, stock: 8, minStock: 0, status: 'active' },
      { id: 'legacy_duplicate', name: 'Duplicado', sku: product.sku, price: 10, stock: 1, minStock: 0, status: 'active' },
      { id: 'nuvemshop_product_51', source: 'nuvemshop', name: 'Remote product', price: 9, stock: 1 },
    ],
    customers: [],
    sales: [{
      id: 'legacy_sale_1', number: 'LEGACY-ORDER-1', customerId: null, date: '2026-10-01',
      items: [{ productId: product.id, name: product.name, quantity: 1, unitPrice: 9.99 }],
      subtotal: 9.99, discount: 0, total: 9.99, paymentMethod: 'pix', status: 'paid',
    }],
    stockMovements: [{
      id: 'legacy_movement_1', productId: product.id, productName: product.name,
      type: 'out', quantity: 1, reason: 'Histórico importado', date: '2026-09-30',
    }],
    financialTransactions: [
      { id: 'legacy_fin_1', type: 'income', amount: 8.2, date: '2026-10-01', description: 'Receita legada', category: 'Outros', paymentMethod: 'pix', status: 'paid' },
    ],
    settings: { productCategories: ['Legado'] },
  };

  const previewResponse = await jsonRequest(primary.baseUrl, user, '/api/data/migration/preview', 'POST', legacy);
  assert.equal(previewResponse.status, 200);
  const preview = (await previewResponse.json()).data;
  assert.equal(preview.products.importable, 1);
  assert.equal(preview.products.duplicates, 1);
  assert.equal(preview.products.invalid, 1);
  assert.equal(preview.sales.importable, 1);
  assert.equal(preview.stockMovements.importable, 1);
  assert.equal(preview.financialTransactions.importable, 1);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data.length, 1);

  const importResponse = await jsonRequest(primary.baseUrl, user, '/api/data/migration/import', 'POST', legacy);
  assert.equal(importResponse.status, 200);
  const result = (await importResponse.json()).data;
  assert.equal(result.imported.products, 1);
  assert.equal(result.imported.sales, 1);
  assert.equal(result.imported.stockMovements, 1);
  assert.equal(result.skipped.products, 2);
  assert.equal(result.imported.financialTransactions, 1);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data.length, 2);
  const productAfterImport = (await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data
    .find((item) => item.id === product.id);
  assert.equal(productAfterImport.stock, 7);

  const repeatedImport = await jsonRequest(primary.baseUrl, user, '/api/data/migration/import', 'POST', legacy);
  assert.equal(repeatedImport.status, 200);
  const repeatedResult = (await repeatedImport.json()).data;
  assert.equal(repeatedResult.imported.products, 0);
  assert.equal(repeatedResult.imported.sales, 0);
  assert.equal(repeatedResult.imported.stockMovements, 0);
  assert.equal((await (await jsonRequest(primary.baseUrl, user, '/api/financial/transactions')).json()).data.length, 2);

  const remoteCount = database.prepare('SELECT COUNT(*) AS count FROM nuvemshop_products').get().count;
  assert.equal(remoteCount, 0);
});

test('financial analysis is calculated from SQLite-owned data and validates periods', async () => {
  const user = await login(primary.baseUrl, email, password);
  const response = await jsonRequest(primary.baseUrl, user, '/api/financial/analysis?period=2026-10');
  assert.equal(response.status, 200);
  const analysis = (await response.json()).data;
  assert.equal(analysis.sources.manualIncomeCents, 1320);
  assert.equal(analysis.sources.consolidatedRevenueCents, 2319);
  assert.equal((await jsonRequest(primary.baseUrl, user, '/api/financial/analysis?period=2026-13')).status, 400);
});

test('operational records remain available after the HTTP server restarts', async () => {
  await new Promise((resolve, reject) => primary.server.close((error) => (error ? reject(error) : resolve())));
  Object.assign(primary, await listen(createApp()));
  const user = await login(primary.baseUrl, email, password);
  const products = (await (await jsonRequest(primary.baseUrl, user, '/api/data/products')).json()).data;
  assert.equal(products.length, 2);
  assert.ok(products.some((item) => item.id === 'legacy_new'));
});
