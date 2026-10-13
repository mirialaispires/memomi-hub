import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memomi-nuvemshop-test-'));
process.env.SESSION_SECRET = randomBytes(32).toString('base64');
process.env.DATABASE_PATH = path.join(tempDir, 'nuvemshop-test.sqlite');
process.env.FRONTEND_DIR = path.resolve(backendDir, '..');
process.env.NUVEMSHOP_ACCESS_TOKEN = '';
process.env.NUVEMSHOP_STORE_ID = '12345';
process.env.NUVEMSHOP_SYNC_INTERVAL_MINUTES = '15';

const [{ createApp }, { config }, databaseModule, passwords, scheduler, nuvemshopService] = await Promise.all([
  import('../src/app.js'),
  import('../src/config.js'),
  import('../src/database.js'),
  import('../src/auth/passwords.js'),
  import('../src/nuvemshop/sync-scheduler.js'),
  import('../src/nuvemshop/service.js'),
]);
const { closeDatabase, createUser } = databaseModule;
const { hashPassword } = passwords;
const {
  getNuvemshopSchedulerStatus,
  startNuvemshopSyncScheduler,
  stopNuvemshopSyncScheduler,
} = scheduler;
const { syncAll, waitForSync } = nuvemshopService;
const email = `${randomUUID()}@example.test`;
const password = randomBytes(24).toString('base64url');
const server = createApp().listen(0, '127.0.0.1');
const baseUrl = await new Promise((resolve, reject) => {
  server.once('listening', () => resolve(`http://127.0.0.1:${server.address().port}`));
  server.once('error', reject);
});
const nativeFetch = globalThis.fetch.bind(globalThis);
const accessTokenForTest = randomBytes(32).toString('hex');
let upstreamMode = 'ok';
let productName = 'Product from Nuvemshop';
let retriedCategory = false;
let upstreamRequests = [];

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function product(id, variantId, name) {
  return {
    id,
    name: { pt: name },
    description: { pt: 'Description' },
    categories: [{ id: 501, name: { pt: 'Accessories' } }],
    images: [{ src: `https://example.test/${id}.jpg` }],
    published: true,
    variants: [{
      id: variantId,
      product_id: id,
      price: '29.90',
      promotional_price: '25.00',
      stock_management: true,
      stock: 4,
      sku: `SKU-${variantId}`,
    }],
  };
}

