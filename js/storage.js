/* ==========================================================
   storage.js — camada de persistência
   localStorage is read only by the explicit legacy migration and backup flow.
   Operational records are stored in the authenticated SQLite API.
   ========================================================== */

import { getImportedRecords, invalidateImportedRecords } from './nuvemshop-data.js';

const KEY_PREFIX = 'memomi:';
const DISMISSED_IMPORTED_SALES_KEY = 'dismissedImportedSales';

// Listas de registros e o prefixo usado nos IDs de cada uma
const COLLECTIONS = {
  products: 'prod',
  customers: 'cust',
  sales: 'sale',
  financialTransactions: 'fin',
  stockMovements: 'mov',
};

const LEGACY_DEMO_IDS = {
  products: new Set(Array.from({ length: 10 }, (_, index) => `prod_${String(index + 1).padStart(3, '0')}`)),
  customers: new Set(Array.from({ length: 8 }, (_, index) => `cust_${String(index + 1).padStart(3, '0')}`)),
  sales: new Set(Array.from({ length: 15 }, (_, index) => `sale_${String(index + 1).padStart(3, '0')}`)),
  financialTransactions: new Set(Array.from({ length: 10 }, (_, index) => `fin_${String(index + 1).padStart(3, '0')}`)),
};

/* ---------- Funções internas (não exportadas) ---------- */

function readLegacyKey(key, fallback) {
  const raw = localStorage.getItem(KEY_PREFIX + key);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`Os dados antigos de "${key}" estão inválidos; nenhum dado foi importado.`);
  }
}

function assertCollection(name) {
  if (!COLLECTIONS[name]) {
    throw new Error(`Coleção desconhecida: "${name}"`);
  }
}

async function apiRequest(path, options = {}) {
  const headers = { Accept: 'application/json', ...options.headers };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.method && options.method !== 'GET') {
    const csrfResponse = await fetch('/api/auth/csrf', { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!csrfResponse.ok) throw new Error('Sua sessão expirou. Entre novamente para acessar os dados.');
    const csrf = await csrfResponse.json();
    if (typeof csrf.csrfToken !== 'string' || !csrf.csrfToken) {
      throw new Error('Não foi possível validar a solicitação.');
    }
    headers['X-CSRF-Token'] = csrf.csrfToken;
  }

  const response = await fetch(path, { ...options, headers, cache: 'no-store' });
  if (response.status === 204) return null;
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) throw new Error('Sua sessão expirou. Entre novamente para acessar os dados.');
    throw new Error(result?.error ?? 'Não foi possível acessar os dados.');
  }
  return result;
}

async function getFinancialTransactions() {
  const result = await apiRequest('/api/financial/transactions');
  if (!Array.isArray(result?.data)) throw new Error('O servidor retornou lançamentos financeiros inválidos.');
  return result.data;
}

export async function getFinancialSettings() {
  const result = await apiRequest('/api/financial/settings');
  if (!result?.data || typeof result.data !== 'object') {
    throw new Error('O servidor retornou configurações financeiras inválidas.');
  }
  return result.data;
}

export async function saveFinancialCashBalance(cashBalance) {
  const result = await apiRequest('/api/financial/settings/cash-balance', {
    method: 'PUT',
    body: JSON.stringify({ cashBalance }),
  });
  if (!result?.data || typeof result.data !== 'object') {
    throw new Error('O servidor não confirmou o saldo disponível.');
  }
  return result.data;
}

export async function getFinancialAnalysis(period = '') {
  const suffix = period ? `?period=${encodeURIComponent(period)}` : '';
  const result = await apiRequest(`/api/financial/analysis${suffix}`);
  if (!result?.data || typeof result.data !== 'object') {
    throw new Error('O servidor retornou uma análise financeira inválida.');
  }
  return result.data;
}

/* ---------- Inicialização ---------- */

export async function initStorage() {
  // Legacy browser data is kept intact until the user reviews and confirms migration.
}

export async function resetAccountData() {
  await apiRequest('/api/data/reset', { method: 'POST', body: JSON.stringify({ confirm: true }) });
}

/* ---------- Registros (produtos, clientes, vendas...) ---------- */

// Lista todos os registros. Ex.: await getAll('products')
export async function getAll(collection) {
  assertCollection(collection);
  if (collection === 'financialTransactions') return getFinancialTransactions();
  const result = await apiRequest(`/api/data/${collection}`);
  if (!Array.isArray(result?.data)) throw new Error('O servidor retornou uma lista inválida.');
  const localRecords = result.data;
  const dismissedIds = collection === 'sales'
    ? new Set((await getSettings()).dismissedImportedSales ?? [])
    : new Set();
  const importedRecords = (await getImportedRecords(collection))
    .filter((record) => !dismissedIds.has(record.id));
  if (importedRecords.length === 0) return localRecords;
  const recordsById = new Map(localRecords.map((record) => [record.id, record]));
  importedRecords.forEach((record) => recordsById.set(record.id, record));
  return [...recordsById.values()].filter((record) => !dismissedIds.has(record.id));
}

// Busca um registro pelo id. Devolve null se não existir.
export async function getById(collection, id) {
  const items = await getAll(collection);
  return items.find((item) => item.id === id) ?? null;
}

