import * as storage from './storage.js';
import { escapeHtml, formatCurrency, formatDate, toISODate } from './utils.js';
import { PAYMENT_LABELS, SALE_STATUS } from './constants.js';

const $ = (id) => document.getElementById(id);
const els = {
  tabs: $('rep-tabs'),
  period: $('rep-period'),
  product: $('rep-product'),
  category: $('rep-category'),
  customer: $('rep-customer'),
  payment: $('rep-payment'),
  summary: $('rep-summary'),
  title: $('rep-title'),
  subtitle: $('rep-subtitle'),
  table: $('rep-table'),
  note: $('rep-note'),
  export: $('rep-export'),
};
const definitions = {
  vendas: { title: 'Vendas', columns: ['Pedido', 'Data', 'Cliente', 'Pagamento', 'Status', 'Valor'] },
  faturamento: { title: 'Faturamento', columns: ['Data', 'Pedido', 'Cliente', 'Pagamento', 'Faturamento'] },
  produtos: { title: 'Produtos', columns: ['Produto', 'Categoria', 'Unidades vendidas', 'Faturamento'] },
  estoque: { title: 'Estoque', columns: ['Produto', 'Categoria', 'Estoque atual', 'Estoque mínimo', 'Status'] },
  clientes: { title: 'Clientes', columns: ['Cliente', 'Compras', 'Total gasto', 'Última compra'] },
  financeiro: { title: 'Financeiro', columns: ['Data', 'Descrição', 'Categoria', 'Tipo', 'Status', 'Valor'] },
};
const state = { report: 'vendas', sales: [], products: [], customers: [], transactions: [], rows: [] };

function periodStart() {
  if (els.period.value === 'all') return '';
  const days = Number(els.period.value || 30);
  const date = new Date();
  date.setDate(date.getDate() - Math.max(0, days - 1));
  return toISODate(date);
}

async function loadData() {
  try {
    [state.sales, state.products, state.customers, state.transactions] = await Promise.all([
      storage.getAll('sales'), storage.getAll('products'), storage.getAll('customers'),
      storage.getAll('financialTransactions'),
    ]);
    fillOptions();
    render();
  } catch (error) {
    console.error('Erro ao carregar relatórios:', error);
    els.table.innerHTML = '<div class="empty-state" role="alert"><h2>Não foi possível carregar o relatório</h2><p>Verifique o Console e atualize a tela.</p></div>';
  }
}

