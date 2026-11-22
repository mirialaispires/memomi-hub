/* ==========================================================
   config.js — configurações do servidor
   Lê o arquivo .env (na pasta backend) e valida os valores.
   Segredos e credenciais ficam SEMPRE no .env, nunca no código.
   ========================================================== */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(backendDir, '.env') });

const env = process.env.NODE_ENV ?? 'development';
const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const trustProxyHops = Number.parseInt(process.env.TRUST_PROXY_HOPS ?? '0', 10);
const nuvemshopSyncIntervalSetting = process.env.NUVEMSHOP_SYNC_INTERVAL_MINUTES ?? '15';
const nuvemshopSyncIntervalMinutes = Number.parseInt(nuvemshopSyncIntervalSetting, 10);

if (!['development', 'production', 'test'].includes(env)) {
  throw new Error(`NODE_ENV inválido no arquivo .env: "${env}". Use development, production ou test.`);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT inválida no arquivo .env. Use um número entre 1 e 65535 (ex.: 3000).');
}
if (!Number.isInteger(trustProxyHops) || trustProxyHops < 0 || trustProxyHops > 10) {
  throw new Error('TRUST_PROXY_HOPS inválido. Use 0 ou a quantidade exata de proxies confiáveis (1 a 10).');
}
if (!/^\d+$/.test(nuvemshopSyncIntervalSetting)
  || !Number.isInteger(nuvemshopSyncIntervalMinutes)
  || nuvemshopSyncIntervalMinutes < 1 || nuvemshopSyncIntervalMinutes > 1440) {
  throw new Error('NUVEMSHOP_SYNC_INTERVAL_MINUTES inválido. Use um número entre 1 e 1440.');
}

export const config = {
  env,
  isProduction: env === 'production',
  port,
  host: process.env.HOST ?? '127.0.0.1',
  trustProxyHops,
  backendDir,
  databasePath: path.resolve(backendDir, process.env.DATABASE_PATH ?? 'data/memomi.sqlite'),
  sessionSecret: process.env.SESSION_SECRET ?? '',
  pythonBin: process.env.PYTHON_BIN ?? (process.platform === 'win32' ? 'python' : 'python3'),
  nuvemshopAccessToken: process.env.NUVEMSHOP_ACCESS_TOKEN?.trim() ?? '',
  nuvemshopStoreId: process.env.NUVEMSHOP_STORE_ID?.trim() ?? '',
  nuvemshopSyncIntervalMinutes,
  frontendDir: path.resolve(backendDir, process.env.FRONTEND_DIR ?? '..'),
};
