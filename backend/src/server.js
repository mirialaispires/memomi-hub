/* ==========================================================
   server.js — ponto de entrada do backend
   Para iniciar: npm start (ou npm run dev para reiniciar ao salvar)
   ========================================================== */

import { createApp, checkFrontend } from './app.js';
import { config } from './config.js';
import { closeDatabase } from './database.js';
import { startNuvemshopSyncScheduler, stopNuvemshopSyncScheduler } from './nuvemshop/sync-scheduler.js';

const app = createApp();
checkFrontend();

const server = app.listen(config.port, config.host, () => {
  console.log(`Memomi Hub rodando em http://localhost:${config.port} (${config.env})`);
  console.log(`Teste da API: http://localhost:${config.port}/api/health`);
  console.log('Para parar: Ctrl + C');
  startNuvemshopSyncScheduler();
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`A porta ${config.port} já está em uso. Feche o outro programa ou mude PORT no arquivo backend/.env.`);
  } else {
    console.error('Erro ao iniciar o servidor:', error);
  }
  process.exit(1);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log('\nEncerrando o servidor...');
    const schedulerStopped = stopNuvemshopSyncScheduler();
    server.close(async () => {
      await schedulerStopped;
      closeDatabase();
      process.exit(0);
    });
  });
}
