import { Router } from 'express';
import { database } from '../database.js';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrfToken } from '../auth/csrf.js';
import { normalizeTransaction } from '../financial/validation.js';
import { importTransactions, getTransactions } from '../financial/repository.js';
import {
  DATA_COLLECTIONS,
  clearAccountData,
  deleteRecordForUser,
  findNaturalDuplicate,
  findRecordForUser,
  getAccountSettings,
  insertRecordForUser,
  insertRecordsBatch,
  listRecordsForUser,
  recordExists,
  saveAccountSettings,
  saveMigrationResult,
  updateRecordForUser,
} from '../data/repository.js';

export const dataRouter = Router();
dataRouter.use(requireAuth);

class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve()
    .then(() => handler(req, res))
    .catch((error) => {
      if (error instanceof InputError || Number.isInteger(error.status)) {
        return res.status(error.status ?? 400).json({ error: error.message });
      }
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return res.status(409).json({ error: 'Já existe um registro com estes dados.' });
      }
      return next(error);
    });
}

function isInputFailure(error) {
  return error instanceof InputError || error instanceof TypeError;
}

function objectInput(value, label = 'Registro', maxBytes = 1_500_000) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InputError(`${label} inválido.`);
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > maxBytes) {
    throw new InputError(`${label} excede o tamanho permitido.`);
  }
  return value;
}

function validString(value, field, { required = false, max = 200 } = {}) {
  if (required && (typeof value !== 'string' || !value.trim())) {
    throw new InputError(`Informe ${field}.`);
  }
  if (value != null && (typeof value !== 'string' || value.length > max)) {
    throw new InputError(`${field} inválido.`);
  }
}

function validMoney(value, field, { required = false } = {}) {
  if (value == null && !required) return;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0
      || !Number.isSafeInteger(Math.round(value * 100))
      || Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) {
    throw new InputError(`${field} deve ser um valor monetário válido e não negativo.`);
  }
}

function validIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function normalizeRecord(collection, value, { allowId = false } = {}) {
  const input = objectInput(value);
  const allowedFields = {
    products: ['id', 'name', 'description', 'category', 'sku', 'price', 'promoPrice', 'stock', 'minStock', 'weight', 'status', 'image', 'source', 'sourceId', 'externalId', 'createdAt', 'updatedAt'],
    customers: ['id', 'name', 'phone', 'email', 'status', 'source', 'sourceId', 'externalId', 'createdAt', 'updatedAt'],
    sales: ['id', 'number', 'customerId', 'date', 'items', 'subtotal', 'discount', 'total', 'paymentMethod', 'status', 'source', 'sourceId', 'externalId', 'createdAt', 'updatedAt'],
    stockMovements: ['id', 'productId', 'productName', 'type', 'quantity', 'reason', 'date', 'source', 'sourceId', 'externalId', 'createdAt', 'updatedAt'],
  }[collection];
  if (Object.keys(input).some((key) => !allowedFields.includes(key))) {
    throw new InputError('O registro contém campos não permitidos.');
  }
  if (input.source === 'nuvemshop' || input.sourceId?.startsWith?.('nuvemshop:')) {
    throw new InputError('Registros da Nuvemshop não podem ser importados nem alterados por esta API.', 409);
  }
  if (allowId && (typeof input.id !== 'string' || !input.id.trim() || input.id.length > 120)) {
    throw new InputError('O identificador do registro é inválido.');
  }
  if (typeof input.id === 'string' && input.id.startsWith('nuvemshop_')) {
    throw new InputError('IDs reservados para a Nuvemshop não podem ser usados em registros locais.', 409);
  }

  const normalized = { ...input };
  for (const key of ['source', 'sourceId', 'externalId', 'createdAt', 'updatedAt']) delete normalized[key];
  if (!allowId) delete normalized.id;

  if (collection === 'products') {
    validString(input.name, 'o nome do produto', { required: true, max: 160 });
    validString(input.description, 'a descrição do produto', { max: 5000 });
    validString(input.category, 'a categoria', { max: 100 });
    validString(input.sku, 'o SKU', { max: 100 });
    validMoney(input.price, 'O preço', { required: true });
    validMoney(input.promoPrice, 'O preço promocional');
    if (input.weight != null && (typeof input.weight !== 'number' || !Number.isFinite(input.weight) || input.weight < 0)) {
      throw new InputError('O peso do produto é inválido.');
    }
    if (input.image != null && (typeof input.image !== 'string' || input.image.length > 1_400_000
        || !(input.image.startsWith('data:image/jpeg;base64,')
          || /^https:\/\/[^\s]+$/i.test(input.image)))) {
      throw new InputError('A imagem do produto é inválida.');
    }
    for (const key of ['stock', 'minStock']) {
      if (input[key] != null && (!Number.isSafeInteger(input[key]) || input[key] < 0)) {
        throw new InputError(`${key} deve ser um inteiro não negativo.`);
      }
    }
    if (input.status != null && !['active', 'inactive'].includes(input.status)) {
      throw new InputError('O status do produto é inválido.');
    }
  } else if (collection === 'customers') {
    validString(input.name, 'o nome do cliente', { required: true, max: 160 });
    validString(input.email, 'o e-mail', { max: 254 });
    validString(input.phone, 'o telefone', { max: 60 });
    if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email)) {
      throw new InputError('O e-mail do cliente é inválido.');
    }
    if (input.status != null && !['active', 'inactive'].includes(input.status)) {
      throw new InputError('O status do cliente é inválido.');
    }
  } else if (collection === 'sales') {
    validString(input.number, 'o número do pedido', { required: true, max: 60 });
    if (!validIsoDate(input.date)) {
      throw new InputError('A data da venda é inválida.');
    }
    if (!Array.isArray(input.items) || input.items.length > 100) {
      throw new InputError('Os itens da venda são inválidos.');
    }
    for (const item of input.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)
          || typeof item.productId !== 'string' || !item.productId.trim()
          || !Number.isSafeInteger(item.quantity) || item.quantity < 1) {
        throw new InputError('Um item da venda é inválido.');
      }
      validString(item.name, 'o nome do produto vendido', { max: 160 });
      validMoney(item.unitPrice, 'O preço unitário', { required: true });
    }
    if (input.customerId != null && typeof input.customerId !== 'string') {
      throw new InputError('O cliente da venda é inválido.');
    }
    if (input.customerId?.startsWith('nuvemshop_')
        || input.items.some((item) => item.productId.startsWith('nuvemshop_'))) {
      throw new InputError('Vendas vinculadas à Nuvemshop não podem ser importadas como vendas locais.', 409);
    }
    validMoney(input.subtotal, 'O subtotal', { required: true });
    validMoney(input.discount, 'O desconto', { required: true });
    validMoney(input.total, 'O total', { required: true });
    if (input.discount > input.subtotal || input.total > input.subtotal
        || Math.round((input.subtotal - input.discount) * 100) !== Math.round(input.total * 100)) {
      throw new InputError('Os valores da venda não correspondem ao subtotal e desconto.');
    }
    if (input.status != null && !['pending', 'processing', 'paid', 'cancelled'].includes(input.status)) {
      throw new InputError('O status da venda é inválido.');
    }
    if (input.paymentMethod != null && !['pix', 'card', 'cash', 'other'].includes(input.paymentMethod)) {
      throw new InputError('A forma de pagamento da venda é inválida.');
    }
  } else if (collection === 'stockMovements') {
    validString(input.productId, 'o produto', { required: true, max: 120 });
    if (input.productId.startsWith('nuvemshop_')) {
      throw new InputError('Movimentações da Nuvemshop não podem ser importadas como estoque local.', 409);
    }
    validString(input.productName, 'o nome do produto', { max: 160 });
    validString(input.reason, 'o motivo', { required: true, max: 200 });
    if (!['in', 'out', 'adjust'].includes(input.type)
        || !Number.isSafeInteger(input.quantity)) {
      throw new InputError('A movimentação de estoque é inválida.');
    }
    if (input.date != null && !validIsoDate(input.date)) {
      throw new InputError('A data da movimentação é inválida.');
    }
  }
  return normalized;
}

