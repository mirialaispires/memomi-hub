/* ==========================================================
   dashboard.js — tela inicial (Dashboard)
   Junta vendas, clientes, produtos e financeiro num resumo do
   dia a dia: indicadores, gráfico, pedidos recentes, mais
   vendidos, estoque baixo, ações rápidas e assuntos pendentes.
   Só LÊ dados (storage.js); nada é alterado aqui.
   Atualiza sozinho quando uma venda muda os dados e sempre
   que você volta para esta tela.
   ========================================================== */

import * as storage from './storage.js';
import { formatCurrency, formatPercent, escapeHtml, toISODate } from './utils.js';
import { SALE_STATUS } from './constants.js';
import { niceMax, round2, sum, plural } from './chart-helpers.js';

const $ = (id) => document.getElementById(id);

const els = {
  content: $('dash-content'), feedback: $('dash-feedback'), kpis: $('dash-kpis'), mood: $('dash-mood'),
  chart: $('dash-chart'), chartMode: $('dash-chart-mode'), chartRange: $('dash-chart-range'),
  recent: $('dash-recent'), top: $('dash-top'), lowStock: $('dash-lowstock'),
  todo: $('dash-todo'), todoCount: $('dash-todo-count'), reminder: $('dash-reminder'), actions: $('dash-actions'),
};

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const CHART_RANGE = { day: 'Últimos 30 dias', week: 'Últimas 12 semanas', month: 'Últimos 6 meses' };

const state = {
  view: 'loading',   // 'loading' | 'error' | 'ready'
  sales: [], customers: [], products: [], transactions: [],
  chartMode: 'day',  // 'day' | 'week' | 'month'
};

/* ---------- Ajudantes ---------- */

const shortDate = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

// Data de hoje + deslocamento em dias. dayISO(0) = hoje, dayISO(-1) = ontem.
function dayISO(offset) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return toISODate(date);
}

/* ---------- Dados ---------- */

async function loadData() {
  try {
    [state.sales, state.customers, state.products, state.transactions] = await Promise.all([
      storage.getAll('sales'), storage.getAll('customers'), storage.getAll('products'),
      storage.getAll('financialTransactions'),
    ]);
    state.view = 'ready';
  } catch (error) {
    console.error('Erro ao carregar o dashboard:', error);
    state.view = 'error';
  }
  render();
}

// Números de um intervalo de datas. Vendas canceladas nunca contam.
// Faturamento = só o que já foi pago.
function getMetrics(from, to) {
  const list = state.sales.filter((s) => s.date >= from && s.date <= to && s.status !== 'cancelled');
  const paid = list.filter((s) => s.status === 'paid');
  return { list, revenue: sum(paid, 'total'), salesCount: paid.length };
}

// Produtos ativos com estoque igual ou abaixo do mínimo (inclui esgotados)
const getLowStock = () => state.products
  .filter((p) => p.status === 'active' && !(p.source === 'nuvemshop' && !p.inventoryManaged) && p.stock <= p.minStock)
  .sort((a, b) => a.stock - b.stock);

function customerName(sale) {
  if (!sale.customerId) return sale.source === 'nuvemshop' ? 'Não informado' : 'Consumidor final';
  return state.customers.find((c) => c.id === sale.customerId)?.name
    ?? (sale.source === 'nuvemshop' ? 'Não informado' : 'Cliente removido');
}

// "Carlos Eduardo Souza" → "Carlos Souza" (cabe melhor nas tabelas pequenas)
function shortName(name) {
  const parts = name.split(' ');
  return parts.length > 2 ? `${parts[0]} ${parts[parts.length - 1]}` : name;
}

// Compara com o período anterior (sempre com seta, para não depender só de cor)
function getTrend(current, previous) {
  if (previous === 0) return current === 0 ? { type: 'flat', text: '● igual' } : { type: 'up', text: '▲ novo' };
  const percent = ((current - previous) / previous) * 100;
  if (Math.abs(percent) < 0.05) return { type: 'flat', text: '● igual' };
  return percent > 0 ? { type: 'up', text: `▲ ${formatPercent(percent)}` } : { type: 'down', text: `▼ ${formatPercent(percent)}` };
}

/* ---------- Montagem da tela ---------- */

