import { randomBytes, timingSafeEqual } from 'node:crypto';

const TOKEN_LENGTH = 32;

export function issueCsrfToken(req, res) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = randomBytes(TOKEN_LENGTH).toString('base64url');
  }
  res.set('Cache-Control', 'no-store');
  res.json({ csrfToken: req.session.csrfToken });
}

export function requireCsrfToken(req, res, next) {
  const supplied = req.get('X-CSRF-Token');
  const expected = req.session?.csrfToken;

  if (
    typeof supplied !== 'string'
    || typeof expected !== 'string'
    || supplied.length !== expected.length
    || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))
  ) {
    return res.status(403).json({ error: 'Solicitação inválida. Atualize a página e tente novamente.' });
  }

  return next();
}
