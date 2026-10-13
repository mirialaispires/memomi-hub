/* ==========================================================
   sales.js — tela de Vendas
   Registrar venda (cliente, produtos, quantidade, desconto,
   pagamento), histórico, detalhes, marcar como paga e cancelar.
   Ao finalizar: gera o número do pedido, baixa o estoque e
   registra a movimentação. Dados: sempre via storage.js.
   ========================================================== */

import * as storage from './storage.js';
import { formatCurrency, formatDate, parseNumber, escapeHtml, normalizeText, debounce, toISODate } from './utils.js';
import { showToast, confirmDialog } from './ui.js';
import { readForm, showFieldErrors } from './form-helpers.js';
import { PAYMENT_LABELS, SALE_STATUS } from './constants.js';

const $ = (id) => document.getElementById(id);

const els = {
  body: $('sales-body'), tableWrap: $('sales-table-wrap'), feedback: $('sales-feedback'),
  search: $('sales-search'), filterStatus: $('sales-filter-status'), filterPayment: $('sales-filter-payment'),
  btnNew: $('btn-new-sale'),
  dialog: $('sale-dialog'), form: $('sale-form'), btnSave: $('sf-save'),
  customerSelect: $('sf-customerId'), productPick: $('sf-productPick'), qtyPick: $('sf-qtyPick'),
  btnAdd: $('sf-add'), items: $('sf-items'), itemsError: $('sf-items-error'),
  subtotal: $('sf-subtotal'), discountView: $('sf-discount-view'), total: $('sf-total'),
  detailDialog: $('sale-detail-dialog'), detailTitle: $('sale-detail-title'),
  detailContent: $('sale-detail-content'), btnPaid: $('sd-paid'), btnCancel: $('sd-cancel'),
  btnRemove: $('sd-remove'),
};

const FIELDS = ['customerId', 'discount', 'paymentMethod', 'status'];

const state = {
  view: 'loading',   // 'loading' | 'error' | 'ready'
  sales: [], customers: [], products: [],
  filters: { search: '', status: '', payment: '' },
  cart: [],          // itens da venda em andamento: [{ productId, quantity }]
  detailId: null,    // venda aberta na janela de detalhes
};

const round2 = (n) => Math.round(n * 100) / 100;
const unitPrice = (product) => product.promoPrice ?? product.price; // usa o preço promocional, se houver
const productOf = (line) => state.products.find((p) => p.id === line.productId);

/* ---------- Dados ---------- */

async function loadData() {
  try {
    [state.sales, state.customers, state.products] = await Promise.all([
      storage.getAll('sales'), storage.getAll('customers'), storage.getAll('products'),
    ]);
    state.view = 'ready';
  } catch (error) {
    console.error('Erro ao carregar vendas:', error);
    state.view = 'error';
  }
  render();
}

// Avisa os outros módulos (produtos, clientes, futuro dashboard) que os dados mudaram.
function notifyDataChanged() {
  document.dispatchEvent(new CustomEvent('memomi:data-changed'));
}

function customerName(sale) {
  if (!sale.customerId) return sale.source === 'nuvemshop' ? 'Não informado' : 'Consumidor final';
  return state.customers.find((c) => c.id === sale.customerId)?.name
    ?? (sale.source === 'nuvemshop' ? 'Não informado' : 'Cliente removido');
}

function nextOrderNumber(sales) {
  const highest = sales.reduce((max, s) => Math.max(max, parseInt(String(s.number).replace(/\D/g, ''), 10) || 0), 0);
  return `PED-${String(highest + 1).padStart(4, '0')}`;
}

function recordMovement(product, type, quantity, reason) {
  return storage.create('stockMovements', {
    productId: product.id, productName: product.name, type, quantity, reason, date: toISODate(),
  });
}

/* ---------- Lista (histórico) ---------- */

function getVisibleSales() {
  const { search, status, payment } = state.filters;
  const query = normalizeText(search);
  return state.sales
    .filter((s) =>
      (!query || normalizeText(`${s.number} ${customerName(s)}`).includes(query)) &&
      (!status || s.status === status) &&
      (!payment || s.paymentMethod === payment))
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))
      || String(b.number ?? '').localeCompare(String(a.number ?? '')));
}

