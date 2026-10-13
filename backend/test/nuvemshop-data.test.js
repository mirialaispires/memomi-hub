import assert from 'node:assert/strict';
import test from 'node:test';
import { sum } from '../../js/chart-helpers.js';
import { analyzeFinancials } from '../../js/financial-analytics.js';
import { mapCustomers, mapOrders, mapProducts } from '../../js/nuvemshop-data.js';

test('Nuvemshop product mapping keeps real image URLs and leaves absent fields unavailable', () => {
  const [product] = mapProducts({
    categories: [],
    variants: [{
      productId: 10,
      stockManagement: true,
      variant: { id: 20, price: null, stock: null },
    }],
    products: [{
      id: 10,
      name: { pt: 'Produto real' },
      images: [
        { src: 'not-a-url' },
        { src: 'http://cdn.example.test/image.jpg?size=large' },
        { src: 'https://cdn.example.test/second.jpg' },
      ],
    }],
  });

  assert.equal(product.name, 'Produto real');
  assert.equal(product.image, 'https://cdn.example.test/image.jpg?size=large');
  assert.deepEqual(product.images, [
    'https://cdn.example.test/image.jpg?size=large',
    'https://cdn.example.test/second.jpg',
  ]);
  assert.equal(product.price, null);
  assert.equal(product.stock, null);
  assert.equal(product.category, null);
  assert.equal(product.status, null);
});

test('Nuvemshop customer and order mapping does not invent missing values', () => {
  const [customer] = mapCustomers([{ id: 30 }]);
  const [order] = mapOrders([{ id: 40, products: [{}] }], []);

  assert.equal(customer.name, null);
  assert.equal(customer.phone, null);
  assert.equal(customer.email, null);
  assert.equal(Object.hasOwn(customer, 'status'), false);
  assert.equal(order.total, null);
  assert.equal(order.subtotal, null);
  assert.equal(order.discount, null);
  assert.equal(order.date, null);
  assert.equal(order.paymentMethod, null);
  assert.equal(order.status, null);
  assert.equal(order.items[0].name, null);
  assert.equal(order.items[0].quantity, null);
  assert.equal(order.items[0].unitPrice, null);
});

test('Nuvemshop refund states are preserved and excluded from paid revenue', () => {
  const orders = mapOrders([
    { id: 41, total: '90.00', payment_status: 'refunded' },
    { id: 42, total: '60.00', payment_status: 'partially_refunded' },
  ], []);
  const analysis = analyzeFinancials({ sales: orders, now: new Date('2026-10-13T12:00:00') });

  assert.deepEqual(orders.map((order) => order.status), ['refunded', 'partially_refunded']);
  assert.equal(analysis.sources.nuvemshopRevenueCents, 0);
  assert.equal(analysis.sources.paidNuvemshopOrders, 0);
});

test('dashboard sums mark amounts unavailable when source records omit them', () => {
  assert.equal(sum([{ total: null }], 'total'), null);
  assert.equal(sum([], 'total'), 0);
});
