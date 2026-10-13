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

test('initialization preserves browser data and explicit migration excludes known demo records', async () => {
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
    { id: 'prod_001', name: 'Demo product' },
    { id: 'prod_custom', name: 'My product' },
  ]);
  assert.equal(JSON.parse(values.get('memomi:customers')).length, 1);
  assert.equal(JSON.parse(values.get('memomi:sales')).length, 1);
  assert.equal(JSON.parse(values.get('memomi:financialTransactions')).length, 1);
  assert.equal(JSON.parse(values.get('memomi:settings')).businessName, 'Minha Loja');
  assert.deepEqual(JSON.parse(values.get('memomi:settings')).productCategories, ['Papelaria', 'Casa', 'Acessórios']);
  assert.equal(values.has('memomi:seeded'), true);

  const migration = storage.getLocalMigrationData();
  assert.deepEqual(migration.products, [{ id: 'prod_custom', name: 'My product' }]);
  assert.deepEqual(migration.customers, []);
  assert.deepEqual(JSON.parse(values.get('memomi:products'))[0], { id: 'prod_001', name: 'Demo product' });
});
