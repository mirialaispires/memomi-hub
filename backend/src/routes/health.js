/* ==========================================================
   routes/health.js — rota de teste: o servidor está de pé?
   GET /api/health
   ========================================================== */

import { Router } from 'express';

export const healthRouter = Router();

healthRouter.get('/health', (req, res) => {
  res.json({ status: 'ok', app: 'Memomi Hub', time: new Date().toISOString() });
});
