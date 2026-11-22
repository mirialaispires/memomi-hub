const elements = {
  form: document.getElementById('assistant-form'),
  input: document.getElementById('assistant-input'),
  send: document.getElementById('assistant-send'),
  messages: document.getElementById('assistant-messages'),
  feedback: document.getElementById('assistant-feedback'),
  history: document.getElementById('assistant-history'),
  newConversation: document.getElementById('assistant-new'),
};

let csrfToken = '';
let conversationId = null;
let sending = false;

function showFeedback(message, isError = false) {
  elements.feedback.textContent = message;
  elements.feedback.hidden = !message;
  elements.feedback.classList.toggle('is-error', isError);
}

function appendMessage(message, requiresHuman = false) {
  const article = document.createElement('article');
  article.className = `assistant-message assistant-message--${message.role}`;
  const label = document.createElement('strong');
  label.textContent = message.role === 'user' ? 'Você' : 'Memomi';
  const content = document.createElement('p');
  content.textContent = message.content;
  article.append(label, content);
  if (requiresHuman) {
    const note = document.createElement('span');
    note.className = 'assistant-message__handoff';
    note.textContent = 'Sinalizado para atendimento humano';
    article.append(note);
  }
  elements.messages.append(article);
  elements.messages.scrollTop = elements.messages.scrollHeight;
}

function setCurrentConversation(id) {
  conversationId = id;
  elements.history.value = id ?? '';
}

async function loadConversations(selectedId = null) {
  const response = await fetch('/api/assistant/conversations', {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Não foi possível carregar as conversas.');
  const { data } = await response.json();
  elements.history.replaceChildren(new Option('Conversa atual', ''));
  data.forEach((conversation) => {
    const date = new Date(conversation.updatedAt).toLocaleString('pt-BR');
    elements.history.add(new Option(`Conversa · ${date}`, conversation.id));
  });
  elements.history.value = selectedId ?? '';
}

async function openConversation(id) {
  elements.messages.replaceChildren();
  setCurrentConversation(id);
  if (!id) {
    appendMessage({
      role: 'assistant',
      content: 'Olá! Posso ajudar a consultar produtos, estoque, pedidos e prazos registrados.',
    });
    return;
  }
  const response = await fetch(`/api/assistant/conversations/${encodeURIComponent(id)}/messages`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  if (!response.ok) throw new Error('Não foi possível abrir essa conversa.');
  const { data } = await response.json();
  data.forEach((message, index) => {
    const previousMessage = data[index - 1];
    appendMessage(message, message.role === 'assistant' && previousMessage?.requiresHuman);
  });
}

async function sendMessage(event) {
  event.preventDefault();
  const message = elements.input.value.trim();
  if (!message || sending) return;

  sending = true;
  elements.send.disabled = true;
  showFeedback('');
  try {
    const response = await fetch('/api/assistant/messages', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken,
      },
      body: JSON.stringify({
        message,
        ...(conversationId ? { conversationId } : {}),
      }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Não foi possível enviar a mensagem.');
    setCurrentConversation(result.conversationId);
    result.messages.forEach((item, index) => appendMessage(item, index === 1 && result.requiresHuman));
    elements.input.value = '';
    await loadConversations(result.conversationId);
  } catch (error) {
    showFeedback(error.message, true);
  } finally {
    sending = false;
    elements.send.disabled = false;
    elements.input.focus();
  }
}

export async function initAssistant() {
  if (!elements.form) return;

  try {
    const csrfResponse = await fetch('/api/auth/csrf', { headers: { Accept: 'application/json' } });
    if (!csrfResponse.ok) throw new Error('Não foi possível preparar a sessão segura.');
    const csrf = await csrfResponse.json();
    csrfToken = csrf.csrfToken;
    if (typeof csrfToken !== 'string' || !csrfToken) throw new Error('Token de segurança inválido.');

    await loadConversations();
    await openConversation(null);
  } catch (error) {
    showFeedback(error.message, true);
  }

  elements.form.addEventListener('submit', sendMessage);
  elements.newConversation.addEventListener('click', () => {
    showFeedback('');
    void openConversation(null);
  });
  elements.history.addEventListener('change', async () => {
    try {
      showFeedback('');
      await openConversation(elements.history.value || null);
    } catch (error) {
      showFeedback(error.message, true);
    }
  });
  document.querySelectorAll('[data-assistant-suggestion]').forEach((button) => {
    button.addEventListener('click', () => {
      elements.input.value = button.dataset.assistantSuggestion;
      elements.input.focus();
    });
  });
}