function normalizeSettings(value) {
  const settings = objectInput(value, 'Configurações');
  const allowed = new Set([
    'profile', 'businessName', 'document', 'phone', 'email', 'address', 'logo',
    'theme', 'notifications', 'productCategories', 'financialCategories', 'dismissedImportedSales',
  ]);
  if (Object.keys(settings).some((key) => !allowed.has(key))) {
    throw new InputError('As configurações contêm campos não permitidos.');
  }
  if (settings.profile != null) {
    const profile = objectInput(settings.profile, 'Perfil');
    if (Object.keys(profile).some((key) => !['name', 'email'].includes(key))
        || (profile.name != null && (typeof profile.name !== 'string' || profile.name.length > 160))
        || (profile.email != null && (typeof profile.email !== 'string' || profile.email.length > 254))) {
      throw new InputError('O perfil das configurações é inválido.');
    }
  }
  if (settings.theme != null) {
    const theme = objectInput(settings.theme, 'Tema');
    if (Object.keys(theme).some((key) => !['primary', 'secondary'].includes(key))
        || Object.values(theme).some((color) => typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color))) {
      throw new InputError('O tema das configurações é inválido.');
    }
  }
  if (settings.notifications != null) {
    const notifications = objectInput(settings.notifications, 'Notificações');
    if (Object.keys(notifications).some((key) => !['lowStock', 'pendingSales', 'pendingBills'].includes(key))
        || Object.values(notifications).some((enabled) => typeof enabled !== 'boolean')) {
      throw new InputError('As notificações das configurações são inválidas.');
    }
  }
  for (const key of ['businessName', 'document', 'phone', 'email', 'address']) {
    if (settings[key] != null && (typeof settings[key] !== 'string' || settings[key].length > 500)) {
      throw new InputError(`A configuração ${key} é inválida.`);
    }
  }
  if (settings.logo != null
      && (typeof settings.logo !== 'string' || settings.logo.length > 400_000
        || !/^data:image\/(?:jpeg|png|webp);base64,/.test(settings.logo))) {
    throw new InputError('O logo das configurações é inválido.');
  }
  if (settings.dismissedImportedSales != null
      && (!Array.isArray(settings.dismissedImportedSales) || settings.dismissedImportedSales.length > 1000
        || settings.dismissedImportedSales.some((id) => typeof id !== 'string' || id.length > 120))) {
    throw new InputError('A lista de pedidos ocultos é inválida.');
  }
  if (settings.productCategories != null
      && (!Array.isArray(settings.productCategories) || settings.productCategories.length > 200
        || settings.productCategories.some((item) => typeof item !== 'string' || item.length > 100))) {
    throw new InputError('As categorias de produtos são inválidas.');
  }
  if (settings.financialCategories != null) {
    const categories = objectInput(settings.financialCategories, 'Categorias financeiras');
    for (const type of ['income', 'expense']) {
      if (categories[type] != null
          && (!Array.isArray(categories[type]) || categories[type].length > 200
            || categories[type].some((item) => typeof item !== 'string' || item.length > 100))) {
        throw new InputError('As categorias financeiras são inválidas.');
      }
    }
    if (Object.keys(categories).some((key) => !['income', 'expense'].includes(key))) {
      throw new InputError('As categorias financeiras são inválidas.');
    }
  }
  return settings;
}

function duplicateFor(userId, collection, item) {
  if (item.id && recordExists(userId, collection, item.id)) {
    return { type: 'id', record: findRecordForUser(userId, collection, item.id) };
  }
  const natural = findNaturalDuplicate(userId, collection, item);
  return natural ? { type: 'natural-key', record: natural } : null;
}