globalThis.fetch = async (input, options = {}) => {
  const url = new URL(input);
  const headers = new Headers(options.headers);
  upstreamRequests.push({
    path: url.pathname,
    auth: headers.get('Authorization'),
    userAgent: headers.get('User-Agent'),
  });
  assert.equal(url.origin, 'https://api.tiendanube.com');
  assert.match(url.pathname, /^\/2025-03\/12345\//);
  if (upstreamMode === 'slow') {
    await new Promise((resolve) => setTimeout(resolve, 75));
  }
  if (upstreamMode === 'invalid') {
    return jsonResponse({ error: accessTokenForTest }, 401);
  }
  if (url.pathname.endsWith('/store')) {
    return jsonResponse({ id: Number(config.nuvemshopStoreId) });
  }
  if (url.pathname.endsWith('/products')) {
    if (upstreamMode === 'deleted') return jsonResponse([product(301, 401, productName)]);
    if (url.searchParams.get('page') === '2') {
      return jsonResponse([product(302, 402, 'Second product')]);
    }
    return jsonResponse(
      [product(301, 401, productName)],
      200,
      { Link: `<${url.origin}${url.pathname}?page=2&per_page=200>; rel="next"` },
    );
  }
  if (url.pathname.endsWith('/categories')) {
    if (upstreamMode === 'deleted') return jsonResponse([]);
    if (!retriedCategory) {
      retriedCategory = true;
      return jsonResponse({ error: 'rate limited' }, 429, { 'Retry-After': '0' });
    }
    return jsonResponse([{ id: 501, name: { pt: 'Accessories' } }]);
  }
  if (url.pathname.endsWith('/customers')) {
    if (upstreamMode === 'deleted') return jsonResponse([]);
    return jsonResponse([{
      id: 601,
      name: 'Ana Customer',
      email: 'ana@example.test',
      phone: '+5511999999999',
    }]);
  }
  if (url.pathname.endsWith('/orders')) {
    if (upstreamMode === 'deleted') return jsonResponse([]);
    return jsonResponse([{
      id: 701,
      number: 100,
      status: 'open',
      payment_status: 'paid',
      created_at: '2026-10-01T12:00:00-03:00',
      contact_email: 'ana@example.test',
      gateway: 'pix',
      customer: { id: 601 },
      subtotal: '25.00',
      total: '25.00',
      products: [{
        product_id: 301,
        variant_id: 401,
        name: 'Product from Nuvemshop',
        quantity: 1,
        price: '25.00',
      }],
    }]);
  }
  throw new Error(`Unexpected mocked request: ${url.pathname}`);
};

before(async () => {
  createUser({
    id: randomUUID(),
    email,
    name: 'Nuvemshop Test Administrator',
    passwordHash: await hashPassword(password),
  });
});

after(async () => {
  globalThis.fetch = nativeFetch;
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

async function signIn() {
  const csrfResponse = await nativeFetch(`${baseUrl}/api/auth/csrf`);
  const initialCookie = csrfResponse.headers.get('set-cookie').split(';', 1)[0];
  const { csrfToken } = await csrfResponse.json();
  const login = await nativeFetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      Cookie: initialCookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';', 1)[0];
  const result = await login.json();
  return { cookie, csrfToken: result.csrfToken };
}

test('Nuvemshop API supports secure status, retrieval, pagination, sync and idempotent upserts', async () => {
  const healthResponse = await nativeFetch(`${baseUrl}/api/health`);
  assert.match(healthResponse.headers.get('content-security-policy'), /img-src 'self' data: https:/);

  const anonymousStatus = await nativeFetch(`${baseUrl}/api/nuvemshop/status`);
  assert.equal(anonymousStatus.status, 401);

  const auth = await signIn();
  const request = (resource, options = {}) => nativeFetch(`${baseUrl}/api/nuvemshop${resource}`, {
    ...options,
    headers: { Cookie: auth.cookie, ...options.headers },
  });

  const missingToken = await request('/status');
  assert.equal((await missingToken.json()).status, 'MISSING_TOKEN');
  const unconfiguredProducts = await request('/products');
  assert.equal(unconfiguredProducts.status, 503);
  assert.match((await unconfiguredProducts.json()).error, /NUVEMSHOP_ACCESS_TOKEN must be configured in backend\/.env/);
  config.nuvemshopAccessToken = accessTokenForTest;

  config.nuvemshopStoreId = '';
  const missingStoreIdResponse = await request('/status');
  assert.equal((await missingStoreIdResponse.json()).status, 'MISSING_STORE_ID');
  config.nuvemshopStoreId = '12345';

  const connectedResponse = await request('/status');
  const connected = await connectedResponse.json();
  assert.equal(connected.status, 'CONNECTED');
  assert.equal(JSON.stringify(connected).includes(accessTokenForTest), false);
  assert.ok(upstreamRequests.some((entry) =>
    entry.auth === `bearer ${accessTokenForTest}` && entry.userAgent === `Memomi Hub (${email})`));

  const productsResponse = await request('/products');
  const products = await productsResponse.json();
  assert.equal(products.count, 2);
  assert.equal(products.data[1].id, 302);
  assert.deepEqual(products.data[0].images, [{ src: 'https://example.test/301.jpg' }]);
  assert.ok(upstreamRequests.some((entry) => entry.path.endsWith('/products')));

  const variantsResponse = await request('/variants');
  assert.equal((await variantsResponse.json()).count, 2);
  const inventoryResponse = await request('/inventory');
  const inventory = await inventoryResponse.json();
  assert.equal(inventory.count, 2);
  assert.equal(inventory.data[0].stock, 4);

  const customersResponse = await request('/customers');
  assert.equal((await customersResponse.json()).count, 1);
  const ordersResponse = await request('/orders');
  assert.equal((await ordersResponse.json()).count, 1);
  const categoriesResponse = await request('/categories');
  assert.equal((await categoriesResponse.json()).count, 1);
  assert.equal(retriedCategory, true, 'a 429 response should be retried');

  const syncStatus = await (await request('/sync/status')).json();
  assert.equal(syncStatus.intervalMinutes, 15);
  assert.equal(syncStatus.isRunning, false);
  assert.equal(syncStatus.enabled, false);

  const blockedSync = await request('/sync', { method: 'POST' });
  assert.equal(blockedSync.status, 403, 'sync must require a CSRF token');
  upstreamMode = 'slow';
  const activeSyncPromise = request('/sync', {
    method: 'POST',
    headers: { 'X-CSRF-Token': auth.csrfToken },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const concurrentSync = await request('/sync', {
    method: 'POST',
    headers: { 'X-CSRF-Token': auth.csrfToken },
  });
  assert.equal(concurrentSync.status, 409);
  assert.equal((await concurrentSync.json()).status, 'SYNC_IN_PROGRESS');
  assert.equal((await activeSyncPromise).status, 200);
  upstreamMode = 'ok';

  for (let attempt = 0; attempt < 2; attempt += 1) {
    productName = attempt ? 'Updated product' : 'Product from Nuvemshop';
    const syncResponse = await request('/sync', {
      method: 'POST',
      headers: { 'X-CSRF-Token': auth.csrfToken },
    });
    assert.equal(syncResponse.status, 200);
    assert.equal((await syncResponse.json()).sync.status, 'completed');
  }

  const statusAfterSync = await (await request('/sync/status')).json();
  assert.equal(statusAfterSync.lastSync.status, 'completed');
  assert.deepEqual(statusAfterSync.counts, {
    products: 2,
    variants: 2,
    customers: 1,
    orders: 1,
    categories: 1,
  });
  const productSnapshot = await (await request('/snapshot?resource=products')).json();
  assert.equal(productSnapshot.products.length, 2);
  assert.equal(productSnapshot.variants.length, 2);
  assert.equal(productSnapshot.products[0].name.pt, 'Updated product');
  assert.deepEqual(productSnapshot.products[0].images, [{ src: 'https://example.test/301.jpg' }]);

  upstreamMode = 'invalid';
  const invalidTokenResponse = await request('/status');
  const invalidToken = await invalidTokenResponse.json();
  assert.equal(invalidToken.status, 'INVALID_TOKEN');
  assert.equal(JSON.stringify(invalidToken).includes(accessTokenForTest), false);
  const invalidProductsResponse = await request('/products');
  assert.equal(invalidProductsResponse.status, 401);
  const invalidProducts = await invalidProductsResponse.json();
  assert.equal(invalidProducts.status, 'INVALID_TOKEN');
  assert.equal(JSON.stringify(invalidProducts).includes(accessTokenForTest), false);

  await assert.rejects(syncAll(email), { code: 'INVALID_TOKEN' });
  const preservedSnapshot = await (await request('/snapshot?resource=products')).json();
  assert.equal(preservedSnapshot.products.length, 2, 'failed API requests must preserve previous data');
  const failedSyncStatus = await (await request('/sync/status')).json();
  assert.equal(failedSyncStatus.lastSync.status, 'failed');
  assert.equal(failedSyncStatus.lastSync.errorCode, 'INVALID_TOKEN');
  assert.ok(failedSyncStatus.lastSuccessfulSync.completedAt);

  upstreamMode = 'deleted';
  assert.equal((await syncAll(email)).status, 'completed');
  const reconciledStatus = await (await request('/sync/status')).json();
  assert.deepEqual(reconciledStatus.counts, {
    products: 1,
    variants: 1,
    customers: 0,
    orders: 0,
    categories: 0,
  });

  upstreamMode = 'slow';
  startNuvemshopSyncScheduler();
  try {
    assert.equal(getNuvemshopSchedulerStatus().enabled, true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await request('/sync/status').then((response) => response.json())).isRunning, true);
    await waitForSync();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const scheduledStatus = getNuvemshopSchedulerStatus();
    assert.equal(scheduledStatus.intervalMinutes, 15);
    assert.ok(scheduledStatus.nextRunAt);
  } finally {
    await stopNuvemshopSyncScheduler();
  }
  assert.equal(getNuvemshopSchedulerStatus().enabled, false);
});
