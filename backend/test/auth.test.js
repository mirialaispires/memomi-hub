import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.resolve(backendDir, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memomi-auth-test-'));
process.env.SESSION_SECRET = randomBytes(32).toString('base64');
process.env.DATABASE_PATH = path.join(tempDir, 'auth-test.sqlite');
process.env.FRONTEND_DIR = frontendDir;

const [{ createApp }, databaseModule, passwords] = await Promise.all([
  import('../src/app.js'),
  import('../src/database.js'),
  import('../src/auth/passwords.js'),
]);
const { closeDatabase, createUser, getUserByEmail } = databaseModule;
const { hashPassword } = passwords;
const email = `${randomUUID()}@example.test`;
const password = randomBytes(24).toString('base64url');
const server = createApp().listen(0, '127.0.0.1');
const baseUrl = await new Promise((resolve, reject) => {
  server.once('listening', () => resolve(`http://127.0.0.1:${server.address().port}`));
  server.once('error', reject);
});

before(async () => {
  createUser({
    id: randomUUID(),
    email,
    name: 'Test Administrator',
    passwordHash: await hashPassword(password),
  });
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function sessionCookie(response) {
  const header = response.headers.get('set-cookie');
  assert.ok(header, 'response should set a session cookie');
  return header.split(';', 1)[0];
}

test('session login protects the app and preserves existing public API behavior', async () => {
  const request = (url, options = {}) => fetch(`${baseUrl}${url}`, { redirect: 'manual', ...options });

  const dashboardRedirect = await request('/');
  assert.equal(dashboardRedirect.status, 303);
  assert.equal(dashboardRedirect.headers.get('location'), '/login');

  const directAppRedirect = await request('/html/index.html');
  assert.equal(directAppRedirect.status, 303);
  assert.equal(directAppRedirect.headers.get('location'), '/login');
  const appDirectoryRedirect = await request('/html/');
  assert.equal(appDirectoryRedirect.status, 303);
  assert.equal(appDirectoryRedirect.headers.get('location'), '/login');

  const loginPage = await request('/login');
  assert.equal(loginPage.status, 200);
  assert.match(await loginPage.text(), /id="login-form"/);

  const csrfResponse = await request('/api/auth/csrf');
  assert.equal(csrfResponse.status, 200);
  let cookie = sessionCookie(csrfResponse);
  const { csrfToken } = await csrfResponse.json();
  assert.equal(typeof csrfToken, 'string');

  const missingCsrf = await request('/api/auth/login', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(missingCsrf.status, 403);

  const invalidCredentials = await request('/api/auth/login', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email, password: randomBytes(24).toString('base64url') }),
  });
  assert.equal(invalidCredentials.status, 401);
  assert.deepEqual(await invalidCredentials.json(), { error: 'E-mail ou senha inválidos.' });

  const login = await request('/api/auth/login', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ email: email.toUpperCase(), password }),
  });
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /HttpOnly/i);
  assert.match(login.headers.get('set-cookie'), /SameSite=Lax/i);
  const loginResult = await login.json();
  assert.equal(loginResult.user.email, email);
  assert.equal(loginResult.user.name, 'Test Administrator');
  assert.equal(Object.hasOwn(loginResult.user, 'password_hash'), false);
  const authenticatedCookie = sessionCookie(login);
  assert.notEqual(authenticatedCookie, cookie, 'login should rotate the session identifier');

  const storedUser = getUserByEmail(email);
  assert.notEqual(storedUser.password_hash, password);
  assert.match(storedUser.password_hash, /^scrypt\$32768\$8\$1\$/);

  const refreshedSession = await request('/api/auth/me', {
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(refreshedSession.status, 200);
  assert.equal((await refreshedSession.json()).user.email, email);

  const restartedServer = createApp().listen(0, '127.0.0.1');
  const restartedUrl = await new Promise((resolve, reject) => {
    restartedServer.once('listening', () => resolve(`http://127.0.0.1:${restartedServer.address().port}`));
    restartedServer.once('error', reject);
  });
  try {
    const persistedSession = await fetch(`${restartedUrl}/api/auth/me`, {
      headers: { Cookie: authenticatedCookie },
    });
    assert.equal(persistedSession.status, 200, 'session should persist in SQLite across server instances');
  } finally {
    await new Promise((resolve, reject) => {
      restartedServer.close((error) => (error ? reject(error) : resolve()));
    });
  }

  const authenticatedDashboard = await request('/', {
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(authenticatedDashboard.status, 200);
  assert.match(await authenticatedDashboard.text(), /Memomi Hub/);
  const authenticatedLogin = await request('/login', {
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(authenticatedLogin.status, 303);
  assert.equal(authenticatedLogin.headers.get('location'), '/');
  const authenticatedDirectApp = await request('/html/index.html', {
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(authenticatedDirectApp.status, 200);

  const csrfForLogout = await request('/api/auth/csrf', {
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(csrfForLogout.status, 200);
  const { csrfToken: logoutToken } = await csrfForLogout.json();
  const blockedLogout = await request('/api/auth/logout', {
    method: 'POST',
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(blockedLogout.status, 403);
  const logout = await request('/api/auth/logout', {
    method: 'POST',
    headers: { Cookie: authenticatedCookie, 'X-CSRF-Token': logoutToken },
  });
  assert.equal(logout.status, 204);

  const afterLogout = await request('/api/auth/me', {
    headers: { Cookie: authenticatedCookie },
  });
  assert.equal(afterLogout.status, 401);
  const postLogoutDashboard = await request('/');
  assert.equal(postLogoutDashboard.status, 303);
  assert.equal(postLogoutDashboard.headers.get('location'), '/login');
  const postLogoutDirectApp = await request('/html/index.html');
  assert.equal(postLogoutDirectApp.status, 303);
  assert.equal(postLogoutDirectApp.headers.get('location'), '/login');

  const health = await request('/api/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');
  const unchangedApiNotFound = await request('/api/products');
  assert.equal(unchangedApiNotFound.status, 404);
});
