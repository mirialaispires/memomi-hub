import * as storage from './storage.js';
import { escapeHtml, formatCurrency, formatDate, normalizeText, parseNumber, toISODate } from './utils.js';
import { showToast, confirmDialog } from './ui.js';
import { readForm, showFieldErrors } from './form-helpers.js';
import { PAYMENT_LABELS } from './constants.js';

const $ = (id) => document.getElementById(id);
const els = {
  period: $('fin-period'),
  summary: $('fin-summary'),
  chart: $('fin-chart'),
  search: $('fin-search'),
  type: $('fin-filter-type'),
  status: $('fin-filter-status'),
  table: $('fin-table-wrap'),
  body: $('fin-body'),
  feedback: $('fin-feedback'),
  newExpense: $('btn-new-expense'),
  newIncome: $('btn-new-income'),
  dialog: $('fin-dialog'),
  title: $('fin-dialog-title'),
  form: $('fin-form'),
  save: $('fin-save'),
  categoryList: $('fin-category-list'),
};

const FIELDS = ['description', 'category', 'amount', 'date', 'paymentMethod', 'status', 'notes'];
const state = { transactions: [], settings: {}, type: 'income', editingId: null };
const monthLabels = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

async function loadData() {
  try {
    [state.transactions, state.settings] = await Promise.all([
      storage.getAll('financialTransactions'),
      storage.getSettings(),
    ]);
    fillOptions();
    render();
  } catch (error) {
    console.error('Erro ao carregar o financeiro:', error);
    els.table.hidden = true;
    els.feedback.innerHTML = '<div class="empty-state" role="alert"><h2>Não foi possível carregar os lançamentos</h2><p>Verifique o Console e tente novamente.</p><button class="btn btn--secondary" type="button" data-retry>Recarregar</button></div>';
  }
}

function fillOptions() {
  const current = els.period.value || monthKey();
  const months = Array.from({ length: 12 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - index);
    return { key: monthKey(date), label: date.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) };
  });
  els.period.innerHTML = '<option value="">Todos os períodos</option>'
    + months.map((month) => `<option value="${month.key}">${escapeHtml(month.label)}</option>`).join('');
  els.period.value = months.some((month) => month.key === current) || current === '' ? current : monthKey();
}

function selectedTransactions() {
  const query = normalizeText(els.search.value);
  return state.transactions.filter((transaction) =>
    (!els.period.value || transaction.date.startsWith(els.period.value))
    && (!els.type.value || transaction.type === els.type.value)
    && (!els.status.value || transaction.status === els.status.value)
    && (!query || normalizeText(`${transaction.description} ${transaction.category}`).includes(query)))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.id).localeCompare(String(a.id)));
}

function render() {
  const filtered = selectedTransactions();
  const periodTransactions = state.transactions.filter((transaction) =>
    (!els.period.value || transaction.date.startsWith(els.period.value)));
  const paid = periodTransactions.filter((transaction) => transaction.status === 'paid');
  const income = paid.filter((transaction) => transaction.type === 'income').reduce((total, transaction) => total + transaction.amount, 0);
  const expense = paid.filter((transaction) => transaction.type === 'expense').reduce((total, transaction) => total + transaction.amount, 0);
  const pending = periodTransactions.filter((transaction) => transaction.status === 'pending').length;

  els.summary.innerHTML = `<div class="stat-grid">
    <article class="stat-card"><p class="stat-card__label">Receitas recebidas</p><p class="stat-card__value">${formatCurrency(income)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Despesas pagas</p><p class="stat-card__value">${formatCurrency(expense)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Saldo realizado</p><p class="stat-card__value">${formatCurrency(income - expense)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Lançamentos pendentes</p><p class="stat-card__value">${pending}</p></article>
  </div>`;
  renderChart();
  els.table.hidden = filtered.length === 0;
  els.body.innerHTML = filtered.map(rowTemplate).join('');
  els.feedback.innerHTML = filtered.length ? '' : `<div class="empty-state"><h2>${state.transactions.length ? 'Nenhum lançamento encontrado' : 'Nenhum lançamento cadastrado'}</h2><p>${state.transactions.length ? 'Altere a busca ou os filtros.' : 'Registre receitas e despesas para acompanhar o financeiro.'}</p></div>`;
}

function rowTemplate(transaction) {
  const income = transaction.type === 'income';
  const status = transaction.status === 'paid' ? (income ? 'Recebido' : 'Pago') : 'Pendente';
  return `<tr data-id="${escapeHtml(transaction.id)}">
    <td data-label="Data">${formatDate(transaction.date)}</td>
    <td data-label="Descrição"><strong>${escapeHtml(transaction.description)}</strong>${transaction.notes ? `<br><span class="muted">${escapeHtml(transaction.notes)}</span>` : ''}</td>
    <td data-label="Categoria">${escapeHtml(transaction.category)}</td>
    <td data-label="Pagamento">${escapeHtml(PAYMENT_LABELS[transaction.paymentMethod] ?? transaction.paymentMethod)}</td>
    <td data-label="Valor"><strong>${income ? '+' : '−'} ${formatCurrency(transaction.amount)}</strong></td>
    <td data-label="Status"><span class="badge badge--${transaction.status === 'paid' ? 'ok' : 'low'}">${status}</span></td>
    <td data-label="Ações" class="actions"><button class="icon-btn" type="button" data-action="edit" aria-label="Editar lançamento ${escapeHtml(transaction.description)}" title="Editar">✎</button><button class="icon-btn" type="button" data-action="delete" aria-label="Excluir lançamento ${escapeHtml(transaction.description)}" title="Excluir">×</button></td>
  </tr>`;
}

