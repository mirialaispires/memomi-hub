import { getUserById } from '../database.js';
import { config } from '../config.js';

export const SESSION_COOKIE_NAME = 'memomi.sid';

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/',
  });
}

export function requireAuth(req, res, next) {
  if (!req.session?.userId) {
    return res.status(401).json({ error: 'Autenticação necessária.' });
  }

  try {
    const user = getUserById(req.session.userId);
    if (!user) {
      return req.session.destroy((error) => {
        if (error) return next(error);
        clearSessionCookie(res);
        return res.status(401).json({ error: 'Autenticação necessária.' });
      });
    }
    req.authUser = user;
    return next();
  } catch (error) {
    return next(error);
  }
}