function naturalKey(collection, item) {
  const field = collection === 'products' ? 'sku'
    : collection === 'customers' ? 'email'
      : collection === 'sales' ? 'number' : null;
  return field && typeof item[field] === 'string' && item[field].trim()
    ? item[field].trim().toLocaleLowerCase()
    : '';
}

function getMigrationInput(body) {
  const input = objectInput(body, 'Dados de migração', 11_000_000);
  const collections = {};
  for (const collection of [...DATA_COLLECTIONS, 'financialTransactions']) {
    const records = input[collection] ?? [];
    if (!Array.isArray(records) || records.length > 10_000) {
      throw new InputError(`A lista ${collection} deve conter até 10000 registros.`);
    }
    collections[collection] = records;
  }
  const settings = normalizeSettings(input.settings ?? {});
  return { collections, settings };
}

function previewMigration(userId, input) {
  const preview = {};
  for (const collection of DATA_COLLECTIONS) {
    const records = input.collections[collection];
    const seen = new Set();
    const seenNatural = new Set();
    const existing = listRecordsForUser(userId, collection);
    const existingIds = new Set(existing.map((item) => item.id));
    const field = collection === 'products' ? 'sku'
      : collection === 'customers' ? 'email'
        : collection === 'sales' ? 'number' : null;
    const existingNatural = new Set(existing.map((item) => naturalKey(collection, item)).filter(Boolean));
    const entries = records.map((record) => {
      try {
        const item = normalizeRecord(collection, record, { allowId: true });
        if (item.id && seen.has(item.id)) return { id: item.id, status: 'duplicate-in-file' };
        if (item.id) seen.add(item.id);
        const itemNaturalKey = naturalKey(collection, item);
        if (itemNaturalKey && seenNatural.has(itemNaturalKey)) {
          return { id: item.id ?? null, status: 'duplicate-in-file', reason: 'natural-key' };
        }
        if (itemNaturalKey) seenNatural.add(itemNaturalKey);
        const idDuplicate = existingIds.has(item.id);
        const naturalDuplicate = itemNaturalKey && existingNatural.has(itemNaturalKey);
        return {
          id: item.id ?? null,
          status: idDuplicate || naturalDuplicate ? 'duplicate' : 'ready',
          reason: idDuplicate ? 'id' : naturalDuplicate ? (field === 'sku' ? 'sku' : field === 'email' ? 'email' : 'number') : undefined,
        };
      } catch (error) {
        if (!isInputFailure(error)) throw error;
        return { id: typeof record?.id === 'string' ? record.id : null, status: 'invalid', error: error.message };
      }
    });
    preview[collection] = {
      total: records.length,
      importable: entries.filter((item) => item.status === 'ready').length,
      duplicates: entries.filter((item) => item.status === 'duplicate' || item.status === 'duplicate-in-file').length,
      invalid: entries.filter((item) => item.status === 'invalid').length,
      entries: entries.slice(0, 100),
    };
  }
  const financial = input.collections.financialTransactions;
  const existingFinance = new Map(getTransactions(userId).map((item) => [item.id, item]));
  const linkedOrders = new Set(getTransactions(userId).map((item) => item.linkedOrderId).filter(Boolean));
  const seenFinanceIds = new Set();
  const financeEntries = financial.map((record) => {
    try {
      const item = normalizeTransaction(record, { allowId: true, requireId: true });
      const existing = existingFinance.get(item.id);
      if (seenFinanceIds.has(item.id)) return { id: item.id, status: 'duplicate-in-file' };
      seenFinanceIds.add(item.id);
      if (item.linkedOrderId && linkedOrders.has(item.linkedOrderId)) {
        return { id: item.id, status: 'duplicate', reason: 'linked-order' };
      }
      if (item.linkedOrderId) linkedOrders.add(item.linkedOrderId);
      return { id: item.id, status: existing ? 'duplicate' : 'ready' };
    } catch (error) {
      if (!isInputFailure(error)) throw error;
      return { id: record?.id ?? null, status: 'invalid', error: error.message };
    }
  });
  preview.financialTransactions = {
    total: financial.length,
    importable: financeEntries.filter((item) => item.status === 'ready').length,
    duplicates: financeEntries.filter((item) => item.status === 'duplicate' || item.status === 'duplicate-in-file').length,
    invalid: financeEntries.filter((item) => item.status === 'invalid').length,
    entries: financeEntries.slice(0, 100),
  };
  const currentSettings = getAccountSettings(userId);
  preview.settings = {
    status: Object.keys(input.settings).length === 0 ? 'empty'
      : Object.keys(currentSettings).length ? 'conflict' : 'ready',
    keys: Object.keys(input.settings),
  };
  return preview;
}

