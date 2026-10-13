import * as storage from './storage.js';
import { simulateFinancialScenario } from './financial-analytics.js';
import { escapeHtml, formatCurrency, formatDate, normalizeText, parseNumber, toISODate } from './utils.js';
import { showToast, confirmDialog } from './ui.js';
import { readForm, showFieldErrors } from './form-helpers.js';
import { PAYMENT_LABELS } from './constants.js';

const $ = (id) => document.getElementById(id);
const els = {
  period: $('fin-period'),
  summary: $('fin-summary'),
  chart: $('fin-chart'),
  health: $('fin-health'),
  forecast: $('fin-forecast'),
  simulation: $('fin-simulation'),
  simulator: ['fin-sim-revenue', 'fin-sim-fixed', 'fin-sim-variable', 'fin-sim-fees', 'fin-sim-tax', 'fin-sim-growth', 'fin-sim-decline'].map($),
  cashForm: $('fin-cash-form'),
  cashBalance: $('fin-cash-balance'),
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
  costBehaviorWrap: $('ff-cost-behavior-wrap'),
  costBehavior: $('ff-costBehavior'),
  recurringWrap: $('ff-recurring-wrap'),
  recurring: $('ff-recurring'),
  recurrenceFrequency: $('ff-recurrenceFrequency'),
  linkedOrderWrap: $('ff-linked-order-wrap'),
  linkedOrder: $('ff-linkedOrderId'),
};

const FIELDS = ['description', 'category', 'amount', 'date', 'paymentMethod', 'status', 'notes'];
const state = {
  transactions: [],
  sales: [],
  products: [],
  analysis: null,
  settings: {},
  profile: { cashBalance: null },
  type: 'income',
  editingId: null,
};
const monthLabels = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const toMoney = (amountCents) => amountCents == null ? '—' : formatCurrency(amountCents / 100);
const toPercent = (value) => value == null ? 'Indisponível' : `${value.toFixed(1).replace('.', ',')}%`;

function monthKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

