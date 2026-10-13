import { showToast } from './ui.js';

window.addEventListener('pageshow', (event) => {
  if (event.persisted) window.location.reload();
});

async function readResponse(response, description) {
  if (!response.ok) throw new Error(description);
  return response.json();
}

export async function initAuth() {
  const sessionResponse = await fetch('/api/auth/me', {
    headers: { Accept: 'application/json' },
  });
  if (sessionResponse.status === 401) {
    window.location.replace('/login');
    return false;
  }
  const session = await readResponse(sessionResponse, 'Não foi possível validar a sessão.');
  if (!session.user) {
    window.location.replace('/login');
    return false;
  }

  const csrfResponse = await fetch('/api/auth/csrf', {
    headers: { Accept: 'application/json' },
  });
  const csrf = await readResponse(csrfResponse, 'Não foi possível preparar a sessão segura.');
  if (typeof csrf.csrfToken !== 'string' || !csrf.csrfToken) {
    throw new Error('O servidor não forneceu um token de segurança válido.');
  }

  const logoutButton = document.getElementById('btn-logout');
  logoutButton.title = 'Sair';
  logoutButton.addEventListener('click', async () => {
    logoutButton.disabled = true;
    try {
      const response = await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrf.csrfToken },
      });
      if (response.status === 401) {
        window.location.replace('/login');
        return;
      }
      if (!response.ok) throw new Error('O servidor não conseguiu encerrar a sessão.');
      window.location.replace('/login');
    } catch (error) {
      console.error('Não foi possível encerrar a sessão:', error);
      showToast('Não foi possível sair agora. Tente novamente.', 'error');
      logoutButton.disabled = false;
    }
  });

  return true;
}
