import { escapeHtml } from './utils.js';
import { showToast } from './ui.js';

const integrations = [
  { name: 'PagBank', category: 'Pagamentos', requirements: 'A integração requer credenciais seguras do PagBank, processamento no servidor e confirmação de pagamentos por webhook.' },
  { name: 'WhatsApp', category: 'Comunicação', requirements: 'A integração requer uma conta WhatsApp Business, credenciais de API protegidas e consentimento dos contatos.' },
  { name: 'Instagram', category: 'Redes sociais', requirements: 'A integração requer uma conta profissional, permissões da Meta e armazenamento seguro de tokens no backend.' },
  { name: 'Banco', category: 'Financeiro', requirements: 'A importação de extratos exige integração bancária autorizada ou envio seguro de arquivos processados no servidor.' },
];

const $ = (id) => document.getElementById(id);
const state = { status: null, loading: false, polling: false };

const STATUS_LABELS = {
  CONNECTED: 'Conectada',
  MISSING_TOKEN: 'Token não configurado',
  MISSING_STORE_ID: 'ID da loja não configurado',
  INVALID_TOKEN: 'Token inválido',
  API_ERROR: 'Não foi possível conectar',
  SYNC_IN_PROGRESS: 'Sincronização em andamento',
};

function relativeTime(value) {
  const timestamp = Date.parse(value ?? '');
  if (!Number.isFinite(timestamp)) return '—';
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return `há ${Math.floor(hours / 24)} d`;
}

function countLabel(counts = {}) {
  return `${counts.products ?? 0} produtos · ${counts.variants ?? 0} variantes · `
    + `${counts.customers ?? 0} clientes · ${counts.orders ?? 0} pedidos · `
    + `${counts.categories ?? 0} categorias`;
}

function nuvemshopCard() {
  const status = state.status?.status ?? 'API_ERROR';
  const label = STATUS_LABELS[status] ?? STATUS_LABELS.API_ERROR;
  const connected = status === 'CONNECTED';
  const sync = state.status?.lastSync;
  const lastSuccessfulSync = state.status?.lastSuccessfulSync;
  const message = state.status?.message
    ?? 'Não foi possível consultar o backend. Tente atualizar o status.';
  const syncText = state.loading || state.status?.isRunning ? 'Atualizando dados...'
    : sync?.status === 'failed' ? 'Não foi possível atualizar os dados.'
      : lastSuccessfulSync?.completedAt
        ? `Última atualização: ${relativeTime(lastSuccessfulSync.completedAt)}`
        : 'Nenhuma sincronização concluída.';

  return `<article class="panel integration-card">
    <h3>Nuvemshop</h3>
    <p class="muted">Loja virtual</p>
    <p class="integration-status" role="status"><strong>Status:</strong> ${escapeHtml(label)}</p>
    <p>${escapeHtml(message)}</p>
    <p class="muted">${escapeHtml(countLabel(state.status?.counts))}</p>
    <p class="muted">${escapeHtml(syncText)}</p>
    ${state.status?.intervalMinutes ? `<p class="muted">Atualização automática a cada ${state.status.intervalMinutes} min</p>` : ''}
    ${sync?.error ? `<p class="field__error" role="alert">${escapeHtml(sync.error)}</p>` : ''}
    <div class="integration-actions">
      <button class="btn btn--secondary" type="button" data-nuvemshop-action="status"${state.loading ? ' disabled' : ''}>Verificar conexão</button>
      <button class="btn btn--primary" type="button" data-nuvemshop-action="sync"${!connected || state.loading ? ' disabled' : ''}>Sincronizar agora</button>
    </div>
  </article>`;
}

