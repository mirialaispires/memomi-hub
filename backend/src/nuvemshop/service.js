import { config } from '../config.js';
import {
  createSyncRun,
  failSyncRun,
  finishSyncRun,
  getCounts,
  getLastSync,
  markInterruptedSyncRuns,
  saveFullSync,
  saveProducts,
} from './repository.js';
import { createNuvemshopClient, NuvemshopApiError } from './client.js';

let activeSync = null;

markInterruptedSyncRuns();

export function createClient(contactEmail) {
  return createNuvemshopClient({
    accessToken: config.nuvemshopAccessToken,
    storeId: config.nuvemshopStoreId,
    contactEmail,
  });
}

function safeStatusError(error) {
  if (error instanceof NuvemshopApiError) {
    return { status: error.code, message: error.message };
  }
  return {
    status: 'API_ERROR',
    message: 'Não foi possível verificar a conexão com a Nuvemshop.',
  };
}

export async function checkStatus(contactEmail) {
  const storeId = config.nuvemshopStoreId;
  const counts = getCounts(storeId);
  const lastSync = getLastSync(storeId);

  if (!config.nuvemshopAccessToken) {
    return {
      status: 'MISSING_TOKEN',
      message: 'Configure NUVEMSHOP_ACCESS_TOKEN em backend/.env.',
      counts,
      lastSync,
      isSyncRunning: isSyncRunning(),
    };
  }
  if (!/^[1-9]\d{0,19}$/.test(storeId)) {
    return {
      status: 'MISSING_STORE_ID',
      message: 'Configure um NUVEMSHOP_STORE_ID válido em backend/.env.',
      counts,
      lastSync,
      isSyncRunning: isSyncRunning(),
    };
  }

  try {
    const store = await createClient(contactEmail).getStore();
    if (String(store.id) !== storeId) {
      return {
        status: 'API_ERROR',
        message: 'O identificador configurado não corresponde à loja autenticada.',
        counts,
        lastSync,
        isSyncRunning: isSyncRunning(),
      };
    }
    return {
      status: 'CONNECTED',
      message: 'Conexão com a Nuvemshop confirmada.',
      counts,
      lastSync,
      isSyncRunning: isSyncRunning(),
    };
  } catch (error) {
    return { ...safeStatusError(error), counts, lastSync, isSyncRunning: isSyncRunning() };
  }
}

async function fetchFullSnapshot(client) {
  const products = await client.getAll('products');
  const categories = await client.getAll('categories');
  const customers = await client.getAll('customers');
  const orders = await client.getAll('orders');
  return { products, categories, customers, orders };
}

async function performSync(contactEmail) {
  const storeId = config.nuvemshopStoreId;
  const client = createClient(contactEmail);
  let run = null;

  try {
    run = createSyncRun(storeId);
    const records = await fetchFullSnapshot(client);
    const counts = saveFullSync(storeId, records);
    const result = finishSyncRun(run.syncId, counts);
    console.info(`Sincronização Nuvemshop concluída: ${JSON.stringify(counts)}.`);
    return result;
  } catch (error) {
    const errorCode = error instanceof NuvemshopApiError ? error.code : 'API_ERROR';
    if (run) failSyncRun(run.syncId, errorCode);
    console.error(
      errorCode === 'INVALID_TOKEN'
        ? 'Falha na sincronização Nuvemshop: credenciais inválidas; verifique o token.'
        : `Falha na sincronização Nuvemshop (${errorCode}): ${error.message}`,
    );
    throw error;
  }
}

export function syncAll(contactEmail) {
  if (activeSync) {
    throw new NuvemshopApiError(
      'SYNC_IN_PROGRESS',
      'Uma sincronização da Nuvemshop já está em andamento.',
    );
  }
  const run = performSync(contactEmail);
  const trackedRun = run.finally(() => {
    if (activeSync === trackedRun) activeSync = null;
  });
  activeSync = trackedRun;
  return trackedRun;
}

export function isSyncRunning() {
  return activeSync !== null;
}

export async function waitForSync() {
  if (activeSync) await activeSync.catch(() => {});
}

export async function refreshProducts(client, storeId) {
  const products = await client.getAll('products');
  const counts = saveProducts(storeId, products);
  return { products, counts };
}

export function currentStoreId() {
  return config.nuvemshopStoreId;
}