dataRouter.get('/settings', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ data: getAccountSettings(req.authUser.id) });
});

dataRouter.put('/settings', requireCsrfToken, asyncRoute((req, res) => {
  const settings = normalizeSettings(req.body);
  res.set('Cache-Control', 'no-store');
  return res.json({ data: saveAccountSettings(req.authUser.id, settings) });
}));

dataRouter.get('/:collection', asyncRoute((req, res) => {
  if (!DATA_COLLECTIONS.includes(req.params.collection)) throw new InputError('Coleção não encontrada.', 404);
  res.set('Cache-Control', 'no-store');
  return res.json({ data: listRecordsForUser(req.authUser.id, req.params.collection) });
}));

dataRouter.post('/migration/preview', asyncRoute((req, res) => {
  const input = getMigrationInput(req.body);
  res.set('Cache-Control', 'no-store');
  return res.json({ data: previewMigration(req.authUser.id, input) });
}));

dataRouter.post('/migration/import', requireCsrfToken, asyncRoute((req, res) => {
  const input = getMigrationInput(req.body);
  const userId = req.authUser.id;
  const preview = previewMigration(userId, input);
  const imported = {};
  const skipped = {};
  const run = database.transaction(() => {
    for (const collection of DATA_COLLECTIONS) {
      imported[collection] = 0;
      skipped[collection] = 0;
      const rows = listRecordsForUser(userId, collection);
      const seen = new Set(rows.map((item) => item.id));
      const fieldRows = new Set(rows.map((item) => naturalKey(collection, item)).filter(Boolean));
      for (const raw of input.collections[collection]) {
        try {
          const item = normalizeRecord(collection, raw, { allowId: true });
          const key = naturalKey(collection, item);
          if (seen.has(item.id) || (key && fieldRows.has(key))) {
            skipped[collection] += 1;
            continue;
          }
          seen.add(item.id);
          if (key) fieldRows.add(key);
          insertRecordForUser(userId, collection, item);
          imported[collection] += 1;
        } catch (error) {
          if (!isInputFailure(error) && error.code !== 'SQLITE_CONSTRAINT_UNIQUE') throw error;
          skipped[collection] += 1;
        }
      }
    }

    const transactions = [];
    const existingItems = getTransactions(userId);
    const existingIds = new Set(existingItems.map((item) => item.id));
    const existingLinks = new Set(existingItems.map((item) => item.linkedOrderId).filter(Boolean));
    for (const record of input.collections.financialTransactions) {
      try {
        const item = normalizeTransaction(record, { allowId: true, requireId: true });
        if (existingIds.has(item.id) || (item.linkedOrderId && existingLinks.has(item.linkedOrderId))) {
          skipped.financialTransactions = (skipped.financialTransactions ?? 0) + 1;
        } else {
          existingIds.add(item.id);
          if (item.linkedOrderId) existingLinks.add(item.linkedOrderId);
          transactions.push(item);
        }
      } catch (error) {
        if (!isInputFailure(error)) throw error;
        skipped.financialTransactions = (skipped.financialTransactions ?? 0) + 1;
      }
    }
    imported.financialTransactions = importTransactions(userId, transactions).length;
    skipped.financialTransactions ??= 0;
    if (Object.keys(input.settings).length && !Object.keys(getAccountSettings(userId)).length) {
      saveAccountSettings(userId, input.settings);
      imported.settings = 1;
    } else {
      imported.settings = 0;
      skipped.settings = Object.keys(input.settings).length ? 1 : 0;
    }
    saveMigrationResult(userId, { imported, skipped, preview });
  });
  run();
  res.set('Cache-Control', 'no-store');
  return res.json({ data: { imported, skipped, preview } });
}));