function render() {
  const ready = state.view === 'ready';
  els.content.hidden = !ready;
  els.feedback.innerHTML = ready ? '' : feedbackTemplate();
  if (!ready) return;

  const today = getMetrics(dayISO(0), dayISO(0));
  const yesterday = getMetrics(dayISO(-1), dayISO(-1));
  const month = getMetrics(dayISO(-29), dayISO(0));
  const previousMonth = getMetrics(dayISO(-59), dayISO(-30));
  const lowStock = getLowStock();
  const waiting = state.sales.filter((s) => ['pending', 'processing'].includes(s.status));
  const pending = waiting.filter((s) => s.status === 'pending');
  const todo = getTodoItems(lowStock);

  els.kpis.innerHTML = [
    { tone: 'pink', icon: 'i-cart', label: 'Vendas hoje', value: formatCurrency(today.revenue),
      trend: getTrend(today.revenue, yesterday.revenue), note: 'em relação a ontem' },
    { tone: 'lime', icon: 'i-wallet', label: 'Faturamento', value: formatCurrency(month.revenue),
      trend: getTrend(month.revenue, previousMonth.revenue), note: 'em 30 dias' },
    { tone: 'lavender', icon: 'i-clipboard', label: 'Pedidos pendentes', value: waiting.length,
      note: `${pending.length} aguardando pagamento` },
    { tone: 'peach', icon: 'i-alert', label: 'Estoque baixo',
      value: `${lowStock.length} ${plural(lowStock.length, 'produto', 'produtos')}`,
      link: { href: '#produtos', text: 'Ver produtos →' } },
  ].map(kpiTemplate).join('');

  els.mood.innerHTML = moodTemplate(getDailyQuote());
  renderChart();
  els.recent.innerHTML = recentTemplate();
  els.top.innerHTML = topSellersTemplate(month.list);
  els.lowStock.innerHTML = lowStockTemplate(lowStock);
  els.todoCount.textContent = todo.length;
  els.todoCount.hidden = todo.length === 0;
  els.todo.innerHTML = todo.length ? todo.map(todoTemplate).join('')
    : '<li class="todo-empty">Nenhuma pendência identificada nos dados disponíveis.</li>';
  els.reminder.innerHTML = reminderTemplate(lowStock.length, pending.length);
  els.content.querySelectorAll('[data-image-fallback]').forEach((image) => {
    image.addEventListener('error', () => {
      const empty = document.createElement('span');
      empty.className = 'thumb thumb--empty';
      empty.setAttribute('aria-label', 'Imagem indisponível');
      empty.textContent = '—';
      image.replaceWith(empty);
    }, { once: true });
  });
}

function feedbackTemplate() {
  if (state.view === 'loading') {
    return '<div class="empty-state" role="status"><p>Carregando o resumo do seu negócio...</p></div>';
  }
  return `<div class="empty-state" role="alert"><h2>Não foi possível carregar o dashboard</h2>
    <p>Tente novamente. Se continuar, abra o Console (F12) para ver o erro.</p>
    <button class="btn btn--secondary" type="button" data-action="retry">Tentar novamente</button></div>`;
}

/* ---------- Indicadores (cards coloridos) ---------- */

function kpiTemplate(kpi) {
  let meta = '';
  if (kpi.trend) {
    meta = `<span class="trend trend--${kpi.trend.type}">${kpi.trend.text}</span> <span>${kpi.note}</span>`;
  } else if (kpi.link) {
    meta = `<a class="kpi__link" href="${kpi.link.href}">${kpi.link.text}</a>`;
  } else {
    meta = `<span>${kpi.note}</span>`;
  }
  return `<article class="kpi kpi--${kpi.tone}">
    <div class="kpi__head">
      <span class="kpi__icon" aria-hidden="true"><svg class="icon"><use href="#${kpi.icon}"/></svg></span>
      <p class="kpi__label">${kpi.label}</p>
    </div>
    <p class="kpi__value">${kpi.value}</p>
    <p class="kpi__meta">${meta}</p>
  </article>`;
}

/* ---------- Frase do dia ---------- */