async function fetchStatus() {
  const response = await fetch('/api/nuvemshop/status', {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Não foi possível consultar a conexão com a Nuvemshop.');
  return response.json();
}

async function fetchSyncStatus() {
  const response = await fetch('/api/nuvemshop/sync/status', {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Não foi possível consultar o estado da sincronização.');
  return response.json();
}

async function pollSyncStatus() {
  if (state.polling) return;
  state.polling = true;
  try {
    const previousSuccess = state.status?.lastSuccessfulSync?.completedAt;
    const syncStatus = await fetchSyncStatus();
    state.status = { ...(state.status ?? {}), ...syncStatus };
    if (syncStatus.lastSuccessfulSync?.completedAt
      && syncStatus.lastSuccessfulSync.completedAt !== previousSuccess) {
      document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    }
    renderGrid();
  } catch (error) {
    console.error('Erro ao consultar o estado da sincronização:', error);
  } finally {
    state.polling = false;
  }
}

async function refreshStatus() {
  state.loading = true;
  renderGrid();
  try {
    state.status = await fetchStatus();
    state.status = { ...state.status, ...await fetchSyncStatus() };
  } catch (error) {
    console.error('Erro ao consultar o status da Nuvemshop:', error);
    state.status = {
      status: 'API_ERROR',
      message: 'Não foi possível consultar o backend. Tente novamente.',
      counts: state.status?.counts,
      lastSync: state.status?.lastSync,
    };
  } finally {
    state.loading = false;
    renderGrid();
  }
}

async function syncNuvemshop() {
  state.loading = true;
  renderGrid();
  try {
    const csrfResponse = await fetch('/api/auth/csrf', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!csrfResponse.ok) throw new Error('Não foi possível preparar a sincronização segura.');
    const { csrfToken } = await csrfResponse.json();
    if (typeof csrfToken !== 'string' || !csrfToken) {
      throw new Error('O servidor não forneceu o token de segurança.');
    }

    const response = await fetch('/api/nuvemshop/sync', {
      method: 'POST',
      headers: { 'X-CSRF-Token': csrfToken, Accept: 'application/json' },
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error ?? 'A sincronização não foi concluída.');
      error.status = result.status;
      throw error;
    }
    state.status = await fetchStatus();
    state.status = { ...state.status, ...await fetchSyncStatus() };
    document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    showToast('Dados da Nuvemshop sincronizados.');
  } catch (error) {
    console.error('Erro ao sincronizar a Nuvemshop:', error);
    if (error.status === 'SYNC_IN_PROGRESS') {
      await pollSyncStatus();
      return;
    }
    state.status = {
      ...(state.status ?? {}),
      status: error.status === 'INVALID_TOKEN' ? 'INVALID_TOKEN'
        : error.status === 'MISSING_TOKEN' ? 'MISSING_TOKEN'
          : 'API_ERROR',
      message: error.message,
    };
    showToast(error.message, 'error');
  } finally {
    state.loading = false;
    renderGrid();
  }
}

function renderGrid() {
  const grid = $('int-grid');
  grid.innerHTML = `${nuvemshopCard()}${integrations.map((item, index) => `<article class="panel integration-card">
    <h3>${escapeHtml(item.name)}</h3><p class="muted">${escapeHtml(item.category)}</p>
    <p>Disponível após a configuração do backend.</p>
    <button class="btn btn--secondary" type="button" data-integration="${index}">Ver requisitos</button>
  </article>`).join('')}`;
}

export function initIntegrations() {
  const grid = $('int-grid');
  const dialog = $('int-dialog');
  const title = $('int-dialog-title');
  const body = $('int-dialog-body');

  $('int-notice').textContent = 'Produtos, variantes, estoque, preços, imagens, clientes, pedidos e categorias sincronizados ficam salvos no backend e disponíveis nas telas de gestão.';
  renderGrid();
  refreshStatus();
  window.setInterval(pollSyncStatus, 30000);

  grid.addEventListener('click', (event) => {
    const action = event.target.closest('[data-nuvemshop-action]')?.dataset.nuvemshopAction;
    if (action === 'status') {
      refreshStatus();
      return;
    }
    if (action === 'sync') {
      syncNuvemshop();
      return;
    }
    const button = event.target.closest('[data-integration]');
    if (!button) return;
    const item = integrations[Number(button.dataset.integration)];
    if (!item) return;
    title.textContent = `Requisitos: ${item.name}`;
    body.innerHTML = `<p>${escapeHtml(item.requirements)}</p><p class="notice">Nenhuma credencial é solicitada ou armazenada nesta versão.</p>`;
    dialog.showModal();
  });
  dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => dialog.close()));
}
