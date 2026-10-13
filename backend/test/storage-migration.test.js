import assert from 'node:assert/strict';
import test from 'node:test';

const values = new Map();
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

const storage = await import('../../js/storage.js');

test('legacy demo records are removed without deleting user records or seeding new examples', async () => {
  values.set('memomi:seeded', 'true');
  values.set('memomi:products', JSON.stringify([
    { id: 'prod_001', name: 'Demo product' },
    { id: 'prod_custom', name: 'My product' },
  ]));
  values.set('memomi:customers', JSON.stringify([{ id: 'cust_001', name: 'Demo customer' }]));
  values.set('memomi:sales', JSON.stringify([{ id: 'sale_001', number: 'Demo order' }]));
  values.set('memomi:financialTransactions', JSON.stringify([{ id: 'fin_001', amount: 99 }]));
  values.set('memomi:settings', JSON.stringify({
    businessName: 'Minha Loja',
    productCategories: ['Papelaria', 'Casa', 'Acessórios'],
  }));

  await storage.initStorage();

  assert.deepEqual(JSON.parse(values.get('memomi:products')), [
    { id: 'prod_custom', name: 'My product' },
  ]);
  assert.deepEqual(JSON.parse(values.get('memomi:customers')), []);
  assert.deepEqual(JSON.parse(values.get('memomi:sales')), []);
  assert.deepEqual(JSON.parse(values.get('memomi:financialTransactions')), []);
  assert.equal(JSON.parse(values.get('memomi:settings')).businessName, undefined);
  assert.deepEqual(JSON.parse(values.get('memomi:settings')).productCategories, []);
  assert.equal(values.has('memomi:seeded'), false);

  values.clear();
  await storage.initStorage();
  assert.equal(values.has('memomi:products'), false);
  assert.equal(values.has('memomi:seeded'), false);
});
