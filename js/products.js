/* ==========================================================
   products.js — tela de Produtos (cadastro, edição, exclusão,
   duplicação, busca, filtros e ordenação).
   Dados: sempre via storage.js (nunca localStorage direto).
   ========================================================== */

import * as storage from './storage.js';
import { formatCurrency, parseNumber, escapeHtml, normalizeText, debounce, resizeImageToDataURL } from './utils.js';
import { showToast, confirmDialog } from './ui.js';

const $ = (id) => document.getElementById(id);

const els = {
  body: $('products-body'), tableWrap: $('products-table-wrap'), feedback: $('products-feedback'),
  search: $('products-search'), filterCategory: $('products-filter-category'),
  filterStock: $('products-filter-stock'), sort: $('products-sort'), btnNew: $('btn-new-product'),
  dialog: $('product-dialog'), dialogTitle: $('product-dialog-title'), form: $('product-form'),
  categoryList: $('pf-category-list'), btnSave: $('pf-save'),
  imageInput: $('pf-image'), imagePreview: $('pf-image-preview'), imageRemove: $('pf-image-remove'),
};

// Campos do formulário (o "name" de cada input no HTML)
const FIELDS = ['name', 'description', 'category', 'sku', 'price', 'promoPrice', 'stock', 'minStock', 'weight', 'status'];
const DECIMAL_FIELDS = ['price', 'promoPrice', 'weight'];
const DEFAULT_FILTERS = { search: '', category: '', stock: '', sort: 'name-asc' };

const state = {
  view: 'loading',          // 'loading' | 'error' | 'ready'
  products: [],
  categories: [],
  filters: { ...DEFAULT_FILTERS },
  editingId: null,          // null = criando produto novo
  image: null,              // imagem escolhida (data URL) ou null
};

/* ---------- Dados ---------- */

async function loadData() {
  try {
    const [products, settings] = await Promise.all([storage.getAll('products'), storage.getSettings()]);
    state.products = products;
    state.categories = [...new Set([
      ...(settings.productCategories ?? []),
      ...products.map((product) => product.category).filter(Boolean),
    ])];
    state.view = 'ready';
  } catch (error) {
    console.error('Erro ao carregar produtos:', error);
    state.view = 'error';
  }
  fillCategoryOptions();
  render();
}

// Se o usuário digitou uma categoria nova, guarda nas configurações
async function saveCategoryIfNew(category) {
  if (state.categories.includes(category)) return;
  await storage.saveSettings({ productCategories: [...state.categories, category] });
}

/* ---------- Regras de estoque, filtros e ordenação ---------- */

