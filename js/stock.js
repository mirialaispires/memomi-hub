import * as storage from './storage.js';
import { escapeHtml, formatDate, normalizeText, toISODate } from './utils.js';
import { showToast } from './ui.js';

const $ = (id) => document.getElementById(id);
const els = {
  summary: $('stock-summary'),
  search: $('stock-search'),
  status: $('stock-filter-status'),
  category: $('stock-filter-category'),
  table: $('stock-table-wrap'),
  body: $('stock-body'),
  feedback: $('stock-feedback'),
  history: $('stock-history'),
  historyType: $('stock-history-type'),
  dialog: $('stock-dialog'),
  form: $('stock-form'),
  title: $('stock-dialog-title'),
  product: $('sm-product'),
  quantity: $('sm-quantity'),
  quantityLabel: $('sm-quantity-label'),
  reason: $('sm-reason'),
  preview: $('sm-preview'),
  save: $('sm-save'),
};

const state = { products: [], movements: [], productId: null, type: 'in' };
const labels = { in: 'Entrada', out: 'Saída', adjust: 'Ajuste' };

function statusOf(product) {
  if (product.source === 'nuvemshop' && !product.inventoryManaged) {
    return { key: 'neutral', label: 'Não controlado' };
  }
  if (product.stock == null) return { key: 'neutral', label: 'Não informado' };
  if (product.stock <= 0) return { key: 'out', label: 'Esgotado' };
  if (product.source === 'nuvemshop' && product.minStock == null) {
    return { key: 'neutral', label: 'Mínimo não configurado' };
  }
  if (product.stock <= product.minStock) return { key: 'low', label: 'Baixo' };
  return { key: 'ok', label: 'Normal' };
}

async function loadData() {
  try {
    [state.products, state.movements] = await Promise.all([
      storage.getAll('products'),
      storage.getAll('stockMovements'),
    ]);
    fillCategories();
    render();
  } catch (error) {
    console.error('Erro ao carregar o estoque:', error);
    els.table.hidden = true;
    els.feedback.innerHTML = '<div class="empty-state" role="alert"><h2>Não foi possível carregar o estoque</h2><p>Verifique o Console e tente novamente.</p><button class="btn btn--secondary" type="button" data-retry>Recarregar</button></div>';
  }
}

