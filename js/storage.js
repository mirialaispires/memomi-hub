/* ==========================================================
   storage.js — camada de persistência
   REGRA DO PROJETO: só este arquivo pode usar localStorage.
   Os outros módulos chamam as funções daqui (getAll, create...).

   Todas as funções são "async" (devolvem Promise) de propósito:
   assim, quando o backend existir, basta trocar o INTERIOR das
   funções por chamadas à API (fetch) e o resto do sistema não muda.

   BACKEND NECESSÁRIO: localStorage é só uma simulação de banco.
   Os dados ficam apenas neste navegador e podem ser apagados.
   ========================================================== */

import { generateId } from './utils.js';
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

function readKey(key, fallback) {
  try {
    const raw = localStorage.getItem(KEY_PREFIX + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (error) {
    console.error(`Erro ao ler "${key}":`, error);
    return fallback;
  }
}

function writeKey(key, value) {
  try {
    localStorage.setItem(KEY_PREFIX + key, JSON.stringify(value));
  } catch (error) {
    // Acontece, por exemplo, quando o limite (~5 MB) é ultrapassado (fotos grandes).
    console.error(`Erro ao salvar "${key}":`, error);
    throw new Error('Não foi possível salvar os dados neste navegador.');
  }
}

function assertCollection(name) {
  if (!COLLECTIONS[name]) {
    throw new Error(`Coleção desconhecida: "${name}"`);
  }
}

/* ---------- Inicialização ---------- */

export async function initStorage() {
  const wasSeeded = readKey('seeded', false) === true;
  for (const [collection, ids] of Object.entries(LEGACY_DEMO_IDS)) {
    const records = readKey(collection, []);
    if (!Array.isArray(records)) continue;
    const cleaned = records.filter((record) => !ids.has(record?.id));
    if (cleaned.length !== records.length) writeKey(collection, cleaned);
  }

  if (wasSeeded) {
    const settings = readKey('settings', {});
    if (settings.businessName === 'Minha Loja') delete settings.businessName;
    if (JSON.stringify(settings.productCategories) === JSON.stringify(['Papelaria', 'Casa', 'Acessórios'])) {
      settings.productCategories = [];
    }
    if (JSON.stringify(settings.financialCategories) === JSON.stringify({
      income: ['Vendas', 'Outras receitas'],
      expense: ['Fornecedores', 'Aluguel', 'Marketing', 'Embalagens', 'Taxas', 'Outras despesas'],
    })) {
      settings.financialCategories = { income: [], expense: [] };
    }
    writeKey('settings', settings);
  }
  localStorage.removeItem(KEY_PREFIX + 'seeded');
}

export async function clearLocalData() {
  for (const collection of Object.keys(COLLECTIONS)) {
    localStorage.removeItem(KEY_PREFIX + collection);
  }
  localStorage.removeItem(KEY_PREFIX + DISMISSED_IMPORTED_SALES_KEY);
  localStorage.removeItem(KEY_PREFIX + 'settings');
  localStorage.removeItem(KEY_PREFIX + 'seeded');
}

/* ---------- Registros (produtos, clientes, vendas...) ---------- */

// Lista todos os registros. Ex.: await getAll('products')
export async function getAll(collection) {
  assertCollection(collection);
  const localRecords = readKey(collection, []);
  const dismissedIds = collection === 'sales'
    ? new Set(readKey(DISMISSED_IMPORTED_SALES_KEY, []))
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
  const items = await getAll(collection);
  const item = {
    ...data,
    id: data.id ?? generateId(COLLECTIONS[collection]),
    createdAt: new Date().toISOString(),
  };
  writeKey(collection, [...items, item]);
  return item;
}

// Atualiza apenas os campos informados.
export async function update(collection, id, changes) {
  const items = await getAll(collection);
  const index = items.findIndex((item) => item.id === id);
  if (index === -1) {
    throw new Error(`Registro não encontrado: ${id}`);
  }
  const updated = { ...items[index], ...changes, id, updatedAt: new Date().toISOString() };
  items[index] = updated;
  writeKey(collection, items);
  return updated;
}

// Remove um registro. Devolve true se removeu, false se não achou.
export async function remove(collection, id) {
  const items = await getAll(collection);
  const remaining = items.filter((item) => item.id !== id);
  if (remaining.length === items.length) return false;
  writeKey(collection, remaining);
  return true;
}

export async function dismissImportedPendingSale(id) {
  const sale = (await getImportedRecords('sales')).find((record) => record.id === id);
  if (sale?.source !== 'nuvemshop' || sale.status !== 'pending') {
    throw new Error('Somente vendas pendentes importadas da Nuvemshop podem ser removidas desta lista.');
  }

  const dismissedIds = new Set(readKey(DISMISSED_IMPORTED_SALES_KEY, []));
  dismissedIds.add(id);
  writeKey(DISMISSED_IMPORTED_SALES_KEY, [...dismissedIds]);
}

/* ---------- Configurações (um único registro) ---------- */

export async function getSettings() {
  return readKey('settings', {});
}

// Atualiza só os campos informados. Ex.: saveSettings({ businessName: 'Loja da Ana' })
export async function saveSettings(changes) {
  const merged = { ...(await getSettings()), ...changes };
  writeKey('settings', merged);
  return merged;
}

document.addEventListener('memomi:data-changed', invalidateImportedRecords);