const statusBadge = (status) => {
  const info = SALE_STATUS[status] ?? { label: status || 'Não informado', badge: 'badge--neutral' };
  return `<span class="badge ${info.badge}">${escapeHtml(info.label)}</span>`;
};

function render() {
  const sales = getVisibleSales();
  const showTable = state.view === 'ready' && sales.length > 0;
  els.tableWrap.hidden = !showTable;
  els.body.innerHTML = showTable ? sales.map(rowTemplate).join('') : '';
  els.feedback.innerHTML = showTable ? '' : feedbackTemplate();
}

function rowTemplate(sale) {
  return `<tr data-id="${escapeHtml(sale.id)}">
    <td data-label="Pedido"><strong>${escapeHtml(sale.number)}</strong></td>
    <td data-label="Cliente">${escapeHtml(customerName(sale))}</td>
    <td data-label="Data">${formatDate(sale.date) || '—'}</td>
    <td data-label="Valor"><strong>${formatCurrency(sale.total)}</strong></td>
    <td data-label="Pagamento">${escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod ?? 'Não informado')}</td>
    <td data-label="Status">${statusBadge(sale.status)}</td>
    <td data-label="Ações" class="actions"><button class="icon-btn" type="button" data-action="view" aria-label="Ver detalhes do pedido ${escapeHtml(sale.number)}" title="Ver detalhes"><svg class="icon" aria-hidden="true"><use href="#i-eye"/></svg></button></td>
  </tr>`;
}

function feedbackTemplate() {
  if (state.view === 'loading') {
    return '<div class="empty-state" role="status"><p>Carregando vendas...</p></div>';
  }
  if (state.view === 'error') {
    return `<div class="empty-state" role="alert"><h2>Não foi possível carregar as vendas</h2>
      <p>Tente novamente. Se continuar, abra o Console (F12) para ver o erro.</p>
      <button class="btn btn--secondary" type="button" data-action="retry">Tentar novamente</button></div>`;
  }
  if (state.sales.length === 0) {
    return `<div class="empty-state"><h2>Você ainda não registrou nenhuma venda.</h2>
      <p>Registre a primeira para acompanhar o faturamento.</p>
      <button class="btn btn--primary" type="button" data-action="new">+ Registrar primeira venda</button></div>`;
  }
  return `<div class="empty-state"><h2>Nenhuma venda encontrada</h2>
    <p>Nenhuma venda combina com a busca ou com os filtros.</p>
    <button class="btn btn--secondary" type="button" data-action="clear-filters">Limpar filtros</button></div>`;
}

/* ---------- Nova venda: carrinho ---------- */

async function openForm() {
  await loadData(); // garante clientes, produtos e estoque atualizados
  state.cart = [];
  els.form.reset();

  els.customerSelect.innerHTML = '<option value="">Consumidor final</option>' + state.customers
    .filter((c) => c.status === 'active' && c.source !== 'nuvemshop')
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');

  els.productPick.innerHTML = '<option value="">Selecione um produto</option>' + state.products
    .filter((p) => p.status === 'active' && p.source !== 'nuvemshop')
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((p) => {
      const soldOut = p.stock <= 0;
      const label = `${p.name} — ${formatCurrency(unitPrice(p))} (${soldOut ? 'esgotado' : `${p.stock} em estoque`})`;
      return `<option value="${escapeHtml(p.id)}"${soldOut ? ' disabled' : ''}>${escapeHtml(label)}</option>`;
    }).join('');

  showErrors({});
  renderCart();
  els.dialog.showModal();
  els.customerSelect.focus();
}

function setItemsError(message) {
  els.itemsError.textContent = message ?? '';
  els.itemsError.hidden = !message;
}

function addToCart() {
  const product = state.products.find((p) => p.id === els.productPick.value);
  const quantity = Number(els.qtyPick.value);

  if (!product) return setItemsError('Selecione um produto para adicionar.');
  if (!Number.isInteger(quantity) || quantity < 1) return setItemsError('Informe uma quantidade inteira maior que zero.');

  const existing = state.cart.find((l) => l.productId === product.id);
  const newQuantity = (existing?.quantity ?? 0) + quantity;
  if (newQuantity > product.stock) return setItemsError(`Estoque insuficiente para "${product.name}". Disponível: ${product.stock}.`);

  if (existing) existing.quantity = newQuantity;
  else state.cart.push({ productId: product.id, quantity });

  els.productPick.value = '';
  els.qtyPick.value = 1;
  setItemsError('');
  renderCart();
}

