/* ==========================================================
   form-helpers.js — funções compartilhadas por formulários
   Evita repetir o mesmo código em clientes, vendas, financeiro...
   ========================================================== */

// Lê os campos de um formulário e devolve { campo: valor }
export function readForm(form, fields) {
  return Object.fromEntries(fields.map((f) => [f, form.elements[f].value.trim()]));
}

// Mostra (ou limpa) a mensagem de erro embaixo de cada campo.
// Cada mensagem fica num <p id="{idPrefix}-{campo}-error"> no HTML.
export function showFieldErrors(form, fields, errors, idPrefix) {
  fields.forEach((field) => {
    const input = form.elements[field];
    const box = document.getElementById(`${idPrefix}-${field}-error`);
    const message = errors[field];
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    box.textContent = message ?? '';
    box.hidden = !message;
  });
  const firstWithError = fields.find((f) => errors[f]);
  if (firstWithError) form.elements[firstWithError].focus();
}