// Cria um registro novo (o id e a data de criação são gerados aqui).
export async function create(collection, data) {
  assertCollection(collection);
  if (collection === 'financialTransactions') {
    const result = await apiRequest('/api/financial/transactions', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    if (!result?.data) throw new Error('O servidor não retornou o lançamento financeiro salvo.');
    return result.data;
  }
  if (collection === 'sales') return createSale(data);
  if (collection === 'stockMovements') throw new Error('Use a movimentação de estoque para manter o saldo consistente.');
  const result = await apiRequest(`/api/data/${collection}`, {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if (!result?.data) throw new Error('O servidor não retornou o registro salvo.');
  return result.data;
}

// Atualiza apenas os campos informados.
export async function update(collection, id, changes) {
  assertCollection(collection);
  if (collection === 'financialTransactions') {
    const current = (await getAll(collection)).find((item) => item.id === id);
    if (!current) throw new Error(`Registro não encontrado: ${id}`);
    const result = await apiRequest(`/api/financial/transactions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...current, ...changes, id }),
    });
    if (!result?.data) throw new Error('O servidor não retornou o lançamento financeiro atualizado.');
    return result.data;
  }
  const path = collection === 'sales' && changes.status === 'paid'
    ? `/api/data/sales/${encodeURIComponent(id)}/pay`
    : `/api/data/${collection}/${encodeURIComponent(id)}`;
  const result = await apiRequest(path, {
    method: collection === 'sales' && changes.status === 'paid' ? 'POST' : 'PATCH',
    body: JSON.stringify(collection === 'sales' ? changes : { ...changes }),
  });
  if (!result?.data) throw new Error('O servidor não retornou o registro atualizado.');
  return result.data;
}

// Remove um registro. Devolve true se removeu, false se não achou.
export async function remove(collection, id) {
  assertCollection(collection);
  if (collection === 'financialTransactions') {
    const response = await apiRequest(`/api/financial/transactions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return response === null;
  }
  const response = await apiRequest(`/api/data/${collection}/${encodeURIComponent(id)}`, { method: 'DELETE' });
  return response === null;
}

export async function createSale(data) {
  const result = await apiRequest('/api/data/sales', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if (!result?.data) throw new Error('O servidor não retornou a venda salva.');
  return result.data;
}

export async function cancelSale(id) {
  const result = await apiRequest(`/api/data/sales/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
  if (!result?.data) throw new Error('O servidor não retornou a venda atualizada.');
  return result.data;
}

export async function createStockMovement(data) {
  const result = await apiRequest('/api/data/stock-movements', {
    method: 'POST',
    body: JSON.stringify(data),
  });
  if (!result?.data) throw new Error('O servidor não retornou a movimentação salva.');
  return result.data;
}

export async function dismissImportedPendingSale(id) {
  const sale = (await getImportedRecords('sales')).find((record) => record.id === id);
  if (sale?.source !== 'nuvemshop' || sale.status !== 'pending') {
    throw new Error('Somente vendas pendentes importadas da Nuvemshop podem ser removidas desta lista.');
  }

  const dismissedIds = new Set((await getSettings()).dismissedImportedSales ?? []);
  dismissedIds.add(id);
  await saveSettings({ dismissedImportedSales: [...dismissedIds] });
}

/* ---------- Configurações (um único registro) ---------- */

export async function getSettings() {
  const result = await apiRequest('/api/data/settings');
  if (!result?.data || typeof result.data !== 'object') throw new Error('O servidor retornou configurações inválidas.');
  return result.data;
}

// Atualiza só os campos informados. Ex.: saveSettings({ businessName: 'Loja da Ana' })
export async function saveSettings(changes) {
  const result = await apiRequest('/api/data/settings', {
    method: 'PUT',
    body: JSON.stringify(changes),
  });
  if (!result?.data || typeof result.data !== 'object') throw new Error('O servidor não confirmou as configurações.');
  return result.data;
}

export function getLocalMigrationData({ includeKnownDemo = false } = {}) {
  const collections = {};
  const excludedKnownDemo = {};
  for (const collection of Object.keys(COLLECTIONS)) {
    const records = readLegacyKey(collection, []);
    if (!Array.isArray(records)) throw new Error(`Os dados locais de ${collection} estão inválidos.`);
    const demoIds = LEGACY_DEMO_IDS[collection];
    const excluded = includeKnownDemo ? [] : records.filter((record) => demoIds?.has(record?.id));
    if (excluded.length) excludedKnownDemo[collection] = excluded.length;
    collections[collection] = includeKnownDemo ? records : records.filter((record) => !demoIds?.has(record?.id));
  }
  const settings = readLegacyKey('settings', {});
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('As configurações locais estão inválidas.');
  }
  const dismissedImportedSales = readLegacyKey(DISMISSED_IMPORTED_SALES_KEY, []);
  if (Array.isArray(dismissedImportedSales) && dismissedImportedSales.length) {
    settings.dismissedImportedSales = dismissedImportedSales;
  }
  return { ...collections, settings, excludedKnownDemo };
}

export async function previewLocalMigration(data) {
  return apiRequest('/api/data/migration/preview', { method: 'POST', body: JSON.stringify(data) });
}

export async function importLocalMigration(data) {
  return apiRequest('/api/data/migration/import', { method: 'POST', body: JSON.stringify(data) });
}

document.addEventListener('memomi:data-changed', invalidateImportedRecords);