function getStockStatus(product) {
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

function getVisibleProducts() {
  const { search, category, stock, sort } = state.filters;
  const query = normalizeText(search);

  const list = state.products.filter((p) =>
    (!query || normalizeText(`${p.name ?? ''} ${p.sku ?? ''}`).includes(query)) &&
    (!category || p.category === category) &&
    (!stock || getStockStatus(p).key === stock)
  );

  const sorters = {
    'name-asc': (a, b) => String(a.name ?? '').localeCompare(String(b.name ?? ''), 'pt-BR'),
    'price-asc': (a, b) => a.price - b.price,
    'price-desc': (a, b) => b.price - a.price,
    'stock-asc': (a, b) => a.stock - b.stock,
    'stock-desc': (a, b) => b.stock - a.stock,
  };
  return list.sort(sorters[sort] ?? sorters['name-asc']);
}

/* ---------- Renderização da lista ---------- */

function fillCategoryOptions() {
  const options = state.categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`);
  els.filterCategory.innerHTML = `<option value="">Todas as categorias</option>${options.join('')}`;
  els.filterCategory.value = state.filters.category;
  els.categoryList.innerHTML = state.categories.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
}

function render() {
  const products = getVisibleProducts();
  const showTable = state.view === 'ready' && products.length > 0;
  els.tableWrap.hidden = !showTable;
  els.body.innerHTML = showTable ? products.map(rowTemplate).join('') : '';
  els.feedback.innerHTML = showTable ? '' : feedbackTemplate();
  els.body.querySelectorAll('[data-image-fallback]').forEach((image) => {
    image.addEventListener('error', () => {
      const empty = document.createElement('span');
      empty.className = 'thumb thumb--empty';
      empty.setAttribute('aria-label', 'Imagem indisponível');
      empty.textContent = '—';
      image.replaceWith(empty);
    }, { once: true });
  });
}

function rowTemplate(p) {
  const stock = getStockStatus(p);
  const stockText = p.source === 'nuvemshop' && !p.inventoryManaged
    ? 'Não controlado'
    : p.stock == null ? 'Não informado' : `${p.stock} un.`;
  const nameValue = p.name ?? 'Não informado';
  const categoryValue = p.category ?? 'Não informada';
  const thumb = p.image
    ? `<img class="thumb" data-image-fallback src="${escapeHtml(p.image)}" alt="">`
    : `<span class="thumb thumb--empty" aria-hidden="true">${escapeHtml(nameValue.charAt(0).toUpperCase())}</span>`;
  const price = p.promoPrice != null
    ? `<strong>${formatCurrency(p.promoPrice)}</strong> <s class="muted">${formatCurrency(p.price)}</s>`
    : `<strong>${formatCurrency(p.price)}</strong>`;
  const status = p.status === 'active'
    ? '<span class="badge badge--ok">Ativo</span>'
    : p.status === 'inactive'
      ? '<span class="badge badge--neutral">Inativo</span>'
      : '<span class="badge badge--neutral">Não informado</span>';
  const name = escapeHtml(nameValue);
  const button = (action, icon, label) =>
    `<button class="icon-btn" type="button" data-action="${action}" aria-label="${label} ${name}" title="${label}"><svg class="icon" aria-hidden="true"><use href="#${icon}"/></svg></button>`;

  const actions = p.source === 'nuvemshop' ? '' : `${button('edit', 'i-edit', 'Editar')}${button('duplicate', 'i-copy', 'Duplicar')}${button('delete', 'i-trash', 'Excluir')}`;

  return `<tr data-id="${escapeHtml(p.id)}">
    <td data-label="Produto"><div class="product-cell">${thumb}<div class="product-cell__text"><strong>${name}</strong><span class="muted">${escapeHtml(p.sku || 'Sem SKU')}</span></div></div></td>
    <td data-label="Categoria">${escapeHtml(categoryValue)}</td>
    <td data-label="Preço">${price}</td>
    <td data-label="Estoque">${stockText} <span class="badge badge--${stock.key}">${stock.label}</span></td>
    <td data-label="Status">${status}</td>
    <td data-label="Ações" class="actions">${actions}</td>
  </tr>`;
}

// Estados: carregando, erro, vazio e "nenhum resultado"
function feedbackTemplate() {
  if (state.view === 'loading') {
    return '<div class="empty-state" role="status"><p>Carregando produtos...</p></div>';
  }
  if (state.view === 'error') {
    return `<div class="empty-state" role="alert"><h2>Não foi possível carregar os produtos</h2>
      <p>Tente novamente. Se continuar, abra o Console (F12) para ver o erro.</p>
      <button class="btn btn--secondary" type="button" data-action="retry">Tentar novamente</button></div>`;
  }
  if (state.products.length === 0) {
    return `<div class="empty-state"><h2>Você ainda não possui produtos cadastrados.</h2>
      <p>Cadastre o primeiro para começar.</p>
      <button class="btn btn--primary" type="button" data-action="new">+ Cadastrar primeiro produto</button></div>`;
  }
  return `<div class="empty-state"><h2>Nenhum produto encontrado</h2>
    <p>Nenhum produto combina com a busca ou com os filtros.</p>
    <button class="btn btn--secondary" type="button" data-action="clear-filters">Limpar filtros</button></div>`;
}

/* ---------- Formulário: abrir e preencher ---------- */

function openForm(product = null) {
  state.editingId = product?.id ?? null;
  state.image = product?.image ?? null;

  els.form.reset();
  els.dialogTitle.textContent = product ? 'Editar produto' : 'Novo produto';

  const values = product ?? { status: 'active', stock: 0, minStock: 5 };
  FIELDS.forEach((field) => {
    const value = values[field];
    els.form.elements[field].value = value == null ? ''
      : DECIMAL_FIELDS.includes(field) ? String(value).replace('.', ',') : value;
  });

  showErrors({});
  renderImagePreview();
  els.dialog.showModal();
  els.form.elements.name.focus();
}

/* ---------- Formulário: validação ---------- */

function readForm() {
  return Object.fromEntries(FIELDS.map((f) => [f, els.form.elements[f].value.trim()]));
}

function checkWholeNumber(value, label) {
  const number = Number(value);
  if (value === '' || !Number.isInteger(number)) return `${label} deve ser um número inteiro.`;
  if (number < 0) return `${label} não pode ser negativo.`;
  return '';
}

function validate(raw) {
  const errors = {};
  if (!raw.name) errors.name = 'Informe o nome do produto.';
  if (!raw.category) errors.category = 'Informe a categoria.';

  const price = parseNumber(raw.price);
  if (Number.isNaN(price) || price <= 0) errors.price = 'Informe um preço numérico maior que zero. Ex.: 29,90';

  if (raw.promoPrice) {
    const promo = parseNumber(raw.promoPrice);
    if (Number.isNaN(promo) || promo < 0) errors.promoPrice = 'Informe um valor numérico válido.';
    else if (!Number.isNaN(price) && promo >= price) errors.promoPrice = 'O preço promocional deve ser menor que o preço.';
  }

  const stockError = checkWholeNumber(raw.stock, 'O estoque');
  if (stockError) errors.stock = stockError;
  const minStockError = checkWholeNumber(raw.minStock, 'O estoque mínimo');
  if (minStockError) errors.minStock = minStockError;

  if (raw.weight) {
    const weight = parseNumber(raw.weight);
    if (Number.isNaN(weight) || weight < 0) errors.weight = 'Informe um peso numérico. Ex.: 0,35';
  }

  const skuInUse = raw.sku && state.products.some((p) =>
    p.id !== state.editingId && normalizeText(p.sku) === normalizeText(raw.sku));
  if (skuInUse) errors.sku = 'Já existe um produto com este código/SKU.';

  return errors;
}

// Mostra (ou limpa) as mensagens de erro embaixo de cada campo
function showErrors(errors) {
  FIELDS.forEach((field) => {
    const input = els.form.elements[field];
    const box = $(`pf-${field}-error`);
    const message = errors[field];
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    box.textContent = message ?? '';
    box.hidden = !message;
  });
  const firstWithError = FIELDS.find((f) => errors[f]);
  if (firstWithError) els.form.elements[firstWithError].focus();
}

/* ---------- Formulário: salvar ---------- */

async function handleSubmit(event) {
  event.preventDefault();

  const raw = readForm();
  const errors = validate(raw);
  if (Object.keys(errors).length > 0) {
    showErrors(errors);
    return;
  }
  showErrors({});

  const data = {
    name: raw.name,
    description: raw.description,
    category: raw.category,
    sku: raw.sku,
    price: parseNumber(raw.price),
    promoPrice: raw.promoPrice ? parseNumber(raw.promoPrice) : null,
    stock: Number(raw.stock),
    minStock: Number(raw.minStock),
    weight: raw.weight ? parseNumber(raw.weight) : null,
    status: raw.status,
    image: state.image, // BACKEND NECESSÁRIO: no futuro, enviar o arquivo ao servidor e guardar só o endereço
  };

  els.btnSave.disabled = true;
  try {
    await saveCategoryIfNew(data.category);
    if (state.editingId) {
      await storage.update('products', state.editingId, data);
      showToast('Produto atualizado com sucesso.');
    } else {
      // "source" e "externalId" preparam a futura importação da Nuvemshop
      await storage.create('products', { ...data, source: 'manual', externalId: null });
      showToast('Produto cadastrado com sucesso.');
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

/* ---------- Imagem ---------- */

async function handleImageChange() {
  const file = els.imageInput.files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Escolha um arquivo de imagem (JPG, PNG ou WebP).', 'error');
    els.imageInput.value = '';
    return;
  }
  try {
    state.image = await resizeImageToDataURL(file); // reduz para caber no localStorage
    renderImagePreview();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function renderImagePreview() {
  els.imagePreview.replaceChildren();
  if (state.image) {
    const img = document.createElement('img');
    img.src = state.image;
    img.alt = 'Prévia da imagem do produto';
    els.imagePreview.append(img);
  } else {
    els.imagePreview.textContent = 'Sem imagem';
  }
  els.imageRemove.hidden = !state.image;
}

/* ---------- Ações da lista ---------- */

async function duplicateProduct(product) {
  const { id, createdAt, updatedAt, ...copy } = product;
  try {
    // O SKU fica vazio na cópia porque ele precisa ser único
    await storage.create('products', { ...copy, name: `${product.name} (cópia)`, sku: '', source: 'manual', externalId: null });
    await loadData();
    showToast('Produto duplicado com sucesso.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function deleteProduct(product) {
  const confirmed = await confirmDialog({
    title: 'Excluir produto',
    message: `Deseja excluir "${product.name}"? Esta ação não pode ser desfeita.`,
    confirmText: 'Excluir',
  });
  if (!confirmed) return;
  try {
    await storage.remove('products', product.id);
    await loadData();
    showToast('Produto excluído com sucesso.');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function handleTableClick(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const product = state.products.find((p) => p.id === button.closest('tr').dataset.id);
  if (!product) return;

  if (button.dataset.action === 'edit') openForm(product);
  if (button.dataset.action === 'duplicate') duplicateProduct(product);
  if (button.dataset.action === 'delete') deleteProduct(product);
}

function resetFilters() {
  state.filters = { ...DEFAULT_FILTERS };
  els.search.value = '';
  els.filterCategory.value = '';
  els.filterStock.value = '';
  els.sort.value = DEFAULT_FILTERS.sort;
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

export async function initProducts() {
  els.btnNew.addEventListener('click', () => openForm());
  els.body.addEventListener('click', handleTableClick);
  els.feedback.addEventListener('click', handleFeedbackClick);

  els.search.addEventListener('input', debounce((e) => setFilter('search', e.target.value), 200));
  els.filterCategory.addEventListener('change', (e) => setFilter('category', e.target.value));
  els.filterStock.addEventListener('change', (e) => setFilter('stock', e.target.value));
  els.sort.addEventListener('change', (e) => setFilter('sort', e.target.value));

  els.form.addEventListener('submit', handleSubmit);
  els.imageInput.addEventListener('change', handleImageChange);
  els.imageRemove.addEventListener('click', () => {
    state.image = null;
    els.imageInput.value = '';
    renderImagePreview();
  });
  els.dialog.querySelectorAll('[data-close]').forEach((button) =>
    button.addEventListener('click', () => els.dialog.close()));

  // Uma venda muda estoque e compras: recarrega quando os dados mudarem
  document.addEventListener('memomi:data-changed', loadData);

  render(); // mostra "Carregando..."
  await loadData();
}