function renderCart() {
  if (state.cart.length === 0) {
    els.items.innerHTML = '<p class="muted">Nenhum produto adicionado ainda.</p>';
  } else {
    els.items.innerHTML = `<div class="table-wrap"><table class="table">
      <thead><tr><th scope="col">Produto</th><th scope="col">Preço un.</th><th scope="col">Qtd</th><th scope="col">Subtotal</th><th scope="col"><span class="sr-only">Remover</span></th></tr></thead>
      <tbody>${state.cart.map(cartRow).join('')}</tbody></table></div>`;
  }
  updateTotals();
}

function cartRow(line) {
  const product = productOf(line);
  const id = escapeHtml(product.id);
  const name = escapeHtml(product.name);
  return `<tr>
    <td data-label="Produto"><strong>${name}</strong><br><span class="muted">${product.stock} em estoque</span></td>
    <td data-label="Preço un.">${formatCurrency(unitPrice(product))}</td>
    <td data-label="Qtd"><label class="sr-only" for="qty-${id}">Quantidade de ${name}</label>
      <input class="input qty-input" id="qty-${id}" type="number" min="1" max="${product.stock}" step="1" value="${line.quantity}" data-qty="${id}"></td>
    <td data-label="Subtotal" data-line-total="${id}"></td>
    <td data-label="Remover" class="actions"><button class="icon-btn" type="button" data-remove="${id}" aria-label="Remover ${name}"><svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg></button></td>
  </tr>`;
}

// Quantidade digitada na tabela: mantém entre 1 e o estoque disponível
function handleCartInput(event) {
  const input = event.target.closest('[data-qty]');
  if (!input) return;
  const line = state.cart.find((l) => l.productId === input.dataset.qty);
  const value = Math.floor(Number(input.value));
  line.quantity = Math.min(Math.max(Number.isFinite(value) ? value : 1, 1), productOf(line).stock);
  if (event.type === 'change') input.value = line.quantity;
  updateTotals();
}

function handleCartClick(event) {
  const button = event.target.closest('[data-remove]');
  if (!button) return;
  state.cart = state.cart.filter((l) => l.productId !== button.dataset.remove);
  renderCart();
}

function getSubtotal() {
  return round2(state.cart.reduce((sum, l) => sum + l.quantity * unitPrice(productOf(l)), 0));
}

// Desconto digitado (ignora valores inválidos e nunca passa do subtotal)
function getDiscount(subtotal) {
  const value = parseNumber(els.form.elements.discount.value);
  return Number.isNaN(value) || value < 0 ? 0 : Math.min(value, subtotal);
}

function updateTotals() {
  els.items.querySelectorAll('[data-line-total]').forEach((cell) => {
    const line = state.cart.find((l) => l.productId === cell.dataset.lineTotal);
    cell.textContent = formatCurrency(line.quantity * unitPrice(productOf(line)));
  });
  const subtotal = getSubtotal();
  const discount = getDiscount(subtotal);
  els.subtotal.textContent = formatCurrency(subtotal);
  els.discountView.textContent = `- ${formatCurrency(discount)}`;
  els.total.textContent = formatCurrency(round2(subtotal - discount));
}

/* ---------- Nova venda: validar e finalizar ---------- */

function validate(raw) {
  const errors = {};

  if (state.cart.length === 0) {
    errors.items = 'Adicione pelo menos um produto à venda.';
  } else {
    const short = state.cart.find((l) => !productOf(l) || l.quantity > productOf(l).stock);
    if (short) errors.items = `Estoque insuficiente para "${productOf(short)?.name ?? 'produto removido'}".`;
  }

  if (raw.discount) {
    const discount = parseNumber(raw.discount);
    if (Number.isNaN(discount) || discount < 0) errors.discount = 'Informe um valor numérico. Ex.: 5,00';
    else if (discount > getSubtotal()) errors.discount = 'O desconto não pode ser maior que o subtotal.';
  }

  if (!PAYMENT_LABELS[raw.paymentMethod]) errors.paymentMethod = 'Selecione a forma de pagamento.';
  return errors;
}

function showErrors(errors) {
  showFieldErrors(els.form, FIELDS, errors, 'sf');
  setItemsError(errors.items);
  if (errors.items) els.productPick.focus();
}