function fillOptions() {
  const previous = { product: els.product.value, category: els.category.value, customer: els.customer.value };
  const categories = [...new Set(state.products.map((item) => item.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  els.period.innerHTML = '<option value="30">Últimos 30 dias</option><option value="90">Últimos 90 dias</option><option value="365">Último ano</option><option value="all">Todo o período</option>';
  els.period.value ||= '30';
  els.product.innerHTML = '<option value="">Todos os produtos</option>' + state.products.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  els.category.innerHTML = '<option value="">Todas as categorias</option>' + categories.map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`).join('');
  els.customer.innerHTML = '<option value="">Todos os clientes</option>' + state.customers.map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join('');
  if (state.products.some((item) => item.id === previous.product)) els.product.value = previous.product;
  if (categories.includes(previous.category)) els.category.value = previous.category;
  if (state.customers.some((item) => item.id === previous.customer)) els.customer.value = previous.customer;
}

function getRows() {
  const start = periodStart();
  const productId = els.product.value;
  const category = els.category.value;
  const customerId = els.customer.value;
  const payment = els.payment.value;
  const sales = state.sales.filter((sale) =>
    (!start || sale.date >= start)
    && (!customerId || sale.customerId === customerId)
    && (!payment || sale.paymentMethod === payment)
    && (!productId || sale.items.some((item) => item.productId === productId))
    && (!category || sale.items.some((item) => {
      const product = state.products.find((candidate) => candidate.id === item.productId);
      return product?.category === category;
    })));

  if (state.report === 'vendas') return sales.map((sale) => ({
    values: [sale.number, formatDate(sale.date), state.customers.find((c) => c.id === sale.customerId)?.name ?? 'Consumidor final',
      PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod, SALE_STATUS[sale.status]?.label ?? sale.status, formatCurrency(sale.total)],
    amount: sale.total, status: sale.status,
  }));

  if (state.report === 'faturamento') return sales.filter((sale) => sale.status === 'paid').map((sale) => ({
    values: [formatDate(sale.date), sale.number, state.customers.find((c) => c.id === sale.customerId)?.name ?? 'Consumidor final',
      PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod, formatCurrency(sale.total)],
    amount: sale.total,
  }));

  if (state.report === 'produtos') {
    const totals = new Map();
    sales.filter((sale) => sale.status === 'paid').forEach((sale) => sale.items.forEach((item) => {
      const product = state.products.find((candidate) => candidate.id === item.productId);
      if (productId && item.productId !== productId) return;
      if (category && product?.category !== category) return;
      const total = totals.get(item.productId) ?? { name: item.name, category: product?.category ?? '—', quantity: 0, amount: 0 };
      total.quantity += item.quantity;
      total.amount += item.quantity * item.unitPrice;
      totals.set(item.productId, total);
    }));
    return [...totals.values()].sort((a, b) => b.quantity - a.quantity)
      .map((item) => ({ values: [item.name, item.category, item.quantity, formatCurrency(item.amount)], amount: item.amount }));
  }

  if (state.report === 'estoque') return state.products
    .filter((product) => (!productId || product.id === productId) && (!category || product.category === category))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
    .map((product) => ({
      values: [product.name, product.category, product.stock, product.minStock,
        product.stock <= 0 ? 'Esgotado' : product.stock <= product.minStock ? 'Baixo' : 'Normal'],
      amount: product.stock,
    }));

  if (state.report === 'clientes') return state.customers
    .filter((customer) => !customerId || customer.id === customerId)
    .map((customer) => {
      const purchases = sales.filter((sale) => sale.customerId === customer.id && sale.status !== 'cancelled');
      const amount = purchases.filter((sale) => sale.status === 'paid').reduce((sum, sale) => sum + sale.total, 0);
      const lastDate = purchases.reduce((latest, sale) => sale.date > latest ? sale.date : latest, '');
      return { values: [customer.name, purchases.length, formatCurrency(amount), lastDate ? formatDate(lastDate) : '—'], amount };
    }).sort((a, b) => b.amount - a.amount);

  return state.transactions.filter((transaction) =>
    (!start || transaction.date >= start)
    && (!category || transaction.category === category)
    && (!payment || transaction.paymentMethod === payment))
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((transaction) => ({
      values: [formatDate(transaction.date), transaction.description, transaction.category,
        transaction.type === 'income' ? 'Receita' : 'Despesa',
        transaction.status === 'paid' ? 'Pago/recebido' : 'Pendente', formatCurrency(transaction.amount)],
      amount: transaction.amount,
    }));
}

function render() {
  const definition = definitions[state.report];
  state.rows = getRows();
  els.tabs.querySelectorAll('[data-report]').forEach((button) => {
    const active = button.dataset.report === state.report;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  els.title.textContent = definition.title;
  els.subtitle.textContent = `${state.rows.length} ${state.rows.length === 1 ? 'registro' : 'registros'} no período selecionado.`;
  const paidSales = state.sales.filter((sale) => sale.status === 'paid' && (!periodStart() || sale.date >= periodStart()));
  const amount = state.rows.reduce((total, row) => total + (Number(row.amount) || 0), 0);
  const stockUnits = state.report === 'estoque'
    ? state.rows.reduce((total, row) => total + row.amount, 0) : 0;
  const label = state.report === 'estoque' ? 'Unidades em estoque'
    : state.report === 'vendas' ? 'Pedidos no período'
      : state.report === 'financeiro' ? 'Valor dos lançamentos'
        : state.report === 'clientes' ? 'Clientes no relatório' : 'Total no relatório';
  const value = state.report === 'estoque' ? stockUnits
    : state.report === 'vendas' || state.report === 'clientes' ? state.rows.length
      : formatCurrency(amount);
  els.summary.innerHTML = `<div class="stat-grid">
    <article class="stat-card"><p class="stat-card__label">${label}</p><p class="stat-card__value">${value}</p></article>
    <article class="stat-card"><p class="stat-card__label">Faturamento de vendas pagas</p><p class="stat-card__value">${formatCurrency(paidSales.reduce((total, sale) => total + sale.total, 0))}</p></article>
  </div>`;
  els.table.innerHTML = state.rows.length ? `<div class="table-wrap"><table class="table">
    <thead><tr>${definition.columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join('')}</tr></thead>
    <tbody>${state.rows.map((row) => `<tr>${row.values.map((value, index) => `<td data-label="${escapeHtml(definition.columns[index])}">${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>` : '<div class="empty-state"><h2>Nenhum dado neste relatório</h2><p>Altere os filtros ou selecione outro tipo de relatório.</p></div>';
  els.note.textContent = state.report === 'faturamento'
    ? 'O faturamento considera apenas vendas pagas; vendas canceladas ou pendentes não entram no total.'
    : state.report === 'financeiro' ? 'Os valores incluem receitas e despesas e não são compensados entre si.' : '';
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function exportCsv() {
  const columns = definitions[state.report].columns;
  const csv = [columns, ...state.rows.map((row) => row.values)]
    .map((row) => row.map(csvCell).join(';')).join('\r\n');
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `memomi-relatorio-${state.report}-${toISODate()}.csv`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function initReports() {
  els.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-report]');
    if (!tab || !definitions[tab.dataset.report]) return;
    state.report = tab.dataset.report;
    render();
  });
  [els.period, els.product, els.category, els.customer, els.payment].forEach((input) => input.addEventListener('change', render));
  els.export.addEventListener('click', exportCsv);
  await loadData();
}