// Cada item tem:
//   text   = a frase
//   credit = (opcional) quem disse ou de onde vem a inspiração. Se não tiver, não aparece assinatura.
// Para incluir, trocar ou remover frases, edite apenas esta lista (uma frase por linha, terminando com vírgula).
const QUOTES = [
  // Começando o dia
  { text: 'Você está fazendo o seu melhor. Isso já importa.', credit: 'inspiração em Magic Shop' },
  { text: 'Continue caminhando. Mesmo devagar, você está indo.', credit: 'inspiração em Life Goes On' },
  { text: 'Seu esforço de hoje também faz parte do seu futuro.', credit: 'inspiração em Yet To Come' },
  { text: 'Você não precisa fazer tudo de uma vez.' },
  { text: 'Um passo de cada vez também é progresso.' },
  { text: 'Você chegou até aqui. Continue no seu ritmo.' },

  // Dias difíceis
  { text: 'Está tudo bem não estar bem o tempo todo.', credit: 'inspiração em Life Goes On' },
  { text: 'Mesmo a noite mais escura termina.', credit: 'inspiração em Spring Day' },
  { text: 'Você pode descansar sem desistir.' },
  { text: 'Um dia ruim não apaga tudo o que você construiu.' },
  { text: 'Respira. Você não precisa resolver tudo agora.' },
  { text: 'Hoje pode ser difícil. Isso não significa que você não vai conseguir.' },

  // Sonhos
  { text: 'O futuro ainda está sendo escrito.' },
  { text: 'Você ainda tem muitos capítulos para viver.', credit: 'inspiração em Yet To Come' },
  { text: 'Não tenha pressa para chegar. Continue construindo.' },
  { text: 'O seu caminho não precisa parecer com o de ninguém.' },
  { text: 'Ainda há muito por vir.' },
  { text: 'O que você está construindo hoje importa.' },

  // Mais diretamente BTS
  { text: 'Ame a si mesma, fale por si mesma.', credit: 'RM (BTS), ONU' },
  { text: 'O eu de ontem ainda sou eu.', credit: 'RM (BTS), discurso na ONU, 2018' },
  { text: 'Amanhã posso ser um pouco mais sábia, e esse também sou eu.', credit: 'RM (BTS), discurso na ONU, 2018' },
  { text: 'A vida continua.', credit: 'Life Goes On' },
  { text: 'Você é a estrela da sua própria vida.', credit: 'inspiração em Mikrokosmos' },
  { text: 'Você não precisa apagar quem foi para se tornar quem será.', credit: 'inspiração em Love Yourself' },

  // Mensagem final
  { text: 'Ei. Você não precisa conquistar o mundo hoje. Só precisa dar o próximo passo.', credit: 'Com carinho, da pessoa que acredita em você' },
];

// Muda uma vez por dia (e não a cada atualização da tela)
function getDailyQuote() {
  const now = new Date();
  const dayNumber = Math.floor((now.getTime() - now.getTimezoneOffset() * 60000) / 86400000);
  return QUOTES[dayNumber % QUOTES.length];
}

function moodTemplate(quote) {
  const credit = quote.credit ? `<p class="mood__credit">— ${escapeHtml(quote.credit)}</p>` : '';
  return `<p class="mood__quote">${escapeHtml(quote.text)} <span aria-hidden="true">💜</span></p>${credit}`;
}

/* ---------- Lembrete do dia (muda conforme os seus dados) ---------- */

function reminderTemplate(lowStockCount, pendingCount) {
  let text = 'Nenhum lembrete baseado nos dados disponíveis.';
  if (lowStockCount > 0) {
    text = `Reponha ${lowStockCount} ${plural(lowStockCount, 'produto', 'produtos')} com estoque baixo antes do próximo fim de semana.`;
  } else if (pendingCount > 0) {
    text = `Confirme o pagamento de ${pendingCount} ${plural(pendingCount, 'pedido', 'pedidos')} que ${plural(pendingCount, 'ainda está pendente', 'ainda estão pendentes')}.`;
  }
  return `<h3>Lembrete do dia</h3><p>${escapeHtml(text)}</p><p class="reminder__cheer">Você consegue! <span aria-hidden="true">💜</span></p>`;
}

/* ---------- Assuntos para você ---------- */

