/* ==========================================================
   app.js — ponto de entrada da aplicação
   Cada módulo é carregado separadamente. Se algum arquivo estiver
   faltando ou com erro, o resto do sistema continua funcionando e
   aparece um aviso dizendo quais arquivos têm problema (em vez de
   a tela ficar em branco).
   ========================================================== */

const failures = [];

// Carrega um arquivo JavaScript. Se falhar, guarda o motivo e segue em frente.
async function load(path) {
  try {
    return await import(path);
  } catch (error) {
    console.error(`Não foi possível carregar ${path}:`, error);
    failures.push(`js/${path.replace('./', '')} (ou um arquivo que ele usa) não foi encontrado ou tem erro`);
    return null;
  }
}

// Carrega o arquivo e executa a função que inicia aquela tela
async function start(path, initName) {
  const module = await load(path);
  if (!module) return null;
  try {
    await module[initName]();
  } catch (error) {
    console.error(`Erro ao iniciar ${path}:`, error);
    failures.push(`js/${path.replace('./', '')}: erro ao iniciar (${error.message}). O index.html pode estar desatualizado.`);
  }
  return module;
}

// Aviso visível quando algo não carregou
function showBootError(list) {
  const box = document.createElement('div');
  box.setAttribute('role', 'alert');
  box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:300;max-width:720px;margin:0 auto;'
    + 'padding:14px 18px;background:#FDF0F5;border:1px solid #F2B8CD;border-radius:16px;'
    + 'box-shadow:0 8px 30px rgba(0,0,0,.15);font:14px/1.5 system-ui,sans-serif;color:#3B2F33;';

  const title = document.createElement('strong');
  title.textContent = 'Parte do sistema não carregou.';
  const items = document.createElement('ul');
  items.style.cssText = 'margin:8px 0;padding-left:20px;';
  list.forEach((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    items.append(item);
  });
  const help = document.createElement('p');
  help.textContent = 'Abra o Console do navegador para ver os detalhes técnicos.';
  box.append(title, items, help);
  document.body.append(box);
}

async function startApp() {
  const auth = await load('./auth.js');
  if (!auth) return;
  try {
    if (!await auth.initAuth()) return;
  } catch (error) {
    console.error('Não foi possível validar o acesso ao aplicativo:', error);
    showBootError(['Não foi possível validar sua sessão. Atualize a página ou tente novamente mais tarde.']);
    return;
  }

  // Remove registros de demonstração persistidos por versões antigas.
  const storage = await load('./storage.js');
  if (storage) {
    try {
      await storage.initStorage();
    } catch (error) {
      console.error('Erro ao iniciar o armazenamento:', error);
    }
  }

  await start('./navigation.js', 'initNavigation');
  await start('./settings.js', 'initSettings'); // aplica nome, logo e cores antes das telas
  await start('./products.js', 'initProducts');
  await start('./customers.js', 'initCustomers');
  await start('./sales.js', 'initSales');
  await start('./stock.js', 'initStock');
  await start('./financial.js', 'initFinancial');
  await start('./reports.js', 'initReports');
  await start('./integrations.js', 'initIntegrations');
  await start('./assistant.js', 'initAssistant');
  await start('./dashboard.js', 'initDashboard');

  if (failures.length > 0) showBootError(failures);
}

startApp();