dataRouter.post('/reset', requireCsrfToken, asyncRoute((req, res) => {
  if (req.body?.confirm !== true) throw new InputError('Confirme a remoção dos dados da conta.');
  clearAccountData(req.authUser.id);
  return res.status(204).end();
}));

dataRouter.post('/stock-movements', requireCsrfToken, asyncRoute((req, res) => {
  const input = objectInput(req.body);
  const { productId, type, quantity, reason, date } = input;
  validString(productId, 'o produto', { required: true, max: 120 });
  validString(reason, 'o motivo', { required: true, max: 200 });
  if (!['in', 'out', 'adjust'].includes(type) || !Number.isSafeInteger(quantity) || quantity < 0
      || (type !== 'adjust' && quantity < 1)) {
    throw new InputError('A movimentação de estoque é inválida.');
  }
  if (date != null && !validIsoDate(date)) throw new InputError('A data da movimentação é inválida.');
  const product = findRecordForUser(req.authUser.id, 'products', productId);
  if (!product) throw new InputError('Produto local não encontrado.', 404);
  if (!Number.isSafeInteger(product.stock) || product.stock < 0) throw new InputError('O estoque atual do produto é inválido.');
  const newStock = type === 'in' ? product.stock + quantity
    : type === 'out' ? product.stock - quantity : quantity;
  if (!Number.isSafeInteger(newStock) || newStock < 0) throw new InputError('Estoque insuficiente ou fora do limite permitido.', 409);
  const movementQuantity = type === 'adjust' ? newStock - product.stock : quantity;
  const run = database.transaction(() => {
    updateRecordForUser(req.authUser.id, 'products', productId, { ...product, stock: newStock });
    return insertRecordForUser(req.authUser.id, 'stockMovements', {
      productId, productName: product.name, type, quantity: movementQuantity, reason,
      date: typeof date === 'string' ? date : new Date().toISOString().slice(0, 10),
    });
  });
  res.set('Cache-Control', 'no-store');
  return res.status(201).json({ data: run() });
}));