function getTodoItems(lowStock) {
  const pending = state.sales.filter((s) => s.status === 'pending');
  const processing = state.sales.filter((s) => s.status === 'processing');
  const bills = state.transactions.filter((t) => t.type === 'expense' && t.status === 'pending');

  return [
    { href: '#vendas', count: pending.length, title: `${plural(pending.length, 'Pedido aguardando', 'Pedidos aguardando')} pagamento`,
      detail: `${formatCurrency(sum(pending, 'total'))} a receber` },
    { href: '#vendas', count: processing.length, title: `${plural(processing.length, 'Pedido', 'Pedidos')} em processamento`,
      detail: 'Confira se já podem ser concluídos' },
    { href: '#produtos', count: lowStock.length, title: `Atualizar estoque de ${lowStock.length} ${plural(lowStock.length, 'produto', 'produtos')}`,
      detail: 'Hora de pensar em repor' },
    { href: '#financeiro', count: bills.length, title: `${plural(bills.length, 'Conta', 'Contas')} a pagar`,
      detail: `${formatCurrency(sum(bills, 'amount'))} em aberto` },
  ].filter((item) => item.count > 0);
}

function todoTemplate(item) {
  return `<li><a class="todo" href="${item.href}">
    <span class="todo__count">${item.count}</span>
    <span class="todo__text"><strong>${escapeHtml(item.title)}</strong><span class="muted">${escapeHtml(item.detail)}</span></span>
    <span class="todo__chevron" aria-hidden="true">›</span>
  </a></li>`;
}

/* ---------- Gráfico: barras (vendas) + linha (faturamento) ---------- */

function paidIn(predicate) {
  const list = state.sales.filter((s) => s.status === 'paid' && predicate(s));
  return { count: list.length, revenue: sum(list, 'total') };
}

function getChartBuckets(mode) {
  if (mode === 'week') { // 12 semanas, cada uma com 7 dias terminando hoje
    return Array.from({ length: 12 }, (_, k) => {
      const weeksAgo = 11 - k;
      const from = dayISO(-(weeksAgo * 7 + 6));
      const to = dayISO(-weeksAgo * 7);
      return { label: shortDate(from), title: `${shortDate(from)} a ${shortDate(to)}`, ...paidIn((s) => s.date >= from && s.date <= to) };
    });
  }
  if (mode === 'month') { // últimos 6 meses
    const now = new Date();
    return Array.from({ length: 6 }, (_, k) => {
      const date = new Date(now.getFullYear(), now.getMonth() - (5 - k), 1);
      const key = toISODate(date).slice(0, 7);
      const label = `${MONTHS[date.getMonth()]}/${String(date.getFullYear()).slice(2)}`;
      return { label, title: label, ...paidIn((s) => s.date.startsWith(key)) };
    });
  }
  return Array.from({ length: 30 }, (_, k) => { // últimos 30 dias
    const iso = dayISO(-(29 - k));
    return { label: shortDate(iso), title: shortDate(iso), ...paidIn((s) => s.date === iso) };
  });
}

// Linha suave passando pelos pontos (curva de Catmull-Rom convertida em Bézier)
function smoothPath(points, minY, maxY) {
  const clamp = (y) => Math.min(Math.max(y, minY), maxY);
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1y = clamp(p1.y + (p2.y - p0.y) / 6);
    const c2y = clamp(p2.y - (p3.y - p1.y) / 6);
    d += ` C${p1.x + (p2.x - p0.x) / 6} ${c1y} ${p2.x - (p3.x - p1.x) / 6} ${c2y} ${p2.x} ${p2.y}`;
  }
  return d;
}

// Carinha sorridente no topo das barras largas (semanas e meses)
function faceTemplate(cx, cy, s) {
  const eye = (dx) => `<circle cx="${cx + dx * s}" cy="${cy}" r="${1.7 * s}"/>`;
  return `<g class="chart__face" aria-hidden="true">${eye(-4)}${eye(4)}<path d="M${cx - 3 * s} ${cy + 3.6 * s}q${3 * s} ${3 * s} ${6 * s} 0"/></g>`;
}

