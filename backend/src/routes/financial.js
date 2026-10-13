import { Router } from 'express';
import { requireAuth } from '../auth/require-auth.js';
import { requireCsrfToken } from '../auth/csrf.js';
import {
  createTransaction,
  deleteTransactionById,
  getFinancialSettings,
  getTransactions,
  importTransactions,
  saveCashBalance,
  updateTransactionById,
} from '../financial/repository.js';
import { normalizeCashBalance, normalizeTransaction } from '../financial/validation.js';
import { database } from '../database.js';
import { config } from '../config.js';
import { listRecordsForUser } from '../data/repository.js';
import { mapOrders } from '../../../js/nuvemshop-data.js';
import { analyzeFinancials } from '../../../js/financial-analytics.js';

export const financialRouter = Router();
financialRouter.use(requireAuth);

function handleError(res, error) {
  if (error instanceof TypeError) return res.status(400).json({ error: error.message });
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return res.status(409).json({ error: 'Já existe uma receita vinculada a este pedido.' });
  }
  return res.status(500).json({ error: 'Não foi possível concluir a operação financeira.' });
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve()
    .then(() => handler(req, res, next))
    .catch((error) => {
      if (error instanceof TypeError || error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return handleError(res, error);
      }
      return next(error);
    });
}

financialRouter.get('/transactions', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ data: getTransactions(req.authUser.id) });
});

financialRouter.get('/analysis', (req, res) => {
  const selectedPeriod = req.query.period ?? '';
  if (selectedPeriod && !/^\d{4}-(0[1-9]|1[0-2])$/.test(selectedPeriod)) {
    return res.status(400).json({ error: 'O período informado é inválido.' });
  }
  const userId = req.authUser.id;
  const localSales = listRecordsForUser(userId, 'sales');
  const remoteOrders = config.nuvemshopStoreId
    ? database.prepare('SELECT payload FROM nuvemshop_orders WHERE store_id = ?').all(config.nuvemshopStoreId)
      .map((row) => JSON.parse(row.payload))
    : [];
  const remoteCustomers = config.nuvemshopStoreId
    ? database.prepare('SELECT payload FROM nuvemshop_customers WHERE store_id = ?').all(config.nuvemshopStoreId)
      .map((row) => JSON.parse(row.payload))
    : [];
  const sales = [
    ...localSales,
    ...mapOrders(remoteOrders, remoteCustomers),
  ];
  const analysis = analyzeFinancials({
    transactions: getTransactions(userId),
    sales,
    cashBalance: getFinancialSettings(userId).cashBalance,
    selectedPeriod,
  });
  res.set('Cache-Control', 'no-store');
  return res.json({ data: analysis });
});

financialRouter.post('/transactions', requireCsrfToken, asyncRoute((req, res) => {
  const transaction = createTransaction(req.authUser.id, normalizeTransaction(req.body));
  res.set('Cache-Control', 'no-store');
  return res.status(201).json({ data: transaction });
}));

financialRouter.post('/transactions/import', requireCsrfToken, asyncRoute((req, res) => {
  const { transactions } = req.body ?? {};
  if (!Array.isArray(transactions) || transactions.length > 500) {
    throw new TypeError('Envie uma lista válida de até 500 lançamentos.');
  }
  const normalized = transactions.map((item) => normalizeTransaction(item, { allowId: true, requireId: true }));
  const result = importTransactions(req.authUser.id, normalized);
  res.set('Cache-Control', 'no-store');
  return res.json({ data: result, imported: result.length });
}));

financialRouter.patch('/transactions/:id', requireCsrfToken, asyncRoute((req, res) => {
  const input = normalizeTransaction(req.body);
  const transaction = updateTransactionById(req.authUser.id, req.params.id, input);
  if (!transaction) return res.status(404).json({ error: 'Lançamento não encontrado.' });
  res.set('Cache-Control', 'no-store');
  return res.json({ data: transaction });
}));

financialRouter.delete('/transactions/:id', requireCsrfToken, asyncRoute((req, res) => {
  if (!deleteTransactionById(req.authUser.id, req.params.id)) {
    return res.status(404).json({ error: 'Lançamento não encontrado.' });
  }
  return res.status(204).end();
}));

financialRouter.get('/settings', (req, res) => {
  res.set('Cache-Control', 'no-store');
  return res.json({ data: getFinancialSettings(req.authUser.id) });
});

financialRouter.put('/settings/cash-balance', requireCsrfToken, asyncRoute((req, res) => {
  const cashBalanceCents = req.body?.cashBalance === null
    ? null
    : normalizeCashBalance(req.body?.cashBalance);
  res.set('Cache-Control', 'no-store');
  return res.json({ data: saveCashBalance(req.authUser.id, cashBalanceCents) });
}));