dataRouter.post('/sales', requireCsrfToken, asyncRoute((req, res) => {
  const input = objectInput(req.body, 'Venda');
  validString(input.number, 'o número do pedido', { required: true, max: 60 });
  if (!Array.isArray(input.items) || input.items.length === 0 || input.items.length > 100) {
    throw new InputError('Adicione ao menos um produto à venda.');
  }
  if (input.discount != null) validMoney(input.discount, 'O desconto');
  if (!['pending', 'processing', 'paid'].includes(input.status)
      || !['pix', 'card', 'cash', 'other'].includes(input.paymentMethod)) {
    throw new InputError('O status ou a forma de pagamento da venda é inválido.');
  }
  const date = input.date ?? new Date().toISOString().slice(0, 10);
  if (!validIsoDate(date)) throw new InputError('A data da venda é inválida.');
  if (input.customerId && !findRecordForUser(req.authUser.id, 'customers', input.customerId)) {
    throw new InputError('O cliente selecionado não existe nesta conta.', 404);
  }
  const duplicate = findNaturalDuplicate(req.authUser.id, 'sales', input);
  if (duplicate) throw new InputError('Já existe uma venda com este número.', 409);

  const run = database.transaction(() => {
    const consolidated = new Map();
    for (const line of input.items) {
      if (!line || typeof line.productId !== 'string' || !Number.isSafeInteger(line.quantity) || line.quantity < 1) {
        throw new InputError('Um item da venda é inválido.');
      }
      consolidated.set(line.productId, (consolidated.get(line.productId) ?? 0) + line.quantity);
    }
    const lines = [];
    let subtotalCents = 0;
    for (const [productId, quantity] of consolidated) {
      const product = findRecordForUser(req.authUser.id, 'products', productId);
      if (!product || product.status === 'inactive') throw new InputError('Um produto da venda não está disponível.', 409);
      if (!Number.isSafeInteger(product.stock) || product.stock < quantity) {
        throw new InputError(`Estoque insuficiente para "${product.name}".`, 409);
      }
      const unitPrice = product.promoPrice ?? product.price;
      const unitPriceCents = Math.round(unitPrice * 100);
      if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0) throw new InputError('Preço do produto inválido.');
      const lineCents = unitPriceCents * quantity;
      if (!Number.isSafeInteger(lineCents) || !Number.isSafeInteger(subtotalCents + lineCents)) {
        throw new InputError('O valor da venda excede o limite permitido.');
      }
      subtotalCents += lineCents;
      lines.push({ product, productId, quantity, unitPrice: unitPriceCents / 100 });
    }
    const discountCents = input.discount == null ? 0 : Math.round(Number(input.discount) * 100);
    if (!Number.isSafeInteger(discountCents) || discountCents < 0 || discountCents > subtotalCents) {
      throw new InputError('O desconto da venda é inválido.');
    }
    const sale = insertRecordForUser(req.authUser.id, 'sales', {
      number: input.number.trim(), customerId: input.customerId || null, date,
      items: lines.map(({ product, productId, quantity, unitPrice }) => ({
        productId, name: product.name, quantity, unitPrice,
      })),
      subtotal: subtotalCents / 100, discount: discountCents / 100,
      total: (subtotalCents - discountCents) / 100,
      paymentMethod: input.paymentMethod, status: input.status,
    });
    for (const { product, productId, quantity } of lines) {
      updateRecordForUser(req.authUser.id, 'products', productId, { ...product, stock: product.stock - quantity });
      insertRecordForUser(req.authUser.id, 'stockMovements', {
        productId, productName: product.name, type: 'out', quantity,
        reason: `Venda ${sale.number}`, date,
      });
    }
    return sale;
  });
  res.set('Cache-Control', 'no-store');
  return res.status(201).json({ data: run() });
}));

function changeSaleStatus(userId, id, status) {
  return database.transaction(() => {
    const sale = findRecordForUser(userId, 'sales', id);
    if (!sale) throw new InputError('Venda não encontrada.', 404);
    if (status === 'paid' || status === 'processing') {
      if (!['pending', 'processing'].includes(sale.status)) throw new InputError('O status da venda não pode ser alterado.', 409);
      return updateRecordForUser(userId, 'sales', id, { ...sale, status });
    }
    if (sale.status === 'cancelled') throw new InputError('A venda já foi cancelada.', 409);
    for (const item of sale.items ?? []) {
      const product = item.productId ? findRecordForUser(userId, 'products', item.productId) : null;
      if (!product || !Number.isSafeInteger(item.quantity) || item.quantity < 1) continue;
      const returnedStock = product.stock + item.quantity;
      if (!Number.isSafeInteger(returnedStock)) throw new InputError('O estoque excede o limite permitido.', 409);
      updateRecordForUser(userId, 'products', product.id, { ...product, stock: returnedStock });
      insertRecordForUser(userId, 'stockMovements', {
        productId: product.id, productName: product.name, type: 'in', quantity: item.quantity,
        reason: `Cancelamento ${sale.number}`, date: new Date().toISOString().slice(0, 10),
      });
    }
    return updateRecordForUser(userId, 'sales', id, { ...sale, status: 'cancelled' });
  })();
}

dataRouter.post('/sales/:id/cancel', requireCsrfToken, asyncRoute((req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ data: changeSaleStatus(req.authUser.id, req.params.id, 'cancelled') });
}));

