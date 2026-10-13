import { randomUUID } from 'node:crypto';
import { database } from '../database.js';

const now = () => new Date().toISOString();

function normalizeId(value, label) {
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d+$/.test(String(value))) {
    throw new TypeError(`Resposta Nuvemshop inválida: ${label} ausente ou inválido.`);
  }
  return String(value);
}

const serialize = (value) => JSON.stringify(value);

const upsertProduct = database.prepare(`
  INSERT INTO nuvemshop_products (store_id, product_id, payload, synced_at)
  VALUES (@storeId, @productId, @payload, @syncedAt)
  ON CONFLICT(store_id, product_id) DO UPDATE SET
    payload = excluded.payload, synced_at = excluded.synced_at
`);
const upsertVariant = database.prepare(`
  INSERT INTO nuvemshop_variants
    (store_id, variant_id, product_id, sku, price, stock, stock_management, payload, synced_at)
  VALUES
    (@storeId, @variantId, @productId, @sku, @price, @stock, @stockManagement, @payload, @syncedAt)
  ON CONFLICT(store_id, variant_id) DO UPDATE SET
    product_id = excluded.product_id, sku = excluded.sku, price = excluded.price,
    stock = excluded.stock, stock_management = excluded.stock_management,
    payload = excluded.payload, synced_at = excluded.synced_at
`);
const upsertCustomer = database.prepare(`
  INSERT INTO nuvemshop_customers (store_id, customer_id, payload, synced_at)
  VALUES (@storeId, @customerId, @payload, @syncedAt)
  ON CONFLICT(store_id, customer_id) DO UPDATE SET
    payload = excluded.payload, synced_at = excluded.synced_at
`);
const upsertOrder = database.prepare(`
  INSERT INTO nuvemshop_orders (store_id, order_id, payload, synced_at)
  VALUES (@storeId, @orderId, @payload, @syncedAt)
  ON CONFLICT(store_id, order_id) DO UPDATE SET
    payload = excluded.payload, synced_at = excluded.synced_at
`);
const upsertCategory = database.prepare(`
  INSERT INTO nuvemshop_categories (store_id, category_id, payload, synced_at)
  VALUES (@storeId, @categoryId, @payload, @syncedAt)
  ON CONFLICT(store_id, category_id) DO UPDATE SET
    payload = excluded.payload, synced_at = excluded.synced_at
`);

function productRows(storeId, products, syncedAt) {
  return products.map((product) => {
    if (!product || typeof product !== 'object' || Array.isArray(product)) {
      throw new TypeError('Resposta Nuvemshop inválida: produto inválido.');
    }
    const productId = normalizeId(product.id, 'ID de produto');
    const { variants = [], ...payload } = product;
    if (!Array.isArray(variants)) {
      throw new TypeError('Resposta Nuvemshop inválida: variantes de produto inválidas.');
    }
    return {
      product: { storeId, productId, payload: serialize(payload), syncedAt },
      variants: variants.map((variant) => {
        if (!variant || typeof variant !== 'object' || Array.isArray(variant)) {
          throw new TypeError('Resposta Nuvemshop inválida: variante inválida.');
        }
        const price = variant.price == null ? null : Number(variant.price);
        const stock = variant.stock == null ? null : Number(variant.stock);
        if ((price !== null && !Number.isFinite(price)) || (stock !== null && !Number.isFinite(stock))) {
          throw new TypeError('Resposta Nuvemshop inválida: preço ou estoque de variante inválido.');
        }
        return {
          storeId,
          variantId: normalizeId(variant.id, 'ID de variante'),
          productId,
          sku: typeof variant.sku === 'string' ? variant.sku : null,
          price,
          stock: stock === null ? null : Math.trunc(stock),
          stockManagement: variant.stock_management ? 1 : 0,
          payload: serialize(variant),
          syncedAt,
        };
      }),
    };
  });
}

function genericRows(storeId, records, idField, label, syncedAt) {
  return records.map((record) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new TypeError(`Resposta Nuvemshop inválida: ${label} inválido.`);
    }
    return {
      storeId,
      [idField]: normalizeId(record.id, `ID de ${label}`),
      payload: serialize(record),
      syncedAt,
    };
  });
}

function upsertProductsInTransaction(storeId, products, syncedAt) {
  const rows = productRows(storeId, products, syncedAt);
  for (const { product, variants } of rows) {
    upsertProduct.run(product);
    for (const variant of variants) upsertVariant.run(variant);
  }
  return {
    products: rows.length,
    variants: rows.reduce((count, row) => count + row.variants.length, 0),
  };
}