async function handleSubmit(event) {
  event.preventDefault();

  // Relê produtos e vendas: o estoque pode ter mudado desde que a janela abriu
  [state.products, state.sales] = await Promise.all([storage.getAll('products'), storage.getAll('sales')]);

  const raw = readForm(els.form, FIELDS);
  const errors = validate(raw);
  if (Object.keys(errors).length > 0) {
    showErrors(errors);
    return;
  }
  showErrors({});

  const items = state.cart.map((l) => {
    const p = productOf(l);
    return { productId: p.id, name: p.name, quantity: l.quantity, unitPrice: unitPrice(p) };
  });
  const subtotal = getSubtotal();
  const discount = getDiscount(subtotal);
  const number = nextOrderNumber(state.sales.filter((sale) => sale.source !== 'nuvemshop'));

  els.btnSave.disabled = true;
  try {
    // BACKEND NECESSÁRIO: no banco de dados, os passos abaixo devem ocorrer numa
    // transação única (ou tudo é salvo, ou nada). Aqui, no localStorage, são passos separados.
    for (const item of items) {
      const product = productOf(item);
      await storage.update('products', item.productId, { stock: product.stock - item.quantity });
      await recordMovement(product, 'out', item.quantity, `Venda ${number}`);
    }
    await storage.create('sales', {
      number, customerId: raw.customerId || null, date: toISODate(), items,
      subtotal, discount, total: round2(subtotal - discount),
      paymentMethod: raw.paymentMethod, status: raw.status,
    });

    els.dialog.close();
    await loadData();
    notifyDataChanged();
    showToast(`Venda ${number} registrada com sucesso.`);
  } catch (error) {
    console.error(error);
    showToast(error.message, 'error');
  } finally {
    els.btnSave.disabled = false;
  }
}

/* ---------- Detalhes, pagamento e cancelamento ---------- */

function openDetail(sale) {
  state.detailId = sale.id;
  els.detailTitle.textContent = `Pedido ${sale.number}`;

  const itemRows = sale.items.map((i) => `<tr>
    <td data-label="Produto"><strong>${escapeHtml(i.name || 'Não informado')}</strong></td>
    <td data-label="Qtd">${i.quantity ?? '—'}</td>
    <td data-label="Preço un.">${formatCurrency(i.unitPrice)}</td>
    <td data-label="Subtotal">${i.quantity == null || i.unitPrice == null ? '—' : formatCurrency(i.quantity * i.unitPrice)}</td></tr>`).join('');

  els.detailContent.innerHTML = `
    <dl class="data-list">
      <dt>Data</dt><dd>${formatDate(sale.date) || '—'}</dd>
      <dt>Cliente</dt><dd>${escapeHtml(customerName(sale))}</dd>
      <dt>Pagamento</dt><dd>${escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod ?? 'Não informado')}</dd>
      <dt>Status</dt><dd>${statusBadge(sale.status)}</dd>
    </dl>
    <div class="table-wrap"><table class="table">
      <thead><tr><th scope="col">Produto</th><th scope="col">Qtd</th><th scope="col">Preço un.</th><th scope="col">Subtotal</th></tr></thead>
      <tbody>${itemRows}</tbody></table></div>
    <dl class="sale-summary">
      <div><dt>Subtotal</dt><dd>${formatCurrency(sale.subtotal)}</dd></div>
      <div><dt>Desconto</dt><dd>- ${formatCurrency(sale.discount)}</dd></div>
      <div class="sale-summary__total"><dt>Total</dt><dd>${formatCurrency(sale.total)}</dd></div>
    </dl>`;

  els.btnPaid.hidden = sale.source === 'nuvemshop' || !['pending', 'processing'].includes(sale.status);
  els.btnCancel.hidden = sale.source === 'nuvemshop' || sale.status === 'cancelled';
  els.btnRemove.hidden = sale.status !== 'pending';
  els.btnRemove.textContent = sale.source === 'nuvemshop' ? 'Remover desta lista' : 'Excluir venda';
  els.detailDialog.showModal();
}

