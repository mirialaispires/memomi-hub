/* ==========================================================
   customers.js — tela de Clientes (CRM simples)
   Lista, cadastro, edição, exclusão, busca e página de detalhes
   com histórico de compras (calculado a partir das vendas).
   Dados: sempre via storage.js.
   ========================================================== */

import * as storage from './storage.js';
import { formatCurrency, formatDate, escapeHtml, normalizeText, debounce } from './utils.js';
import { showToast, confirmDialog } from './ui.js';
import { readForm, showFieldErrors } from './form-helpers.js';
import { PAYMENT_LABELS, SALE_STATUS } from './constants.js';

const $ = (id) => document.getElementById(id);

const els = {
  listView: $('customers-list-view'), detailView: $('customer-detail-view'), detail: $('customer-detail'),
  body: $('customers-body'), tableWrap: $('customers-table-wrap'), feedback: $('customers-feedback'),
  search: $('customers-search'), filterStatus: $('customers-filter-status'),
  btnNew: $('btn-new-customer'), btnBack: $('btn-back-customers'),
  dialog: $('customer-dialog'), dialogTitle: $('customer-dialog-title'),
  form: $('customer-form'), btnSave: $('cf-save'),
};

const FIELDS = ['name', 'phone', 'email', 'status'];
const EMPTY_STATS = { count: 0, total: 0, lastDate: '' };

const state = {
  view: 'loading',   // 'loading' | 'error' | 'ready'
  customers: [],
  sales: [],
  filters: { search: '', status: '' },
  editingId: null,   // null = criando cliente novo
  detailId: null,    // id do cliente aberto na página de detalhes (null = mostrando a lista)
};

/* ---------- Dados ---------- */

async function loadData() {
  try {
    [state.customers, state.sales] = await Promise.all([storage.getAll('customers'), storage.getAll('sales')]);
    state.view = 'ready';
  } catch (error) {
    console.error('Erro ao carregar clientes:', error);
    state.view = 'error';
  }
  render();
}

// Resumo de compras por cliente. Vendas canceladas não contam.
function buildStats() {
  const stats = new Map();
  state.sales.filter((s) => s.status !== 'cancelled').forEach((sale) => {
    const current = stats.get(sale.customerId) ?? { ...EMPTY_STATS };
    current.count += 1;
    if (sale.total == null) current.total = null;
    else if (current.total !== null) current.total += sale.total;
    if (sale.date > current.lastDate) current.lastDate = sale.date; // datas AAAA-MM-DD comparam como texto
    stats.set(sale.customerId, current);
  });
  return stats;
}

function getVisibleCustomers() {
  const { search, status } = state.filters;
  const query = normalizeText(search);
  return state.customers
    .filter((c) =>
      (!query || normalizeText(`${c.name} ${c.phone} ${c.email}`).includes(query)) &&
      (!status || c.status === status))
    .sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'pt-BR'));
}

const statusBadge = (status) => status === 'active'
  ? '<span class="badge badge--ok">Ativo</span>'
  : status === 'inactive'
    ? '<span class="badge badge--neutral">Inativo</span>'
    : '<span class="badge badge--neutral">Não informado</span>';

/* ---------- Renderização ---------- */

function render() {
  const inDetail = state.detailId !== null;
  els.listView.hidden = inDetail;
  els.detailView.hidden = !inDetail;
  if (inDetail) renderDetail();
  else renderList();
}

function renderList() {
  const customers = getVisibleCustomers();
  const showTable = state.view === 'ready' && customers.length > 0;
  els.tableWrap.hidden = !showTable;
  if (showTable) {
    const stats = buildStats();
    els.body.innerHTML = customers.map((c) => rowTemplate(c, stats.get(c.id) ?? EMPTY_STATS)).join('');
  } else {
    els.body.innerHTML = '';
  }
  els.feedback.innerHTML = showTable ? '' : feedbackTemplate();
}

function rowTemplate(c, stats) {
  const name = escapeHtml(c.name || 'Não informado');
  const button = (action, icon, label) =>
    `<button class="icon-btn" type="button" data-action="${action}" aria-label="${label} ${name}" title="${label}"><svg class="icon" aria-hidden="true"><use href="#${icon}"/></svg></button>`;

  const actions = c.source === 'nuvemshop'
    ? button('view', 'i-eye', 'Ver histórico de')
    : `${button('view', 'i-eye', 'Ver histórico de')}${button('edit', 'i-edit', 'Editar')}${button('delete', 'i-trash', 'Excluir')}`;
  return `<tr data-id="${escapeHtml(c.id)}">
    <td data-label="Cliente"><strong>${name}</strong></td>
    <td data-label="Telefone">${escapeHtml(c.phone || '—')}</td>
    <td data-label="E-mail">${escapeHtml(c.email || '—')}</td>
    <td data-label="Compras">${stats.count}</td>
    <td data-label="Última compra">${stats.lastDate ? formatDate(stats.lastDate) : '—'}</td>
    <td data-label="Status">${statusBadge(c.status)}</td>
    <td data-label="Ações" class="actions">${actions}</td>
  </tr>`;
}