function deleteMissingRows(table, idColumn, storeId, ids) {
  if (ids.length === 0) {
    database.prepare(`DELETE FROM ${table} WHERE store_id = ?`).run(storeId);
    return;
  }
  const placeholders = ids.map(() => '?').join(', ');
  database.prepare(
    `DELETE FROM ${table} WHERE store_id = ? AND ${idColumn} NOT IN (${placeholders})`,
  ).run(storeId, ...ids);
}

function upsertGenericInTransaction(records, idField, label, statement, storeId, syncedAt) {
  const rows = genericRows(storeId, records, idField, label, syncedAt);
  for (const row of rows) statement.run(row);
  return rows.length;
}

export function saveProducts(storeId, products) {
  return database.transaction(() => upsertProductsInTransaction(storeId, products, now()))();
}

export function saveCustomers(storeId, customers) {
  return database.transaction(() =>
    upsertGenericInTransaction(customers, 'customerId', 'cliente', upsertCustomer, storeId, now()))();
}

export function saveOrders(storeId, orders) {
  return database.transaction(() =>
    upsertGenericInTransaction(orders, 'orderId', 'pedido', upsertOrder, storeId, now()))();
}

export function saveCategories(storeId, categories) {
  return database.transaction(() =>
    upsertGenericInTransaction(categories, 'categoryId', 'categoria', upsertCategory, storeId, now()))();
}

export function saveFullSync(storeId, { products, customers, orders, categories }) {
  const syncedAt = now();
  const productIds = products.map((product) => normalizeId(product?.id, 'ID de produto'));
  const variantIds = products.flatMap((product) => {
    const variants = product?.variants ?? [];
    if (!Array.isArray(variants)) {
      throw new TypeError('Resposta Nuvemshop inválida: variantes de produto inválidas.');
    }
    return variants.map((variant) => normalizeId(variant?.id, 'ID de variante'));
  });
  const customerIds = genericRows(storeId, customers, 'customerId', 'cliente', syncedAt)
    .map((row) => row.customerId);
  const orderIds = genericRows(storeId, orders, 'orderId', 'pedido', syncedAt)
    .map((row) => row.orderId);
  const categoryIds = genericRows(storeId, categories, 'categoryId', 'categoria', syncedAt)
    .map((row) => row.categoryId);

  return database.transaction(() => {
    const counts = {
      ...upsertProductsInTransaction(storeId, products, syncedAt),
      customers: upsertGenericInTransaction(customers, 'customerId', 'cliente', upsertCustomer, storeId, syncedAt),
      orders: upsertGenericInTransaction(orders, 'orderId', 'pedido', upsertOrder, storeId, syncedAt),
      categories: upsertGenericInTransaction(categories, 'categoryId', 'categoria', upsertCategory, storeId, syncedAt),
    };
    deleteMissingRows('nuvemshop_products', 'product_id', storeId, productIds);
    deleteMissingRows('nuvemshop_variants', 'variant_id', storeId, variantIds);
    deleteMissingRows('nuvemshop_customers', 'customer_id', storeId, customerIds);
    deleteMissingRows('nuvemshop_orders', 'order_id', storeId, orderIds);
    deleteMissingRows('nuvemshop_categories', 'category_id', storeId, categoryIds);
    return counts;
  })();
}

function parseRows(rows) {
  return rows.map((row) => JSON.parse(row.payload));
}

export function getSnapshot(storeId, resource = null) {
  if (!storeId) return { products: [], variants: [], customers: [], orders: [], categories: [] };
  const include = new Set(
    resource ? (Array.isArray(resource) ? resource : [resource])
      : ['products', 'variants', 'customers', 'orders', 'categories'],
  );
  const selectPayloads = (table, idColumn) => parseRows(database.prepare(
    `SELECT payload FROM ${table} WHERE store_id = ? ORDER BY ${idColumn}`,
  ).all(storeId));
  return {
    products: include.has('products') ? selectPayloads('nuvemshop_products', 'product_id') : [],
    variants: include.has('variants') ? database.prepare(`
      SELECT product_id AS productId, variant_id AS variantId, sku, price, stock,
        stock_management AS stockManagement, payload
      FROM nuvemshop_variants WHERE store_id = ?
      ORDER BY product_id, variant_id
    `).all(storeId).map((row) => ({
      ...row,
      stockManagement: Boolean(row.stockManagement),
      variant: JSON.parse(row.payload),
    })) : [],
    customers: include.has('customers') ? selectPayloads('nuvemshop_customers', 'customer_id') : [],
    orders: include.has('orders') ? selectPayloads('nuvemshop_orders', 'order_id') : [],
    categories: include.has('categories') ? selectPayloads('nuvemshop_categories', 'category_id') : [],
  };
}