async function markAsPaid() {
  try {
    await storage.update('sales', state.detailId, { status: 'paid' });
    els.detailDialog.close();
    await loadData();
    notifyDataChanged();
    showToast('Venda marcada como paga.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function cancelSale() {
  const sale = state.sales.find((s) => s.id === state.detailId);
  const confirmed = await confirmDialog({
    title: 'Cancelar venda',
    message: `Cancelar o pedido ${sale.number}? Os produtos voltam para o estoque.`,
    confirmText: 'Sim, cancelar venda',
  });
  if (!confirmed) return;

  try {
    // BACKEND NECESSÁRIO: também deve ser uma transação no banco de dados.
    for (const item of sale.items) {
      const product = await storage.getById('products', item.productId);
      if (!product) continue; // produto foi excluído: não há estoque para devolver
      await storage.update('products', product.id, { stock: product.stock + item.quantity });
      await recordMovement(product, 'in', item.quantity, `Cancelamento ${sale.number}`);
    }
    await storage.update('sales', sale.id, { status: 'cancelled' });

    els.detailDialog.close();
    await loadData();
    notifyDataChanged();
    showToast('Venda cancelada e estoque devolvido.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function removePendingSale() {
  const sale = state.sales.find((s) => s.id === state.detailId);
  if (!sale || sale.status !== 'pending') return;

  const imported = sale.source === 'nuvemshop';
  const confirmed = await confirmDialog({
    title: imported ? 'Remover venda da lista' : 'Excluir venda pendente',
    message: imported
      ? `Remover o pedido ${sale.number} da lista do Memomi Hub? O pedido continuará existindo na Nuvemshop.`
      : `Excluir o pedido ${sale.number}? O valor e os produtos vinculados não serão recuperáveis. O estoque reservado será devolvido.`,
    confirmText: imported ? 'Remover da lista' : 'Excluir venda',
  });
  if (!confirmed) return;

  try {
    if (imported) {
      await storage.dismissImportedPendingSale(sale.id);
    } else {
      for (const item of sale.items) {
        const product = await storage.getById('products', item.productId);
        if (!product) continue;
        await storage.update('products', product.id, { stock: product.stock + item.quantity });
        await recordMovement(product, 'in', item.quantity, `Exclusão da venda ${sale.number}`);
      }
      await storage.remove('sales', sale.id);
    }

    els.detailDialog.close();
    await loadData();
    notifyDataChanged();
    showToast(imported ? 'Venda removida da lista do Memomi Hub.' : 'Venda excluída e estoque devolvido.');
  } catch (error) {
    console.error('Erro ao remover venda pendente:', error);
    showToast(error.message, 'error');
  }
}

/* ---------- Eventos e inicialização ---------- */

function handleTableClick(event) {
  const button = event.target.closest('[data-action="view"]');
  if (!button) return;
  const sale = state.sales.find((s) => s.id === button.closest('tr').dataset.id);
  if (sale) openDetail(sale);
}

function resetFilters() {
  state.filters = { search: '', status: '', payment: '' };
  els.search.value = '';
  els.filterStatus.value = '';
  els.filterPayment.value = '';
  render();
}

function handleFeedbackClick(event) {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'new') openForm();
  if (action === 'retry') loadData();
  if (action === 'clear-filters') resetFilters();
}

function setFilter(key, value) {
  state.filters[key] = value;
  render();
}

export async function initSales() {
  els.btnNew.addEventListener('click', openForm);
  els.body.addEventListener('click', handleTableClick);
  els.feedback.addEventListener('click', handleFeedbackClick);

  els.search.addEventListener('input', debounce((e) => setFilter('search', e.target.value), 200));
  els.filterStatus.addEventListener('change', (e) => setFilter('status', e.target.value));
  els.filterPayment.addEventListener('change', (e) => setFilter('payment', e.target.value));

  els.btnAdd.addEventListener('click', addToCart);
  els.items.addEventListener('input', handleCartInput);
  els.items.addEventListener('change', handleCartInput);
  els.items.addEventListener('click', handleCartClick);
  els.form.elements.discount.addEventListener('input', updateTotals);
  els.form.addEventListener('submit', handleSubmit);

  els.btnPaid.addEventListener('click', markAsPaid);
  els.btnCancel.addEventListener('click', cancelSale);
  els.btnRemove.addEventListener('click', removePendingSale);
  [els.dialog, els.detailDialog].forEach((dialog) =>
    dialog.querySelectorAll('[data-close]').forEach((button) =>
      button.addEventListener('click', () => dialog.close())));

  render(); // mostra "Carregando..."
  await loadData();
}