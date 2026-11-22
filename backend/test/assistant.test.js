import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const frontendDir = path.resolve(backendDir, '..');
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'memomi-assistant-test-'));
process.env.SESSION_SECRET = randomBytes(32).toString('base64');
process.env.DATABASE_PATH = path.join(tempDir, 'assistant-test.sqlite');
process.env.FRONTEND_DIR = frontendDir;
process.env.PYTHON_BIN = process.env.PYTHON_BIN ?? (process.platform === 'win32' ? 'python' : 'python3');

const [{ createApp }, databaseModule, passwords, records, configModule, nuvemshopRepository] = await Promise.all([
  import('../src/app.js'),
  import('../src/database.js'),
  import('../src/auth/passwords.js'),
  import('../src/data/repository.js'),
  import('../src/config.js'),
  import('../src/nuvemshop/repository.js'),
]);
const { closeDatabase, createUser, database } = databaseModule;
const { hashPassword } = passwords;
const { insertRecordForUser } = records;
const { config } = configModule;
const { saveOrders, saveProducts } = nuvemshopRepository;
const userId = randomUUID();
const email = `${userId}@example.test`;
const password = randomBytes(24).toString('base64url');
const secondUserId = randomUUID();
const secondEmail = `${secondUserId}@example.test`;
const secondPassword = randomBytes(24).toString('base64url');
const server = createApp().listen(0, '127.0.0.1');
const baseUrl = await new Promise((resolve, reject) => {
  server.once('listening', () => resolve(`http://127.0.0.1:${server.address().port}`));
  server.once('error', reject);
});

before(async () => {
  createUser({ id: userId, email, name: 'Assistant Test', passwordHash: await hashPassword(password) });
  createUser({ id: secondUserId, email: secondEmail, name: 'Other Test', passwordHash: await hashPassword(secondPassword) });
});

after(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function cookie(response) {
  return response.headers.get('set-cookie').split(';', 1)[0];
}

async function login(userEmail, userPassword) {
  const csrfResponse = await fetch(`${baseUrl}/api/auth/csrf`);
  const csrfToken = (await csrfResponse.json()).csrfToken;
  const csrfCookie = cookie(csrfResponse);
  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: {
      Cookie: csrfCookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrfToken,
    },
    body: JSON.stringify({ email: userEmail, password: userPassword }),
  });
  assert.equal(loginResponse.status, 200);
  return { cookie: cookie(loginResponse), csrfToken: (await loginResponse.json()).csrfToken };
}