export function createSyncRun(storeId) {
  const syncId = randomUUID();
  const startedAt = now();
  database.prepare(`
    INSERT INTO nuvemshop_sync_runs (sync_id, store_id, status, started_at)
    VALUES (?, ?, 'running', ?)
  `).run(syncId, storeId, startedAt);
  return { syncId, startedAt };
}

export function finishSyncRun(syncId, counts) {
  const completedAt = now();
  database.prepare(`
    UPDATE nuvemshop_sync_runs
    SET status = 'completed', completed_at = ?, counts = ?, error_code = NULL
    WHERE sync_id = ?
  `).run(completedAt, serialize(counts), syncId);
  return { syncId, status: 'completed', completedAt, counts };
}

export function failSyncRun(syncId, errorCode) {
  database.prepare(`
    UPDATE nuvemshop_sync_runs
    SET status = 'failed', completed_at = ?, error_code = ?
    WHERE sync_id = ?
  `).run(now(), errorCode, syncId);
}

export function getLastSync(storeId) {
  if (!storeId) return null;
  const row = database.prepare(`
    SELECT sync_id AS syncId, status, started_at AS startedAt,
      completed_at AS completedAt, counts, error_code AS errorCode
    FROM nuvemshop_sync_runs
    WHERE store_id = ?
    ORDER BY started_at DESC
    LIMIT 1
  `).get(storeId);
  if (!row) return null;
  return {
    ...row,
    counts: JSON.parse(row.counts),
    errorCode: row.errorCode,
    error: row.errorCode
      ? row.errorCode === 'INVALID_TOKEN'
        ? 'Credenciais da Nuvemshop inválidas. Verifique o token de acesso.'
        : row.errorCode === 'MISSING_TOKEN' || row.errorCode === 'MISSING_STORE_ID'
          ? 'Verifique a configuração das credenciais da Nuvemshop.'
          : row.errorCode === 'SERVER_RESTARTED'
            ? 'O servidor reiniciou antes da conclusão da sincronização.'
            : 'Não foi possível atualizar os dados. Uma nova tentativa será feita automaticamente.'
      : null,
  };
}

export function getLastSuccessfulSync(storeId) {
  if (!storeId) return null;
  const row = database.prepare(`
    SELECT sync_id AS syncId, status, started_at AS startedAt,
      completed_at AS completedAt, counts
    FROM nuvemshop_sync_runs
    WHERE store_id = ? AND status = 'completed'
    ORDER BY started_at DESC
    LIMIT 1
  `).get(storeId);
  if (!row) return null;
  return { ...row, counts: JSON.parse(row.counts), error: null };
}

export function markInterruptedSyncRuns() {
  database.prepare(`
    UPDATE nuvemshop_sync_runs
    SET status = 'failed', completed_at = ?, error_code = 'SERVER_RESTARTED'
    WHERE status = 'running'
  `).run(now());
}

export function getInventory(storeId) {
  if (!storeId) return [];
  return database.prepare(`
    SELECT product_id AS productId, variant_id AS variantId, sku, price, stock,
      stock_management AS stockManagement, payload
    FROM nuvemshop_variants
    WHERE store_id = ?
    ORDER BY product_id, variant_id
  `).all(storeId).map((row) => ({
    ...row,
    stockManagement: Boolean(row.stockManagement),
    variant: JSON.parse(row.payload),
  }));
}

export function getCounts(storeId) {
  if (!storeId) return { products: 0, variants: 0, customers: 0, orders: 0, categories: 0 };
  const count = (table) => database.prepare(
    `SELECT COUNT(*) AS count FROM ${table} WHERE store_id = ?`,
  ).get(storeId).count;
  return {
    products: count('nuvemshop_products'),
    variants: count('nuvemshop_variants'),
    customers: count('nuvemshop_customers'),
    orders: count('nuvemshop_orders'),
    categories: count('nuvemshop_categories'),
  };
}
