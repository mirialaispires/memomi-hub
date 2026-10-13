/* ==========================================================
   ui.js — componentes de interface reutilizáveis
   Toast (mensagem rápida) e ConfirmDialog (confirmação).
   Qualquer módulo pode importar daqui.
   ========================================================== */

// Mostra uma mensagem rápida. type: 'success' | 'error'
export function showToast(message, type = 'success') {
  const container = document.getElementById('toast-container');
  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  toast.textContent = `${type === 'success' ? '✓' : '⚠'} ${message}`;
  container.append(toast);

  setTimeout(() => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// Pergunta antes de uma ação perigosa. Devolve true (confirmou) ou false (cancelou).
// Uso: if (await confirmDialog({ title: '...', message: '...' })) { ... }
export function confirmDialog({ title, message, confirmText = 'Confirmar' }) {
  const dialog = document.getElementById('confirm-dialog');
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-message').textContent = message;
  document.getElementById('confirm-ok').textContent = confirmText;

  return new Promise((resolve) => {
    dialog.returnValue = 'cancel'; // Esc ou clicar em "Cancelar" mantém "cancel"
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
  });
}
