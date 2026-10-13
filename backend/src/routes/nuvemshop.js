import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrfToken } from '../auth/csrf.js';
import { NuvemshopApiError } from '../nuvemshop/client.js';
import {
  getCounts,
  getLastSuccessfulSync,
  getInventory,
  getLastSync,
  getSnapshot,
  saveCategories,
  saveCustomers,
  saveOrders,
} from '../nuvemshop/repository.js';
import {
  checkStatus,
  createClient,
  currentStoreId,
  refreshProducts,
  syncAll,
} from '../nuvemshop/service.js';
import { getNuvemshopSchedulerStatus } from '../nuvemshop/sync-scheduler.js';

export const nuvemshopRouter = Router();
nuvemshopRouter.use(requireAuth);

const syncLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json({ error: 'Muitas sincronizações. Tente novamente mais tarde.' });
  },
});

function apiErrorResponse(res, error) {
  if (error instanceof NuvemshopApiError) {
    const statusCode = error.code === 'SYNC_IN_PROGRESS' ? 409
      : error.code === 'INVALID_TOKEN' ? 401
      : error.code === 'RATE_LIMITED' ? 429
      : error.code === 'MISSING_TOKEN' || error.code === 'MISSING_STORE_ID' ? 503
        : 502;
    if (error.retryAfter) res.set('Retry-After', error.retryAfter);
    return res.status(statusCode).json({ status: error.code, error: error.message });
  }
  return res.status(502).json({
    status: 'API_ERROR',
    error: 'Não foi possível concluir a solicitação à Nuvemshop.',
  });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch((error) => {
    if (error instanceof NuvemshopApiError) return apiErrorResponse(res, error);
    return next(error);
  });
}

function listResponse(res, data) {
  res.set('Cache-Control', 'no-store');
  return res.json({ data, count: data.length });
}

nuvemshopRouter.get('/status', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({
    ...await checkStatus(req.authUser.email),
    lastSuccessfulSync: getLastSuccessfulSync(currentStoreId()),
    ...getNuvemshopSchedulerStatus(),
  });
}));

nuvemshopRouter.get('/snapshot', (req, res) => {
  const resources = {
    products: 'products',
    customers: 'customers',
    sales: 'orders',
  };
  const resource = req.query.resource;
  if (resource && !resources[resource]) {
    return res.status(400).json({ error: 'Recurso sincronizado inválido.' });
  }
  const include = resource === 'sales' ? 'orders'
    : resource === 'products' ? ['products', 'variants', 'categories']
      : resource;
  const snapshot = getSnapshot(currentStoreId(), resource === 'sales' ? ['orders', 'customers'] : include);
  res.set('Cache-Control', 'no-store');
  return res.json({
    ...snapshot,
    counts: getCounts(currentStoreId()),
    lastSync: getLastSync(currentStoreId()),
  });
});

nuvemshopRouter.get('/products', asyncRoute(async (req, res) => {
  const storeId = currentStoreId();
  const { products } = await refreshProducts(createClient(req.authUser.email), storeId);
  listResponse(res, products);
}));

nuvemshopRouter.get('/variants', asyncRoute(async (req, res) => {
  const storeId = currentStoreId();
  await refreshProducts(createClient(req.authUser.email), storeId);
  listResponse(res, getSnapshot(storeId).variants);
}));

nuvemshopRouter.get('/inventory', asyncRoute(async (req, res) => {
  const storeId = currentStoreId();
  await refreshProducts(createClient(req.authUser.email), storeId);
  listResponse(res, getInventory(storeId));
}));

nuvemshopRouter.get('/customers', asyncRoute(async (req, res) => {
  const client = createClient(req.authUser.email);
  const customers = await client.getAll('customers');
  saveCustomers(currentStoreId(), customers);
  listResponse(res, customers);
}));

nuvemshopRouter.get('/orders', asyncRoute(async (req, res) => {
  const client = createClient(req.authUser.email);
  const orders = await client.getAll('orders');
  saveOrders(currentStoreId(), orders);
  listResponse(res, orders);
}));

nuvemshopRouter.get('/categories', asyncRoute(async (req, res) => {
  const client = createClient(req.authUser.email);
  const categories = await client.getAll('categories');
  saveCategories(currentStoreId(), categories);
  listResponse(res, categories);
}));

nuvemshopRouter.get('/sync/status', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const scheduler = getNuvemshopSchedulerStatus();
  res.json({
    lastSync: getLastSync(currentStoreId()),
    lastSuccessfulSync: getLastSuccessfulSync(currentStoreId()),
    counts: getCounts(currentStoreId()),
    ...scheduler,
  });
});

nuvemshopRouter.post('/sync', syncLimiter, requireCsrfToken, asyncRoute(async (req, res) => {
  try {
    const sync = await syncAll(req.authUser.email);
    res.set('Cache-Control', 'no-store');
    return res.json({ sync, counts: getCounts(currentStoreId()) });
  } catch (error) {
    if (error instanceof NuvemshopApiError && error.code === 'SYNC_IN_PROGRESS') {
      res.set('Cache-Control', 'no-store');
      return res.status(409).json({
        status: error.code,
        error: error.message,
        lastSync: getLastSync(currentStoreId()),
        isRunning: true,
      });
    }
    return apiErrorResponse(res, error);
  }
}));
