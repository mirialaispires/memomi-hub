const form = document.getElementById('login-form');
const emailInput = document.getElementById('login-email');
const passwordInput = document.getElementById('login-password');
const passwordToggle = document.getElementById('toggle-password');
const submitButton = document.getElementById('login-submit');
const submitLabel = document.getElementById('login-submit-label');
const errorMessage = document.getElementById('login-error');
let csrfToken = '';

function activateDemoMode(message = 'Modo demonstrativo ativado. Você pode navegar pelo protótipo local.') {
  window.__memomiDemoMode__ = true;
  document.body.dataset.demo = 'true';
  const banner = document.createElement('div');
  banner.className = 'demo-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `<strong>Modo demonstrativo</strong><span>${message}</span>`;
  const existing = document.getElementById('demo-banner');
  if (existing) existing.remove();
  document.body.prepend(banner);
  banner.id = 'demo-banner';
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

async function initializeLogin() {
  try {
    const sessionResponse = await fetch('/api/auth/me', { headers: { Accept: 'application/json' } });
    if (sessionResponse.ok) {
      window.location.replace('/');
      return;
    }
    if (sessionResponse.status !== 401) {
      throw new Error('Não foi possível verificar sua sessão.');
    }

    const csrfResponse = await fetch('/api/auth/csrf', { headers: { Accept: 'application/json' } });
    if (!csrfResponse.ok) throw new Error('Não foi possível preparar o acesso seguro.');
    const csrfData = await csrfResponse.json();
    csrfToken = csrfData.csrfToken;
    if (typeof csrfToken !== 'string' || !csrfToken) {
      throw new Error('Não foi possível preparar o acesso seguro.');
    }

    submitLabel.textContent = 'Entrar';
    submitButton.disabled = false;
  } catch (error) {
    console.warn('Login em modo demonstrativo:', error);
    activateDemoMode('Backend indisponível no momento. Prototipo local ativado.');
    submitLabel.textContent = 'Entrar em demo';
    submitButton.disabled = false;
  }
}

passwordToggle.addEventListener('click', () => {
  const reveal = passwordInput.type === 'password';
  passwordInput.type = reveal ? 'text' : 'password';
  passwordToggle.textContent = reveal ? 'Ocultar' : 'Mostrar';
  passwordToggle.setAttribute('aria-label', reveal ? 'Ocultar senha' : 'Mostrar senha');
  passwordToggle.setAttribute('aria-pressed', String(reveal));
  passwordInput.focus();
});

form.addEventListener('input', () => {
  errorMessage.hidden = true;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;

  if (window.__memomiDemoMode__) {
    window.location.assign('/');
    return;
  }

  const email = emailInput.value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    emailInput.setCustomValidity('Informe um e-mail válido.');
    emailInput.reportValidity();
    emailInput.setCustomValidity('');
    return;
  }

  submitButton.disabled = true;
  submitLabel.textContent = 'Entrando...';
  errorMessage.hidden = true;

  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ email, password: passwordInput.value }),
    });
    const result = await response.json();

    if (response.status === 401) {
      showError('E-mail ou senha inválidos. Confira seus dados e tente novamente.');
      passwordInput.value = '';
      passwordInput.focus();
      return;
    }
    if (response.status === 429) {
      showError(result.error ?? 'Muitas tentativas. Tente novamente mais tarde.');
      return;
    }
    if (response.status === 403) {
      showError('Sua sessão expirou. Atualize a página e tente novamente.');
      return;
    }
    if (!response.ok) {
      throw new Error('O servidor não conseguiu concluir o acesso.');
    }

    window.location.assign('/');
  } catch (error) {
    console.error('Não foi possível autenticar:', error);
    showError('Não foi possível concluir o acesso. Tente novamente em instantes.');
  } finally {
    submitButton.disabled = false;
    submitLabel.textContent = 'Entrar';
  }
});

initializeLogin();