dataRouter.post('/sales/:id/pay', requireCsrfToken, asyncRoute((req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ data: changeSaleStatus(req.authUser.id, req.params.id, 'paid') });
}));

dataRouter.post('/:collection', requireCsrfToken, asyncRoute((req, res) => {
  const { collection } = req.params;
  if (!DATA_COLLECTIONS.includes(collection)) throw new InputError('Coleção não encontrada.', 404);
  if (collection === 'stockMovements') throw new InputError('Use a operação de estoque para manter o saldo consistente.', 405);
  if (collection === 'sales') throw new InputError('Use a operação de venda para manter o estoque consistente.', 405);
  const item = normalizeRecord(collection, req.body);
  const duplicate = findNaturalDuplicate(req.authUser.id, collection, item);
  if (duplicate) throw new InputError('Já existe um cadastro com estes dados.', 409);
  res.set('Cache-Control', 'no-store');
  return res.status(201).json({ data: insertRecordForUser(req.authUser.id, collection, item) });
}));

dataRouter.patch('/:collection/:id', requireCsrfToken, asyncRoute((req, res) => {
  const { collection, id } = req.params;
  if (!DATA_COLLECTIONS.includes(collection) || collection === 'stockMovements') {
    throw new InputError('Registro não encontrado.', 404);
  }
  if (collection === 'sales') {
    const keys = Object.keys(req.body ?? {});
    if (keys.length !== 1 || keys[0] !== 'status' || !['paid', 'processing'].includes(req.body.status)) {
      throw new InputError('Para alterar uma venda, use a ação correspondente.', 405);
    }
    return res.json({ data: changeSaleStatus(req.authUser.id, id, req.body.status) });
  }
  const current = findRecordForUser(req.authUser.id, collection, id);
  if (!current) throw new InputError('Registro não encontrado.', 404);
  const item = normalizeRecord(collection, { ...current, ...objectInput(req.body), id }, { allowId: true });
  const duplicate = findNaturalDuplicate(req.authUser.id, collection, item);
  if (duplicate && duplicate.id !== id) throw new InputError('Já existe um cadastro com estes dados.', 409);
  res.set('Cache-Control', 'no-store');
  return res.json({ data: updateRecordForUser(req.authUser.id, collection, id, item) });
}));

dataRouter.delete('/:collection/:id', requireCsrfToken, asyncRoute((req, res) => {
  const { collection, id } = req.params;
  if (!DATA_COLLECTIONS.includes(collection) || collection === 'stockMovements') {
    throw new InputError('Registro não encontrado.', 404);
  }
  if (collection === 'sales') {
    const sale = findRecordForUser(req.authUser.id, 'sales', id);
    if (!sale) throw new InputError('Venda não encontrada.', 404);
    if (sale.status !== 'pending') throw new InputError('Somente vendas pendentes podem ser excluídas.', 409);
    const run = database.transaction(() => {
      for (const item of sale.items ?? []) {
        const product = item.productId ? findRecordForUser(req.authUser.id, 'products', item.productId) : null;
        if (!product || !Number.isSafeInteger(item.quantity) || item.quantity < 1) continue;
        const returnedStock = product.stock + item.quantity;
        if (!Number.isSafeInteger(returnedStock)) throw new InputError('O estoque excede o limite permitido.', 409);
        updateRecordForUser(req.authUser.id, 'products', product.id, { ...product, stock: returnedStock });
        insertRecordForUser(req.authUser.id, 'stockMovements', {
          productId: product.id, productName: product.name, type: 'in', quantity: item.quantity,
          reason: `Exclusão da venda ${sale.number}`, date: new Date().toISOString().slice(0, 10),
        });
      }
      deleteRecordForUser(req.authUser.id, 'sales', id);
    });
    run();
  } else if (!deleteRecordForUser(req.authUser.id, collection, id)) {
    throw new InputError('Registro não encontrado.', 404);
  }
  return res.status(204).end();
}));
