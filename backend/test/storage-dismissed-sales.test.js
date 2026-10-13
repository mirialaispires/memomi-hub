import assert from 'node:assert/strict';
import test from 'node:test';

const values = new Map();
let savedSettings = {};
globalThis.localStorage = {
  getItem(key) {
    return values.has(key) ? values.get(key) : null;
  },
  setItem(key, value) {
    values.set(key, String(value));
  },
  removeItem(key) {
    values.delete(key);
  },
};
globalThis.document = { addEventListener() {} };
globalThis.fetch = async (url, options = {}) => {
  const path = String(url);
  let data;
  if (path.startsWith('/api/nuvemshop/snapshot')) {
    data = {
      orders: [
        { id: 12, number: 12, payment_status: 'pending', products: [] },
        { id: 13, number: 13, payment_status: 'paid', products: [] },
      ],
      customers: [],
    };
  } else if (path === '/api/data/sales') data = { data: [] };
  else if (path === '/api/data/settings') {
    if (options.method === 'PUT') savedSettings = JSON.parse(options.body);
    data = { data: savedSettings };
  } else if (path === '/api/auth/csrf') data = { csrfToken: 'test-csrf-token' };
  else data = {};
  return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const storage = await import('../../js/storage.js');

test('dismissing a pending Nuvemshop sale hides it without deleting the source order', async () => {
  const sales = await storage.getAll('sales');
  const pendingSale = sales.find((sale) => sale.externalId === '12');

  await storage.dismissImportedPendingSale(pendingSale.id);

  const visibleSales = await storage.getAll('sales');
  assert.equal(visibleSales.some((sale) => sale.id === pendingSale.id), false);
  assert.equal(visibleSales.some((sale) => sale.externalId === '13'), true);
  assert.deepEqual(savedSettings.dismissedImportedSales, [pendingSale.id]);
});

test('only pending Nuvemshop sales can be dismissed from the local list', async () => {
  const paidSale = (await storage.getAll('sales')).find((sale) => sale.externalId === '13');

  await assert.rejects(
    storage.dismissImportedPendingSale(paidSale.id),
    /Somente vendas pendentes importadas/,
  );
});
