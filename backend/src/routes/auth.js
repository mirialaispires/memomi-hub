import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createUser, getUserByEmail } from '../database.js';
import { hashPassword, isValidEmail, normalizeEmail, verifyPassword } from '../auth/passwords.js';
import { clearSessionCookie, requireAuth } from '../auth/require-auth.js';
import { issueCsrfToken, requireCsrfToken } from '../auth/csrf.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json({ error: 'Muitas tentativas. Tente novamente mais tarde.' });
  },
});

const csrfLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler(req, res) {
    res.status(429).json({ error: 'Muitas solicitações. Tente novamente mais tarde.' });
  },
});

let dummyPasswordHash;
const dummyPasswordHashReady = hashPassword(randomBytes(32).toString('base64url'))
  .then((hash) => { dummyPasswordHash = hash; });

authRouter.get('/csrf', csrfLimiter, issueCsrfToken);

authRouter.post('/login', loginLimiter, requireCsrfToken, async (req, res, next) => {
  try {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!isValidEmail(email) || typeof password !== 'string' || Buffer.byteLength(password, 'utf8') > 1024) {
      await dummyPasswordHashReady;
      await verifyPassword(typeof password === 'string' ? password : '', dummyPasswordHash);
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    await dummyPasswordHashReady;
    const user = getUserByEmail(email);
    const passwordMatches = await verifyPassword(
      password,
      user?.password_hash ?? dummyPasswordHash,
    );
    if (!user || !passwordMatches) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos.' });
    }

    req.session.regenerate((regenerateError) => {
      if (regenerateError) return next(regenerateError);
      req.session.userId = user.id;
      req.session.csrfToken = randomBytes(32).toString('base64url');
      req.session.save((saveError) => {
        if (saveError) return next(saveError);
        res.set('Cache-Control', 'no-store');
        return res.json({
          user: { id: user.id, email: user.email, name: user.name },
          csrfToken: req.session.csrfToken,
        });
      });
    });
  } catch (error) {
    return next(error);
  }
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ user: req.authUser });
});

authRouter.post('/logout', requireAuth, requireCsrfToken, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    clearSessionCookie(res);
    res.set('Cache-Control', 'no-store');
    return res.status(204).end();
  });
});