function fillCategories() {
  const selected = els.category.value;
  const categories = [...new Set(state.products.map((product) => product.category).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  els.category.innerHTML = '<option value="">Todas as categorias</option>'
    + categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
  els.category.value = categories.includes(selected) ? selected : '';
}

function render() {
  const query = normalizeText(els.search.value);
  const visible = state.products.filter((product) => {
    const status = statusOf(product).key;
    return (!query || normalizeText(`${product.name ?? ''} ${product.sku ?? ''}`).includes(query))
      && (!els.status.value || status === els.status.value)
      && (!els.category.value || product.category === els.category.value);
  }).sort((a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'pt-BR'));

  const trackedProducts = state.products.filter((product) => !(product.source === 'nuvemshop' && !product.inventoryManaged));
  const low = trackedProducts.filter((product) => product.status === 'active' && product.stock > 0 && product.stock <= product.minStock).length;
  const out = trackedProducts.filter((product) => product.status === 'active'
    && product.stock != null && product.stock <= 0).length;
  els.summary.innerHTML = `<div class="stat-grid">
    <article class="stat-card"><p class="stat-card__label">Produtos ativos</p><p class="stat-card__value">${state.products.filter((p) => p.status === 'active').length}</p></article>
    <article class="stat-card"><p class="stat-card__label">Estoque baixo</p><p class="stat-card__value">${low}</p></article>
    <article class="stat-card"><p class="stat-card__label">Esgotados</p><p class="stat-card__value">${out}</p></article>
  </div>`;
  els.table.hidden = visible.length === 0;
  els.body.innerHTML = visible.map((product) => {
    const status = statusOf(product);
    const nameValue = product.name ?? 'Não informado';
    const name = escapeHtml(nameValue);
    const stockText = product.source === 'nuvemshop' && !product.inventoryManaged
      ? 'Não controlado'
      : product.stock == null ? 'Não informado' : `${product.stock} un.`;
    const actions = product.source === 'nuvemshop' ? '<span class="muted">Gerenciado na Nuvemshop</span>' : '<button class="btn btn--secondary" type="button" data-movement="in">Entrada</button><button class="btn btn--secondary" type="button" data-movement="out">Saída</button><button class="btn btn--secondary" type="button" data-movement="adjust">Ajustar</button>';
    return `<tr data-id="${escapeHtml(product.id)}">
      <td data-label="Produto"><div class="product-cell"><span class="thumb thumb--empty" aria-hidden="true">${escapeHtml(nameValue.charAt(0).toUpperCase())}</span><div class="product-cell__text"><strong>${name}</strong><span class="muted">${escapeHtml(product.sku || 'Sem SKU')}</span></div></div></td>
      <td data-label="Categoria">${escapeHtml(product.category || '—')}</td>
      <td data-label="Estoque atual"><strong>${stockText}</strong></td>
      <td data-label="Mínimo">${product.minStock == null ? '—' : `${product.minStock} un.`}</td>
      <td data-label="Status"><span class="badge badge--${status.key}">${status.label}</span></td>
      <td data-label="Ações" class="actions">${actions}</td>
    </tr>`;
  }).join('');
  els.feedback.innerHTML = visible.length ? '' : `<div class="empty-state"><h2>${state.products.length ? 'Nenhum produto encontrado' : 'Nenhum produto cadastrado'}</h2><p>${state.products.length ? 'Altere a busca ou os filtros.' : 'Cadastre produtos para acompanhar o estoque.'}</p></div>`;
  renderHistory();
}

function renderHistory() {
  const movements = state.movements.filter((movement) => !els.historyType.value || movement.type === els.historyType.value)
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  if (!movements.length) {
    els.history.innerHTML = '<p class="muted">Ainda não há movimentações de estoque.</p>';
    return;
  }
  els.history.innerHTML = `<div class="table-wrap"><table class="table">
    <thead><tr><th scope="col">Data</th><th scope="col">Produto</th><th scope="col">Tipo</th><th scope="col">Quantidade</th><th scope="col">Motivo</th></tr></thead>
    <tbody>${movements.map((movement) => `<tr>
      <td data-label="Data">${formatDate(movement.date)}</td>
      <td data-label="Produto">${escapeHtml(movement.productName || 'Produto removido')}</td>
      <td data-label="Tipo">${labels[movement.type] ?? 'Ajuste'}</td>
      <td data-label="Quantidade">${movement.type === 'adjust' && movement.quantity > 0 ? '+' : ''}${Number(movement.quantity) || 0}</td>
      <td data-label="Motivo">${escapeHtml(movement.reason || '—')}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function openMovement(product, type) {
  state.productId = product.id;
  state.type = type;
  els.title.textContent = `${labels[type]} de estoque`;
  els.product.textContent = `${product.name} — ${product.stock} un. atualmente`;
  els.quantityLabel.textContent = type === 'adjust' ? 'Novo estoque *' : 'Quantidade *';
  els.quantity.min = type === 'adjust' ? '0' : '1';
  els.quantity.value = type === 'adjust' ? String(product.stock) : '';
  els.reason.value = '';
  els.preview.textContent = '';
  clearErrors();
  els.dialog.showModal();
  els.quantity.focus();
}

function clearErrors() {
  for (const field of ['quantity', 'reason']) {
    const input = els.form.elements[field];
    const error = $(`sm-${field}-error`);
    if (error) {
      error.hidden = true;
      error.textContent = '';
    }
    input.removeAttribute('aria-invalid');
  }
}

function showErrors(errors) {
  for (const field of ['quantity', 'reason']) {
    const input = els.form.elements[field];
    const error = $(`sm-${field}-error`);
    if (!error) continue;
    error.textContent = errors[field] || '';
    error.hidden = !errors[field];
    if (errors[field]) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  const field = ['quantity', 'reason'].find((name) => errors[name]);
  if (field) els.form.elements[field].focus();
}

function updatePreview() {
  const product = state.products.find((item) => item.id === state.productId);
  const quantity = Number(els.quantity.value);
  if (!product || !Number.isInteger(quantity) || quantity < (state.type === 'adjust' ? 0 : 1)) {
    els.preview.textContent = '';
    return;
  }
  const result = state.type === 'in' ? product.stock + quantity
    : state.type === 'out' ? product.stock - quantity : quantity;
  els.preview.textContent = `Estoque após a movimentação: ${result} un.`;
}

async function saveMovement(event) {
  event.preventDefault();
  const product = state.products.find((item) => item.id === state.productId);
  const quantity = Number(els.quantity.value);
  const reason = els.reason.value.trim();
  const errors = {};
  if (!product) errors.quantity = 'O produto selecionado não está mais disponível.';
  else if (!Number.isInteger(quantity) || quantity < (state.type === 'adjust' ? 0 : 1)) errors.quantity = state.type === 'adjust' ? 'Informe um estoque inteiro igual ou maior que zero.' : 'Informe uma quantidade inteira maior que zero.';
  else if (state.type === 'out' && quantity > product.stock) errors.quantity = `Estoque insuficiente. Disponível: ${product.stock} un.`;
  if (!reason) errors.reason = 'Informe o motivo da movimentação.';
  if (Object.keys(errors).length) return showErrors(errors);
  clearErrors();

  const newStock = state.type === 'in' ? product.stock + quantity
    : state.type === 'out' ? product.stock - quantity : quantity;
  const movementQuantity = state.type === 'adjust' ? newStock - product.stock : quantity;
  els.save.disabled = true;
  try {
    await storage.update('products', product.id, { stock: newStock });
    await storage.create('stockMovements', {
      productId: product.id, productName: product.name, type: state.type,
      quantity: movementQuantity, reason, date: toISODate(),
    });
    els.dialog.close();
    await loadData();
    document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    showToast('Movimentação registrada com sucesso.');
  } catch (error) {
    console.error('Erro ao registrar movimentação de estoque:', error);
    showToast(error.message, 'error');
  } finally {
    els.save.disabled = false;
  }
}

export async function initStock() {
  for (const id of ['stock-search', 'stock-filter-status', 'stock-filter-category']) {
    $(id).addEventListener(id === 'stock-search' ? 'input' : 'change', render);
  }
  els.historyType.addEventListener('change', renderHistory);
  els.body.addEventListener('click', (event) => {
    const button = event.target.closest('[data-movement]');
    const product = state.products.find((item) => item.id === button?.closest('tr')?.dataset.id);
    if (button && product) openMovement(product, button.dataset.movement);
  });
  els.feedback.addEventListener('click', (event) => {
    if (event.target.closest('[data-retry]')) loadData();
  });
  els.form.addEventListener('submit', saveMovement);
  els.quantity.addEventListener('input', updatePreview);
  els.dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => els.dialog.close()));
  document.addEventListener('memomi:data-changed', loadData);
  await loadData();
}