async function loadData() {
  try {
    [
      state.transactions,
      state.settings,
      state.sales,
      state.products,
      state.profile,
    ] = await Promise.all([
      storage.getAll('financialTransactions'),
      storage.getSettings(),
      storage.getAll('sales'),
      storage.getAll('products'),
      storage.getFinancialSettings(),
    ]);
    if (!Array.isArray(state.transactions) || !Array.isArray(state.sales) || !Array.isArray(state.products)) {
      throw new Error('O servidor retornou dados financeiros inválidos.');
    }
    els.cashBalance.value = state.profile.cashBalance == null ? '' : String(state.profile.cashBalance);
    fillOptions();
    state.analysis = await storage.getFinancialAnalysis(els.period.value);
    initializeSimulatorFromHistory();
    render();
  } catch (error) {
    console.error('Erro ao carregar o financeiro:', error);
    els.table.hidden = true;
    els.feedback.innerHTML = '<div class="empty-state" role="alert"><h2>Não foi possível carregar os dados financeiros</h2><p>Verifique sua sessão e tente novamente.</p><button class="btn btn--secondary" type="button" data-retry>Recarregar</button></div>';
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
  const analysis = state.analysis;
  if (!analysis) return;
  const periodTransactions = state.transactions.filter((transaction) =>
    !els.period.value || transaction.date.startsWith(els.period.value));
  const pending = periodTransactions.filter((transaction) => transaction.status === 'pending').length;

  els.summary.innerHTML = `<div class="stat-grid">
    <article class="stat-card"><p class="stat-card__label">Vendas Nuvemshop pagas</p><p class="stat-card__value">${toMoney(analysis.sources.nuvemshopRevenueCents)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Vendas locais pagas</p><p class="stat-card__value">${toMoney(analysis.sources.localSalesRevenueCents)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Receitas manuais recebidas</p><p class="stat-card__value">${toMoney(analysis.sources.manualIncomeCents)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Despesas manuais pagas</p><p class="stat-card__value">${toMoney(analysis.sources.manualExpenseCents)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Resultado após despesas registradas <span class="muted">(parcial)</span></p><p class="stat-card__value">${toMoney(analysis.profitability.operatingResultCents)}</p></article>
    <article class="stat-card"><p class="stat-card__label">Lançamentos pendentes</p><p class="stat-card__value">${pending}</p></article>
  </div>
  <p class="muted fin-note">Receita consolidada registrada: <strong>${toMoney(analysis.sources.consolidatedRevenueCents)}</strong>. Receitas manuais vinculadas a pedidos já pagos são mantidas no histórico separado e excluídas desta soma para evitar duplicidade.</p>`;
  renderChart(analysis.monthlyTrend);
  renderHealth(analysis);
  renderForecast(analysis.forecast);
  renderSimulation();
  els.table.hidden = filtered.length === 0;
  els.body.innerHTML = filtered.map(rowTemplate).join('');
  els.feedback.innerHTML = filtered.length ? '' : `<div class="empty-state"><h2>${state.transactions.length ? 'Nenhum lançamento encontrado' : 'Nenhum lançamento manual cadastrado'}</h2><p>${state.transactions.length ? 'Altere a busca ou os filtros.' : 'Registre receitas e despesas independentes dos pedidos para acompanhar o financeiro.'}</p></div>`;
}

function rowTemplate(transaction) {
  const income = transaction.type === 'income';
  const status = transaction.status === 'paid' ? (income ? 'Recebido' : 'Pago') : 'Pendente';
  const extra = [
    transaction.costBehavior && transaction.costBehavior !== 'unknown'
      ? (transaction.costBehavior === 'fixed' ? 'Custo fixo' : 'Custo variável')
      : '',
    transaction.recurring ? `Recorrente ${transaction.recurrenceFrequency === 'yearly' ? 'anual' : transaction.recurrenceFrequency === 'quarterly' ? 'trimestral' : transaction.recurrenceFrequency === 'weekly' ? 'semanal' : 'mensal'}` : '',
    transaction.linkedOrderId ? 'Vinculada a pedido' : '',
  ].filter(Boolean).join(' · ');
  return `<tr data-id="${escapeHtml(transaction.id)}">
    <td data-label="Data">${formatDate(transaction.date)}</td>
    <td data-label="Descrição"><strong>${escapeHtml(transaction.description)}</strong>${transaction.notes ? `<br><span class="muted">${escapeHtml(transaction.notes)}</span>` : ''}${extra ? `<br><span class="muted">${escapeHtml(extra)}</span>` : ''}</td>
    <td data-label="Categoria">${escapeHtml(transaction.category)}</td>
    <td data-label="Pagamento">${escapeHtml(PAYMENT_LABELS[transaction.paymentMethod] ?? transaction.paymentMethod)}</td>
    <td data-label="Valor"><strong>${income ? '+' : '−'} ${formatCurrency(transaction.amount)}</strong></td>
    <td data-label="Status"><span class="badge badge--${transaction.status === 'paid' ? 'ok' : 'low'}">${status}</span></td>
    <td data-label="Ações" class="actions"><button class="icon-btn" type="button" data-action="edit" aria-label="Editar lançamento ${escapeHtml(transaction.description)}" title="Editar">✎</button><button class="icon-btn" type="button" data-action="delete" aria-label="Excluir lançamento ${escapeHtml(transaction.description)}" title="Excluir">×</button></td>
  </tr>`;
}

function renderChart(months) {
  const max = Math.max(1, ...months.flatMap((month) => [month.revenueCents, month.expensesCents]));
  els.chart.innerHTML = `<div class="fin-bars">${months.map((month) => {
    const [, year, monthNumber] = month.month.match(/^(\d{4})-(\d{2})$/) ?? [];
    const label = year ? `${monthLabels[Number(monthNumber) - 1]}/${year.slice(-2)}` : month.month;
    const revenue = month.revenueCents / 100;
    const expense = month.expensesCents / 100;
    return `<div class="fin-bars__month">
      <div class="fin-bars__tracks" aria-label="${escapeHtml(label)}: receita registrada ${formatCurrency(revenue)}, despesas pagas ${formatCurrency(expense)}">
        <span class="fin-bars__bar fin-bars__bar--income" style="height:${Math.max(revenue ? 3 : 0, revenue / (max / 100) * 100)}%"></span>
        <span class="fin-bars__bar fin-bars__bar--expense" style="height:${Math.max(expense ? 3 : 0, expense / (max / 100) * 100)}%"></span>
      </div><span class="muted">${escapeHtml(label)}</span></div>`;
  }).join('')}</div>
  <p class="muted fin-note">Receitas incluem vendas explicitamente pagas e receitas manuais não duplicadas. Despesas são lançamentos manuais pagos.</p>`;
}

function renderHealth(analysis) {
  const { profitability, activity, liquidity, health, largestExpenseCategories } = analysis;
  const healthCards = health.insights.map((insight) => `<article class="fin-insight fin-insight--${escapeHtml(insight.status)}">
    <h4>${escapeHtml(insight.title)}</h4><p>${escapeHtml(insight.detail)}</p>
  </article>`).join('');
  const categoryList = largestExpenseCategories.length
    ? `<ul class="fin-category-list">${largestExpenseCategories.map((item) => `<li><span>${escapeHtml(item.category)}</span><strong>${toMoney(item.amountCents)}${item.revenueShare == null ? '' : ` <span class="muted">(${toPercent(item.revenueShare * 100)})</span>`}</strong></li>`).join('')}</ul>`
    : '<p class="muted">Sem despesas pagas registradas no período.</p>';

  els.health.innerHTML = `<div class="fin-kpi-grid">
    <article><span>Margem de contribuição</span><strong>${toPercent(profitability.contributionMargin == null ? null : profitability.contributionMargin * 100)}</strong><p class="muted">${escapeHtml(profitability.contributionMarginReason ?? 'Baseada nas despesas variáveis classificadas.')}</p></article>
    <article><span>Ponto de equilíbrio estimado</span><strong>${toMoney(profitability.breakEvenRevenueCents)}</strong><p class="muted">${escapeHtml(profitability.breakEvenReason ?? 'Estimativa baseada na média mensal de custos fixos e na margem de contribuição registrada.')}</p></article>
    <article><span>Margem operacional registrada</span><strong>${toPercent(profitability.operatingMargin == null ? null : profitability.operatingMargin * 100)}</strong><p class="muted">${escapeHtml(profitability.operatingResultReason)}</p></article>
    <article><span>Custos fixos pagos</span><strong>${toMoney(profitability.fixedExpensesCents)}</strong><p class="muted">Despesas classificadas como fixas no período selecionado.</p></article>
    <article><span>Custos variáveis pagos</span><strong>${toMoney(profitability.variableExpensesCents)}</strong><p class="muted">Despesas classificadas como variáveis no período selecionado.</p></article>
    <article><span>Entradas realizadas</span><strong>${toMoney(activity.paidCashInflowsCents)}</strong><p class="muted">Vendas pagas mais receitas manuais não duplicadas.</p></article>
    <article><span>Saídas realizadas</span><strong>${toMoney(activity.paidCashOutflowsCents)}</strong><p class="muted">Despesas manuais pagas registradas.</p></article>
    <article><span>Entradas manuais pendentes</span><strong>${toMoney(activity.pendingInflowsCents)}</strong><p class="muted">Não incluídas nas entradas realizadas.</p></article>
    <article><span>Saídas manuais pendentes</span><strong>${toMoney(activity.pendingOutflowsCents)}</strong><p class="muted">Não incluídas nas saídas realizadas.</p></article>
    <article><span>Margem bruta</span><strong>Indisponível</strong><p class="muted">${escapeHtml(profitability.grossProfitReason)}</p></article>
    <article><span>Lucro líquido</span><strong>Indisponível</strong><p class="muted">${escapeHtml(profitability.netProfitReason)}</p></article>
    <article><span>Despesas / receita registrada</span><strong>${toPercent(activity.expenseToRevenueRatio == null ? null : activity.expenseToRevenueRatio * 100)}</strong><p class="muted">Considera somente despesas manuais pagas registradas.</p></article>
    <article><span>Crescimento mensal da receita</span><strong>${toPercent(activity.monthlyRevenueGrowth == null ? null : activity.monthlyRevenueGrowth * 100)}</strong><p class="muted">Compara os dois últimos meses completos; pedidos não pagos são excluídos.</p></article>
    <article><span>Ticket médio de pedidos pagos</span><strong>${toMoney(activity.averageOrderValueCents)}</strong><p class="muted">Não inclui receitas manuais que não correspondem a pedidos.</p></article>
    <article><span>Cobertura de reserva de caixa</span><strong>${liquidity.cashReserveCoverageMonths == null ? 'Indisponível' : `${liquidity.cashReserveCoverageMonths.toFixed(1).replace('.', ',')} meses`}</strong><p class="muted">${escapeHtml(liquidity.cashReserveReason ?? 'Saldo informado dividido pela média de despesas mensais registradas.')}</p></article>
    <article><span>Capital de giro</span><strong>Indisponível</strong><p class="muted">${escapeHtml(liquidity.workingCapitalReason)}</p></article>
  </div>
  <div class="fin-health-list">${healthCards}</div>
  <div class="fin-category-breakdown"><h4>Maiores categorias de despesa registrada</h4>${categoryList}</div>
  <p class="muted fin-note">Avaliação: ${health.status === 'assessed' ? 'indicadores calculados sobre dados registrados' : 'dados insuficientes para uma avaliação confiável'}. Valores não registrados não são presumidos.</p>
  <details class="fin-assumptions"><summary>Fórmulas e premissas</summary><ul>${analysis.assumptions.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
    <li>Margem de contribuição = receita consolidada registrada menos despesas variáveis classificadas, dividida pela receita.</li>
    <li>Ponto de equilíbrio = média mensal das despesas fixas conhecidas dividida pela margem de contribuição.</li>
    <li>Resultado operacional mostrado subtrai despesas registradas; não equivale a lucro líquido nem inclui custos de produto ausentes.</li>
    <li>Capital de giro = ativos circulantes menos passivos de curto prazo; não calculado porque esses saldos não são mantidos.</li>
  </ul></details>`;
}

function renderForecast(forecast) {
  if (!forecast.available) {
    els.forecast.innerHTML = `<div class="empty-state"><h4>Projeção indisponível</h4><p>${escapeHtml(forecast.reason)}</p></div>`;
    return;
  }
  const labels = { optimistic: 'Otimista', baseline: 'Base', pessimistic: 'Pessimista' };
  const labelsByMonth = { 1: 'Próximos 30 dias', 3: 'Próximos 3 meses', 6: 'Próximos 6 meses' };
  els.forecast.innerHTML = `<div class="fin-forecast-grid">${Object.entries(forecast.scenarios).map(([scenario, projections]) => `
    <article class="fin-forecast-card"><h4>${labels[scenario]}</h4>${projections.map((projection) => `<div class="fin-forecast-row">
      <strong>${labelsByMonth[projection.months]}</strong>
      <span>Receita: ${toMoney(projection.revenueCents)}</span>
      <span>Despesas: ${toMoney(projection.expensesCents)}</span>
      <span>Resultado operacional estimado: ${toMoney(projection.operatingResultCents)}</span>
      <span>Caixa estimado: ${toMoney(projection.projectedCashBalanceCents)}</span>
      <span>Acima do equilíbrio registrado: ${projection.operatingResultCents >= 0 ? 'Sim' : 'Não'}</span>
    </div>`).join('')}</article>`).join('')}</div>
    <p class="muted fin-note">${escapeHtml(forecast.method)} ${state.profile.cashBalance == null ? 'Caixa projetado indisponível até informar o saldo atual.' : 'Projeção de caixa separada do resultado operacional estimado.'}</p>`;
}

function initializeSimulatorFromHistory() {
  if (els.simulator.some((input) => input.value !== '')) return;
  const months = state.analysis?.monthlyTrend.slice(-4, -1) ?? [];
  if (months.length !== 3 || months.some((month) =>
    month.revenueCents <= 0 || month.expenseEntries === 0)) return;
  const revenue = Math.round(months.reduce((total, month) => total + month.revenueCents, 0) / 3);
  const fixed = Math.round(months.reduce((total, month) => total + month.fixedExpensesCents, 0) / 3);
  const variable = months.reduce((total, month) => total + month.variableExpensesCents, 0);
  els.simulator[0].value = (revenue / 100).toFixed(2);
  els.simulator[1].value = (fixed / 100).toFixed(2);
  els.simulator[2].value = revenue > 0 ? (variable / revenue * 100).toFixed(1) : '';
}

function renderSimulation() {
  const [monthlyRevenue, fixedExpenses, variableCostPercent, processingFeePercent, taxPercent, growthPercent, declinePercent] =
    els.simulator.map((input) => input.value.trim() === '' ? null : Number(input.value));
  const result = simulateFinancialScenario({
    monthlyRevenue,
    fixedExpenses,
    variableCostPercent,
    processingFeePercent,
    taxPercent,
    growthPercent,
    declinePercent,
  });
  if (!result) {
    els.simulation.innerHTML = '<p class="muted">Preencha todas as premissas e confira os percentuais para calcular cenários. A simulação é isolada dos dados reais.</p>';
    return;
  }
  els.simulation.innerHTML = `<div class="fin-simulation-results">
    <article><span>Resultado mensal estimado</span><strong>${toMoney(result.profitCents)}</strong></article>
    <article><span>Margem estimada</span><strong>${toPercent(result.profitMargin == null ? null : result.profitMargin * 100)}</strong></article>
    <article><span>Equilíbrio estimado</span><strong>${toMoney(result.breakEvenRevenueCents)}</strong></article>
    <article><span>Sustentabilidade no cenário informado</span><strong>${result.monthlySustainability === 'above-break-even' ? 'Acima do equilíbrio' : 'Abaixo do equilíbrio'}</strong></article>
    <article><span>Resultado após 3 meses com crescimento</span><strong>${toMoney(result.threeMonthGrowth.profitCents)}</strong></article>
    <article><span>Resultado após 3 meses com queda</span><strong>${toMoney(result.threeMonthDecline.profitCents)}</strong></article>
  </div>
  <p class="muted fin-note">O simulador considera custo variável, taxas e impostos informados pelo usuário e despesas fixas mensais constantes. Valores são hipóteses e não são gravados como lançamentos.</p>`;
}

function fillLinkedOrders(selectedId = '') {
  const eligibleSales = state.sales.filter((sale) =>
    sale.status !== 'cancelled' && sale.status !== 'refunded' && sale.id && !sale.cancelledAt);
  els.linkedOrder.innerHTML = '<option value="">Sem vínculo</option>'
    + eligibleSales.map((sale) => {
      const status = sale.status === 'paid' ? 'pago' : sale.status === 'pending' ? 'pendente' : 'não confirmado';
      const label = `${sale.source === 'nuvemshop' ? 'Nuvemshop' : 'Venda local'} · ${sale.number ?? sale.id} · ${status} · ${formatDate(sale.date) || 'sem data'} · ${formatCurrency(sale.total)}`;
      return `<option value="${escapeHtml(sale.id)}">${escapeHtml(label)}</option>`;
    }).join('');
  els.linkedOrder.value = eligibleSales.some((sale) => sale.id === selectedId) ? selectedId : '';
}

function openForm(type, transaction = null) {
  state.type = transaction?.type ?? type;
  state.editingId = transaction?.id ?? null;
  els.form.reset();
  els.title.textContent = `${state.editingId ? 'Editar' : 'Novo'} ${state.type === 'income' ? 'receita' : 'despesa'}`;
  const categories = state.settings.financialCategories?.[state.type] ?? [];
  els.categoryList.innerHTML = categories.map((category) => `<option value="${escapeHtml(category)}"></option>`).join('');
  const values = transaction ?? {
    date: toISODate(),
    paymentMethod: 'pix',
    status: 'paid',
    costBehavior: 'unknown',
    recurring: false,
    recurrenceFrequency: 'monthly',
  };
  FIELDS.forEach((field) => { els.form.elements[field].value = values[field] ?? ''; });
  els.costBehavior.value = values.costBehavior ?? 'unknown';
  els.recurring.checked = Boolean(values.recurring);
  els.recurrenceFrequency.value = values.recurrenceFrequency ?? 'monthly';
  fillLinkedOrders(values.linkedOrderId ?? '');
  els.costBehaviorWrap.hidden = state.type !== 'expense';
  els.recurringWrap.hidden = state.type !== 'expense';
  els.linkedOrderWrap.hidden = state.type !== 'income';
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
  if (state.type === 'expense' && !['fixed', 'variable', 'unknown'].includes(raw.costBehavior)) {
    errors.category = 'Selecione uma classificação de custo válida.';
  }
  if (state.type === 'expense' && raw.recurring && !['weekly', 'monthly', 'quarterly', 'yearly'].includes(raw.recurrenceFrequency)) {
    errors.status = 'Selecione uma periodicidade válida.';
  }
  return errors;
}

async function submitForm(event) {
  event.preventDefault();
  const raw = {
    ...readForm(els.form, FIELDS),
    costBehavior: els.costBehavior.value,
    recurring: els.recurring.checked,
    recurrenceFrequency: els.recurrenceFrequency.value,
    linkedOrderId: els.linkedOrder.value,
  };
  const errors = validate(raw);
  if (Object.keys(errors).length) return showFieldErrors(els.form, FIELDS, errors, 'ff');
  showFieldErrors(els.form, FIELDS, {}, 'ff');

  const data = {
    ...raw,
    type: state.type,
    amount: parseNumber(raw.amount),
    recurring: state.type === 'expense' && raw.recurring,
    recurrenceFrequency: state.type === 'expense' && raw.recurring ? raw.recurrenceFrequency : null,
    linkedOrderId: state.type === 'income' ? raw.linkedOrderId || null : null,
  };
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

async function saveCashBalance(event) {
  event.preventDefault();
  const raw = els.cashBalance.value.trim();
  const amount = raw === '' ? null : Number(raw);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
    return showToast('Informe um saldo válido, igual ou maior que zero.', 'error');
  }
  try {
    state.profile = await storage.saveFinancialCashBalance(amount);
    state.analysis = await storage.getFinancialAnalysis(els.period.value);
    render();
    showToast(amount === null ? 'Saldo removido; indicadores de caixa ficarão indisponíveis.' : 'Saldo disponível atualizado.');
  } catch (error) {
    console.error('Erro ao salvar saldo financeiro:', error);
    showToast(error.message, 'error');
  }
}

export async function initFinancial() {
  els.period.addEventListener('change', async () => {
    try {
      state.analysis = await storage.getFinancialAnalysis(els.period.value);
      render();
    } catch (error) {
      console.error('Erro ao atualizar a análise financeira:', error);
      showToast('Não foi possível atualizar a análise financeira.', 'error');
    }
  });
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
  els.cashForm.addEventListener('submit', saveCashBalance);
  els.simulator.forEach((input) => input.addEventListener('input', renderSimulation));
  els.dialog.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => els.dialog.close()));
  await loadData();
}