function assistantRequest(session, route, method = 'GET', body) {
  return fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      Cookie: session.cookie,
      ...(method === 'GET' ? {} : {
        'Content-Type': 'application/json',
        'X-CSRF-Token': session.csrfToken,
      }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

test('assistant validates messages, queries existing records, and stores isolated conversations', async () => {
  assert.equal((await fetch(`${baseUrl}/api/assistant/status`)).status, 401);
  const session = await login(email, password);
  const otherSession = await login(secondEmail, secondPassword);

  const status = await assistantRequest(session, '/api/assistant/status');
  assert.deepEqual(await status.json(), {
    engine: 'python-rules',
    modelIntegrated: false,
    conversationHistory: true,
  });

  assert.equal((await assistantRequest(session, '/api/assistant/messages', 'POST', { message: '  ' })).status, 400);
  assert.equal((await assistantRequest(session, '/api/assistant/messages', 'POST', { message: 'x'.repeat(2001) })).status, 400);
  assert.equal((await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Olá',
    conversationId: 'not-a-uuid',
  })).status, 400);
  assert.equal((await fetch(`${baseUrl}/api/assistant/messages`, {
    method: 'POST',
    headers: { Cookie: session.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Qual o preço do caderno lilás?' }),
  })).status, 403);

  insertRecordForUser(userId, 'products', {
    name: 'Caderno Lilás',
    sku: 'CAD-LILAS',
    price: 18.9,
    stock: 7,
  });
  insertRecordForUser(userId, 'sales', {
    number: 'PED-123',
    status: 'paid',
    date: '2026-11-20',
    customerEmail: 'private@example.test',
  });
  config.nuvemshopStoreId = '987654';
  saveProducts(config.nuvemshopStoreId, [{
    id: 901,
    name: { pt: 'Bolsa Remota' },
    variants: [{ id: 902, price: '79.90', stock: 2, stock_management: true }],
  }]);
  saveOrders(config.nuvemshopStoreId, [{
    id: 903,
    number: 456,
    payment_status: 'pending',
    shipping_status: 'shipped',
    created_at: '2026-11-19T10:00:00-03:00',
    contact_email: 'private@example.test',
  }]);

  const productResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Qual o preço do caderno lilás?',
  });
  assert.equal(productResponse.status, 201);
  const productResult = await productResponse.json();
  assert.equal(productResult.intent, 'consultar_produto');
  assert.equal(productResult.requiresHuman, false);
  assert.match(productResult.messages[1].content, /Caderno Lilás: R\$ 18,90\./);

  const stockResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Tem estoque do caderno lilás?',
    conversationId: productResult.conversationId,
  });
  assert.equal(stockResponse.status, 201);
  const stockResult = await stockResponse.json();
  assert.equal(stockResult.intent, 'consultar_estoque');
  assert.match(stockResult.messages[1].content, /7 unidade/);

  const remoteProductResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Qual o preço da bolsa remota?',
    conversationId: productResult.conversationId,
  });
  assert.equal(remoteProductResponse.status, 201);
  const remoteProductResult = await remoteProductResponse.json();
  assert.equal(remoteProductResult.intent, 'consultar_produto');
  assert.match(remoteProductResult.messages[1].content, /Bolsa Remota/);
  assert.match(remoteProductResult.messages[1].content, /79,90/);

  const orderResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Qual o status do pedido PED-123?',
    conversationId: productResult.conversationId,
  });
  assert.equal(orderResponse.status, 201);
  const orderResult = await orderResponse.json();
  assert.equal(orderResult.intent, 'consultar_pedido');
  assert.match(orderResult.messages[1].content, /status registrado.*pago/i);
  assert.match(orderResult.messages[1].content, /20\/11\/2026|2026-11-20/);
  assert.equal(orderResult.messages[1].content.includes('private@example.test'), false);

  const remoteOrderResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Qual o prazo do pedido 456?',
    conversationId: productResult.conversationId,
  });
  assert.equal(remoteOrderResponse.status, 201);
  const remoteOrderResult = await remoteOrderResponse.json();
  assert.equal(remoteOrderResult.intent, 'consultar_prazo');
  assert.equal(remoteOrderResult.requiresHuman, true);
  assert.match(remoteOrderResult.messages[1].content, /enviado/i);
  assert.match(remoteOrderResult.messages[1].content, /Não há previsão de entrega/i);
  assert.equal(remoteOrderResult.messages[1].content.includes('private@example.test'), false);

  const faqResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Como faço uma troca?',
    conversationId: productResult.conversationId,
  });
  assert.equal(faqResponse.status, 201);
  const faqResult = await faqResponse.json();
  assert.equal(faqResult.intent, 'faq');
  assert.equal(faqResult.requiresHuman, true);

  const missingProductResponse = await assistantRequest(session, '/api/assistant/messages', 'POST', {
    message: 'Qual o preço da bolsa inexistente?',
    conversationId: productResult.conversationId,
  });
  assert.equal(missingProductResponse.status, 201);
  const missingProductResult = await missingProductResponse.json();
  assert.equal(missingProductResult.intent, 'consultar_produto');
  assert.match(missingProductResult.messages[1].content, /Não encontrei/);
  assert.equal(missingProductResult.requiresHuman, false);

  const ownMessages = await assistantRequest(
    session,
    `/api/assistant/conversations/${productResult.conversationId}/messages`,
  );
  const conversationMessages = (await ownMessages.json()).data;
  assert.equal(conversationMessages.length, 14);
  assert.equal(conversationMessages[8].requiresHuman, 1);
  const otherConversations = await assistantRequest(otherSession, '/api/assistant/conversations');
  assert.deepEqual((await otherConversations.json()).data, []);
  assert.equal((await assistantRequest(
    otherSession,
    `/api/assistant/conversations/${productResult.conversationId}/messages`,
  )).status, 404);

  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM assistant_intents WHERE user_id = ?').get(userId).count, 7);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM assistant_interactions WHERE user_id = ?').get(userId).count, 7);
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM assistant_conversations WHERE user_id = ?').get(userId).count, 1);
});