function chartTemplate(buckets) {
  const totalRevenue = buckets.reduce((t, b) => t + b.revenue, 0);
  if (buckets.some((bucket) => bucket.count > 0 && bucket.revenue == null)) {
    return '<p class="muted">Há vendas neste intervalo, mas a API não informou todos os valores necessários para o gráfico.</p>';
  }
  if (totalRevenue === 0 && buckets.every((b) => b.count === 0)) {
    return '<p class="muted">Ainda não há vendas pagas neste intervalo. Registre uma venda e o gráfico ganha vida 🌱</p>';
  }

  const W = 720, H = 260, left = 30, right = 66, top = 16, bottom = 30;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const baseY = top + plotH;
  const maxCount = Math.max(4, Math.ceil(Math.max(...buckets.map((b) => b.count)) / 4) * 4); // ticks sempre inteiros
  const maxRevenue = niceMax(Math.max(...buckets.map((b) => b.revenue), 1));
  const band = plotW / buckets.length;
  const barW = Math.min(band * 0.55, 34);
  const step = buckets.length > 20 ? 3 : buckets.length > 8 ? 2 : 1;
  const yCount = (v) => baseY - (v / maxCount) * plotH;
  const yRevenue = (v) => baseY - (v / maxRevenue) * plotH;

  const grid = [0, 1, 2, 3, 4].map((i) => {
    const y = baseY - (plotH * i) / 4;
    const revenue = ((maxRevenue * i) / 4).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
    return `<line class="chart__grid" x1="${left}" x2="${W - right}" y1="${y}" y2="${y}"/>
      <text class="chart__label" x="${left - 8}" y="${y + 4}" text-anchor="end">${(maxCount * i) / 4}</text>
      <text class="chart__label" x="${W - right + 8}" y="${y + 4}">R$ ${revenue}</text>`;
  }).join('');

  const faceScale = Math.min(barW / 26, 1.3);
  const bars = buckets.map((b, i) => {
    if (b.count === 0) return '';
    const x = left + band * i + (band - barW) / 2;
    const y = yCount(b.count);
    const isLast = i === buckets.length - 1;
    const face = barW >= 22 && baseY - y >= 24 * faceScale ? faceTemplate(x + barW / 2, y + 13 * faceScale, faceScale) : '';
    return `<rect class="chart__bar${isLast ? ' chart__bar--now' : ''}" x="${x}" y="${y}" width="${barW}" height="${baseY - y}" rx="${Math.min(6, barW / 2)}"/>${face}`;
  }).join('');

  const points = buckets.map((b, i) => ({ x: left + band * i + band / 2, y: yRevenue(b.revenue) }));
  const line = `<path class="chart__line" d="${smoothPath(points, top, baseY)}"/>`;
  const last = points[points.length - 1];
  const dots = buckets.length <= 12
    ? points.map((p) => `<circle class="chart__dot" cx="${p.x}" cy="${p.y}" r="3.5"/>`).join('')
    : `<circle class="chart__dot" cx="${last.x}" cy="${last.y}" r="4.5"/>`;

  const labels = buckets.map((b, i) => ((buckets.length - 1 - i) % step === 0
    ? `<text class="chart__label" x="${left + band * i + band / 2}" y="${H - 8}" text-anchor="middle">${escapeHtml(b.label)}</text>` : '')).join('');

  // Áreas invisíveis por cima de cada período, só para mostrar o valor ao passar o mouse
  const hits = buckets.map((b, i) => `<rect class="chart__hit" x="${left + band * i}" y="${top}" width="${band}" height="${plotH}"><title>${escapeHtml(b.title)}: ${b.count} ${plural(b.count, 'venda', 'vendas')} · ${formatCurrency(b.revenue)}</title></rect>`).join('');

  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de vendas e faturamento. Faturamento total no intervalo: ${formatCurrency(totalRevenue)}">${grid}${bars}${line}${dots}${labels}${hits}</svg>`;
}

function renderChart() {
  els.chartRange.textContent = `– ${CHART_RANGE[state.chartMode]}`;
  els.chart.innerHTML = chartTemplate(getChartBuckets(state.chartMode));
}

/* ---------- Pedidos recentes, mais vendidos e estoque baixo ---------- */