function feedbackTemplate() {
  if (state.view === 'loading') {
    return '<div class="empty-state" role="status"><p>Carregando clientes...</p></div>';
  }
  if (state.view === 'error') {
    return `<div class="empty-state" role="alert"><h2>Não foi possível carregar os clientes</h2>
      <p>Tente novamente. Se continuar, abra o Console (F12) para ver o erro.</p>
      <button class="btn btn--secondary" type="button" data-action="retry">Tentar novamente</button></div>`;
  }
  if (state.customers.length === 0) {
    return `<div class="empty-state"><h2>Você ainda não possui clientes cadastrados.</h2>
      <p>Cadastre o primeiro para acompanhar as compras dele.</p>
      <button class="btn btn--primary" type="button" data-action="new">+ Cadastrar primeiro cliente</button></div>`;
  }
  return `<div class="empty-state"><h2>Nenhum cliente encontrado</h2>
    <p>Nenhum cliente combina com a busca ou com o filtro.</p>
    <button class="btn btn--secondary" type="button" data-action="clear-filters">Limpar filtros</button></div>`;
}

/* ---------- Página de detalhes ---------- */

function renderDetail() {
  const customer = state.customers.find((c) => c.id === state.detailId);
  if (!customer) { // cliente não existe mais: volta para a lista
    state.detailId = null;
    render();
    return;
  }

  const purchases = state.sales
    .filter((s) => s.customerId === customer.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const stats = buildStats().get(customer.id) ?? EMPTY_STATS;

  // Produtos comprados (soma das quantidades, sem vendas canceladas)
  const bought = new Map();
  purchases.filter((s) => s.status !== 'cancelled').forEach((sale) =>
    sale.items.forEach((item) => bought.set(item.name, (bought.get(item.name) ?? 0) + item.quantity)));

  const productsList = bought.size
    ? `<ul class="plain-list">${[...bought].map(([name, qty]) =>
        `<li><span>${escapeHtml(name)}</span><span class="muted">× ${qty}</span></li>`).join('')}</ul>`
    : '<p class="muted">Nenhum produto comprado ainda.</p>';

  const purchasesTable = purchases.length
    ? `<div class="table-wrap"><table class="table">
        <thead><tr><th scope="col">Pedido</th><th scope="col">Data</th><th scope="col">Valor</th><th scope="col">Pagamento</th><th scope="col">Status</th></tr></thead>
        <tbody>${purchases.map(purchaseRow).join('')}</tbody></table></div>`
    : '<p class="muted">Este cliente ainda não tem compras registradas.</p>';

  els.detail.innerHTML = `<div class="detail">
    <div class="detail__header">
      <div class="detail__title"><h2>${escapeHtml(customer.name || 'Não informado')}</h2>${statusBadge(customer.status)}</div>
      ${customer.source === 'nuvemshop' ? '' : '<button class="btn btn--secondary" type="button" data-action="edit-detail">Editar cliente</button>'}
    </div>

    <div class="stat-grid">
      <div class="stat-card"><p class="stat-card__label">Total gasto</p><p class="stat-card__value">${formatCurrency(stats.total)}</p></div>
      <div class="stat-card"><p class="stat-card__label">Compras</p><p class="stat-card__value">${stats.count}</p></div>
      <div class="stat-card"><p class="stat-card__label">Última compra</p><p class="stat-card__value">${stats.lastDate ? formatDate(stats.lastDate) : '—'}</p></div>
    </div>

    <div class="detail-grid">
      <section class="panel"><h3>Dados pessoais</h3>
        <dl class="data-list">
          <dt>Telefone</dt><dd>${escapeHtml(customer.phone || '—')}</dd>
          <dt>E-mail</dt><dd>${escapeHtml(customer.email || '—')}</dd>
          <dt>Cliente desde</dt><dd>${formatDate(customer.createdAt) || '—'}</dd>
        </dl>
      </section>
      <section class="panel"><h3>Produtos comprados</h3>${productsList}</section>
    </div>

    <section class="panel"><h3>Compras</h3>${purchasesTable}</section>
  </div>`;
}

function purchaseRow(sale) {
  const status = SALE_STATUS[sale.status] ?? { label: sale.status || 'Não informado', badge: 'badge--neutral' };
  return `<tr>
    <td data-label="Pedido"><strong>${escapeHtml(sale.number)}</strong></td>
    <td data-label="Data">${formatDate(sale.date) || '—'}</td>
    <td data-label="Valor">${formatCurrency(sale.total)}</td>
    <td data-label="Pagamento">${escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod ?? 'Não informado')}</td>
    <td data-label="Status"><span class="badge ${status.badge}">${escapeHtml(status.label)}</span></td>
  </tr>`;
}

/* ---------- Formulário ---------- */

function openForm(customer = null) {
  state.editingId = customer?.id ?? null;
  els.form.reset();
  els.dialogTitle.textContent = customer ? 'Editar cliente' : 'Novo cliente';

  const values = customer ?? { status: 'active' };
  FIELDS.forEach((field) => { els.form.elements[field].value = values[field] ?? ''; });

  showFieldErrors(els.form, FIELDS, {}, 'cf');
  els.dialog.showModal();
  els.form.elements.name.focus();
}

function validate(raw) {
  const errors = {};
  if (!raw.name) errors.name = 'Informe o nome do cliente.';
  if (raw.phone && raw.phone.replace(/\D/g, '').length < 10) {
    errors.phone = 'Informe o telefone com DDD. Ex.: (11) 99999-9999';
  }
  if (raw.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.email)) {
    errors.email = 'Informe um e-mail válido. Ex.: nome@email.com';
  }
  return errors;
}