function renderChart() {
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (5 - index), 1);
    const key = monthKey(date);
    const inMonth = state.transactions.filter((transaction) => transaction.date.startsWith(key) && transaction.status === 'paid');
    return {
      label: `${monthLabels[date.getMonth()]}/${String(date.getFullYear()).slice(-2)}`,
      income: inMonth.filter((transaction) => transaction.type === 'income').reduce((sum, item) => sum + item.amount, 0),
      expense: inMonth.filter((transaction) => transaction.type === 'expense').reduce((sum, item) => sum + item.amount, 0),
    };
  });
  const max = Math.max(1, ...months.flatMap((month) => [month.income, month.expense]));
  els.chart.innerHTML = `<div class="fin-bars">${months.map((month) => `<div class="fin-bars__month">
    <div class="fin-bars__tracks" aria-label="${escapeHtml(month.label)}: receitas ${formatCurrency(month.income)}, despesas ${formatCurrency(month.expense)}">
      <span class="fin-bars__bar fin-bars__bar--income" style="height:${Math.max(month.income ? 3 : 0, month.income / max * 100)}%"></span>
      <span class="fin-bars__bar fin-bars__bar--expense" style="height:${Math.max(month.expense ? 3 : 0, month.expense / max * 100)}%"></span>
    </div><span class="muted">${escapeHtml(month.label)}</span></div>`).join('')}</div>`;
}

function openForm(type, transaction = null) {
  state.type = transaction?.type ?? type;
  state.editingId = transaction?.id ?? null;
  els.form.reset();
  els.title.textContent = `${state.editingId ? 'Editar' : 'Novo'} ${state.type === 'income' ? 'receita' : 'despesa'}`;
  const categories = state.settings.financialCategories?.[state.type] ?? [];
  els.categoryList.innerHTML = categories.map((category) => `<option value="${escapeHtml(category)}"></option>`).join('');
  const values = transaction ?? { date: toISODate(), paymentMethod: 'pix', status: 'paid' };
  FIELDS.forEach((field) => { els.form.elements[field].value = values[field] ?? ''; });
  showFieldErrors(els.form, FIELDS, {}, 'ff');
  els.dialog.showModal();
  els.form.elements.description.focus();
}

function validate(raw) {
  const errors = {};
  if (!raw.description) errors.description = 'Informe a descrição.';
  if (!raw.category) errors.category = 'Informe a categoria.';
  const amount = parseNumber(raw.amount);
  if (!Number.isFinite(amount) || amount <= 0) errors.amount = 'Informe um valor maior que zero.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.date) || Number.isNaN(new Date(`${raw.date}T00:00:00`).getTime())) errors.date = 'Informe uma data válida.';
  if (!PAYMENT_LABELS[raw.paymentMethod]) errors.paymentMethod = 'Selecione a forma de pagamento.';
  if (!['paid', 'pending'].includes(raw.status)) errors.status = 'Selecione uma situação válida.';
  return errors;
}

async function submitForm(event) {
  event.preventDefault();
  const raw = readForm(els.form, FIELDS);
  const errors = validate(raw);
  if (Object.keys(errors).length) return showFieldErrors(els.form, FIELDS, errors, 'ff');
  showFieldErrors(els.form, FIELDS, {}, 'ff');

  const data = { ...raw, type: state.type, amount: parseNumber(raw.amount) };
  const categories = state.settings.financialCategories ?? { income: [], expense: [] };
  const updatedCategories = [...(categories[state.type] ?? [])];
  if (!updatedCategories.includes(data.category)) updatedCategories.push(data.category);
  els.save.disabled = true;
  try {
    await storage.saveSettings({ financialCategories: { ...categories, [state.type]: updatedCategories } });
    if (state.editingId) await storage.update('financialTransactions', state.editingId, data);
    else await storage.create('financialTransactions', data);
    els.dialog.close();
    await loadData();
    document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    showToast(state.editingId ? 'Lançamento atualizado.' : 'Lançamento registrado.');
  } catch (error) {
    console.error('Erro ao salvar lançamento financeiro:', error);
    showToast(error.message, 'error');
  } finally {
    els.save.disabled = false;
  }
}

async function deleteTransaction(transaction) {
  const confirmed = await confirmDialog({
    title: 'Excluir lançamento',
    message: `Deseja excluir "${transaction.description}"? Esta ação não pode ser desfeita.`,
    confirmText: 'Excluir',
  });
  if (!confirmed) return;
  try {
    await storage.remove('financialTransactions', transaction.id);
    await loadData();
    document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    showToast('Lançamento excluído.');
  } catch (error) {
    console.error('Erro ao excluir lançamento financeiro:', error);
    showToast(error.message, 'error');
  }
}

export async function initFinancial() {
  els.period.addEventListener('change', render);
  els.search.addEventListener('input', render);
  els.type.addEventListener('change', render);
  els.status.addEventListener('change', render);
  els.newIncome.addEventListener('click', () => openForm('income'));
  els.newExpense.addEventListener('click', () => openForm('expense'));
  els.body.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    const transaction = state.transactions.find((item) => item.id === button?.closest('tr')?.dataset.id);
    if (!button || !transaction) return;
    if (button.dataset.action === 'edit') openForm(transaction.type, transaction);
    if (button.dataset.action === 'delete') deleteTransaction(transaction);
  });
  els.feedback.addEventListener('click', (event) => {
    if (event.target.closest('[data-retry]')) loadData();
  });
  els.form.addEventListener('submit', submitForm);
  els.dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => els.dialog.close()));
  await loadData();
}