function recentTemplate() {
  const sales = [...state.sales]
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? ''))
      || String(b.number ?? '').localeCompare(String(a.number ?? '')))
    .slice(0, 5);
  if (sales.length === 0) return '<p class="muted">Nenhuma venda registrada ainda.</p>';

  const rows = sales.map((sale) => {
    const status = SALE_STATUS[sale.status] ?? { label: sale.status || 'Não informado', badge: 'badge--neutral' };
    return `<tr>
      <td data-label="Pedido"><strong>${escapeHtml(sale.number ?? 'Não informado')}</strong></td>
      <td data-label="Cliente">${escapeHtml(shortName(customerName(sale)))}</td>
      <td data-label="Data">${sale.date ? shortDate(sale.date) : '—'}</td>
      <td data-label="Status"><span class="badge ${status.badge}">${escapeHtml(status.label)}</span></td>
      <td data-label="Valor"><strong>${formatCurrency(sale.total)}</strong></td>
    </tr>`;
  }).join('');

  return `<div class="table-wrap"><table class="table">
    <thead><tr><th scope="col">Pedido</th><th scope="col">Cliente</th><th scope="col">Data</th><th scope="col">Status</th><th scope="col">Valor</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

// Miniatura do produto (foto ou a inicial do nome)
function thumbTemplate(product, fallbackName) {
  if (product?.image) return `<img class="thumb" data-image-fallback src="${escapeHtml(product.image)}" alt="">`;
  const initial = (product?.name ?? fallbackName ?? '?').charAt(0).toUpperCase();
  return `<span class="thumb thumb--empty" aria-hidden="true">${escapeHtml(initial)}</span>`;
}

function miniRow(thumb, name, detail, valueHtml) {
  return `<li class="mini">${thumb}
    <span class="mini__text"><strong>${escapeHtml(name)}</strong><span class="muted">${detail}</span></span>
    <span class="mini__value">${valueHtml}</span></li>`;
}

function topSellersTemplate(periodSales) {
  const totals = new Map();
  periodSales.forEach((sale) => (sale.items ?? []).forEach((item) => {
    if (item.productId == null || item.quantity == null || item.name == null) return;
    const entry = totals.get(item.productId) ?? { productId: item.productId, name: item.name, quantity: 0, revenue: 0 };
    entry.quantity += item.quantity;
    if (item.unitPrice == null) entry.revenue = null;
    else if (entry.revenue !== null) entry.revenue += item.quantity * item.unitPrice;
    totals.set(item.productId, entry);
  }));

  const top = [...totals.values()].sort((a, b) => b.quantity - a.quantity || b.revenue - a.revenue).slice(0, 4);
  if (top.length === 0) return '<p class="muted">Nenhuma venda nos últimos 30 dias.</p>';

  return `<ul class="mini-list">${top.map((entry) => {
    const product = state.products.find((p) => p.id === entry.productId);
    const name = entry.name ?? product?.name ?? 'Não informado';
    return miniRow(thumbTemplate(product, name), name, `${entry.quantity} ${plural(entry.quantity, 'vendido', 'vendidos')}`,
      `<strong>${entry.revenue == null ? formatCurrency(null) : formatCurrency(round2(entry.revenue))}</strong>`);
  }).join('')}</ul>`;
}

function lowStockTemplate(lowStock) {
  if (lowStock.length === 0) {
    return `<p class="muted">${state.products.length
      ? 'Nenhum produto com estoque baixo.'
      : 'Nenhum produto disponível para avaliar o estoque.'}</p>`;
  }
  return `<ul class="mini-list">${lowStock.slice(0, 4).map((p) => {
    const out = p.stock <= 0;
    return miniRow(thumbTemplate(p), p.name, `mínimo: ${p.minStock} un.`,
      `<span class="badge ${out ? 'badge--out' : 'badge--low'}">${out ? 'Esgotado' : `${p.stock} un.`}</span>`);
  }).join('')}</ul>`;
}

/* ---------- Ações rápidas ---------- */

// Vai para outra tela e clica no botão de "novo" dela (abre o formulário direto)
function goAndClick(hash, buttonId) {
  window.addEventListener('hashchange', () => setTimeout(() => $(buttonId).click(), 0), { once: true });
  window.location.hash = hash;
}

function handleQuickAction(event) {
  const button = event.target.closest('[data-quick]');
  if (!button) return;
  if (button.dataset.quick === 'product') goAndClick('#produtos', 'btn-new-product');
  if (button.dataset.quick === 'sale') goAndClick('#vendas', 'btn-new-sale');
}

/* ---------- Inicialização ---------- */

export async function initDashboard() {
  els.chartMode.addEventListener('change', (e) => { state.chartMode = e.target.value; renderChart(); });
  els.actions.addEventListener('click', handleQuickAction);
  els.feedback.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="retry"]')) loadData();
  });

  // Mantém o dashboard atualizado: quando uma venda muda os dados e quando o usuário volta para esta tela
  document.addEventListener('memomi:data-changed', loadData);
  window.addEventListener('hashchange', () => {
    if (!window.location.hash || window.location.hash === '#dashboard') loadData();
  });

  render(); // mostra "Carregando..."
  await loadData();
}