async function handleSubmit(event) {
  event.preventDefault();

  const raw = readForm(els.form, FIELDS);
  const errors = validate(raw);
  if (Object.keys(errors).length > 0) {
    showFieldErrors(els.form, FIELDS, errors, 'cf');
    return;
  }
  showFieldErrors(els.form, FIELDS, {}, 'cf');

  els.btnSave.disabled = true;
  try {
    if (state.editingId) {
      await storage.update('customers', state.editingId, raw);
      showToast('Cliente atualizado com sucesso.');
    } else {
      await storage.create('customers', raw);
      showToast('Cliente cadastrado com sucesso.');
    }
    els.dialog.close();
    await loadData();
  } catch (error) {
    console.error(error);
    showToast(error.message, 'error');
  } finally {
    els.btnSave.disabled = false;
  }
}

/* ---------- Ações ---------- */

function openDetail(id) {
  state.detailId = id;
  render();
  window.scrollTo(0, 0);
}

function closeDetail() {
  state.detailId = null;
  render();
}

async function deleteCustomer(customer) {
  const confirmed = await confirmDialog({
    title: 'Excluir cliente',
    message: `Deseja excluir "${customer.name}"? As vendas dele continuam registradas, mas ficam sem cliente vinculado.`,
    confirmText: 'Excluir',
  });
  if (!confirmed) return;
  try {
    await storage.remove('customers', customer.id);
    await loadData();
    showToast('Cliente excluído com sucesso.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function handleTableClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const customer = state.customers.find((c) => c.id === button.closest('tr').dataset.id);
  if (!customer) return;

  if (button.dataset.action === 'view') openDetail(customer.id);
  if (button.dataset.action === 'edit') openForm(customer);
  if (button.dataset.action === 'delete') deleteCustomer(customer);
}

function handleDetailClick(event) {
  if (event.target.closest('[data-action="edit-detail"]')) {
    openForm(state.customers.find((c) => c.id === state.detailId));
  }
}

function resetFilters() {
  state.filters = { search: '', status: '' };
  els.search.value = '';
  els.filterStatus.value = '';
  render();
}

function handleFeedbackClick(event) {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'new') openForm();
  if (action === 'retry') loadData();
  if (action === 'clear-filters') resetFilters();
}

/* ---------- Inicialização ---------- */

function setFilter(key, value) {
  state.filters[key] = value;
  render();
}

export async function initCustomers() {
  els.btnNew.addEventListener('click', () => openForm());
  els.btnBack.addEventListener('click', closeDetail);
  els.body.addEventListener('click', handleTableClick);
  els.detail.addEventListener('click', handleDetailClick);
  els.feedback.addEventListener('click', handleFeedbackClick);

  els.search.addEventListener('input', debounce((e) => setFilter('search', e.target.value), 200));
  els.filterStatus.addEventListener('change', (e) => setFilter('status', e.target.value));

  els.form.addEventListener('submit', handleSubmit);
  els.dialog.querySelectorAll('[data-close]').forEach((button) =>
    button.addEventListener('click', () => els.dialog.close()));

  // Uma venda muda estoque e compras: recarrega quando os dados mudarem
  document.addEventListener('memomi:data-changed', loadData);

  render(); // mostra "Carregando..."
  await loadData();
}