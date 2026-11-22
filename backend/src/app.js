/* ==========================================================
   app.js — monta o aplicativo Express
   Segurança: Helmet, x-powered-by desligado e erros sem detalhes internos.
   ========================================================== */

import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import { config } from './config.js';
import { getUserById } from './database.js';
import { SQLiteSessionStore } from './auth/sqlite-session-store.js';
import { SESSION_COOKIE_NAME } from './auth/require-auth.js';
import { authRouter } from './routes/auth.js';
import { healthRouter } from './routes/health.js';
import { financialRouter } from './routes/financial.js';
import { nuvemshopRouter } from './routes/nuvemshop.js';
import { dataRouter } from './routes/data.js';
import { assistantRouter } from './routes/assistant.js';

const staticOptions = {
  dotfiles: 'ignore',
  maxAge: config.isProduction ? '1h' : 0,
};

function frontendIndex() {
  const rootIndex = path.join(config.frontendDir, 'index.html');
  return fs.existsSync(rootIndex)
    ? rootIndex
    : path.join(config.frontendDir, 'html', 'index.html');
}

export function createApp() {
  if (Buffer.byteLength(config.sessionSecret, 'utf8') < 32) {
    throw new Error('Configure SESSION_SECRET with at least 32 random bytes in backend/.env before starting the server.');
  }

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxyHops > 0) app.set('trust proxy', config.trustProxyHops);
  if (config.isProduction) {
    app.use((req, res, next) => {
      if (!req.secure) return res.status(400).json({ error: 'Conexão HTTPS obrigatória.' });
      return next();
    });
  }

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: config.isProduction
        ? {
          'style-src-attr': ["'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'https:'],
        }
        : {
          'upgrade-insecure-requests': null,
          'style-src-attr': ["'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'https:'],
        },
    },
  }));

  app.use(express.json({ limit: '12mb' }));

  app.use(session({
    name: SESSION_COOKIE_NAME,
    secret: config.sessionSecret,
    store: new SQLiteSessionStore(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: config.isProduction,
      sameSite: 'lax',
      maxAge: 8 * 60 * 60 * 1000,
      path: '/',
    },
  }));

  app.use('/api/auth', authRouter);
  app.use('/api/financial', financialRouter);
  app.use('/api/data', dataRouter);
  app.use('/api/assistant', assistantRouter);
  app.use('/api/nuvemshop', nuvemshopRouter);
  app.use('/api', healthRouter);
  app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

  function serveLogin(req, res, next) {
    try {
      if (req.session?.userId && getUserById(req.session.userId)) {
        return res.redirect(303, '/');
      }
      res.set('Cache-Control', 'no-store');
      return res.sendFile(path.join(config.frontendDir, 'html', 'login.html'), (error) => {
        if (error) next(error);
      });
    } catch (error) {
      return next(error);
    }
  }

  function serveProtectedApp(req, res, next) {
    try {
      if (!req.session?.userId || !getUserById(req.session.userId)) {
        return res.redirect(303, '/login');
      }
      res.set('Cache-Control', 'no-store');
      const indexFile = frontendIndex();
      if (!fs.existsSync(indexFile)) return next();
      return res.sendFile(indexFile, (error) => {
        if (error) next(error);
      });
    } catch (error) {
      return next(error);
    }
  }

  app.get('/login', serveLogin);
  app.get(['/', '/html', '/html/', '/html/index.html'], serveProtectedApp);

 // Arquivos necessários para a interface e a tela de login
for (const directory of ['assets', 'css', 'js']) {
  app.use(
    `/${directory}`,
    express.static(path.join(config.frontendDir, directory), staticOptions)
  );
}

// Protege todas as demais páginas HTML
app.use('/html', (req, res, next) => {
  if (!req.session?.userId || !getUserById(req.session.userId)) {
    return res.redirect(303, '/login');
  }

  return next();
});

app.use(
  '/html',
  express.static(path.join(config.frontendDir, 'html'), {
    ...staticOptions,
    index: false,
  })
);

  app.use((error, req, res, next) => { // eslint-disable-line no-unused-vars
    if (error.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'JSON inválido.' });
    }
    if (error.type === 'entity.too.large') {
      return res.status(413).json({ error: 'O arquivo enviado excede o tamanho permitido.' });
    }
    console.error(error);
    return res.status(500).json({ error: 'Erro interno do servidor.' });
  });

  return app;
}

export function checkFrontend() {
  const indexFile = frontendIndex();
  if (!fs.existsSync(indexFile)) {
    console.warn(`\nATENÇÃO: não encontrei ${indexFile}`);
    console.warn('Verifique FRONTEND_DIR no arquivo backend/.env e mantenha o index.html na pasta do frontend.\n');
    return false;
  }
  return true;
}
