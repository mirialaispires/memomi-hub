import * as storage from './storage.js';
import { escapeHtml, resizeImageToDataURL } from './utils.js';
import { showToast, confirmDialog } from './ui.js';
import { readForm, showFieldErrors } from './form-helpers.js';

const $ = (id) => document.getElementById(id);
const els = {
  tabs: $('st-tabs'),
  panels: [...document.querySelectorAll('[data-settings-panel]')],
  profileForm: $('st-profile-form'),
  businessForm: $('st-business-form'),
  themeForm: $('st-theme-form'),
  logoInput: $('sb-logo'),
  logoPreview: $('sb-logo-preview'),
  logoRemove: $('sb-logo-remove'),
  brand: document.querySelector('.brand'),
  backup: $('st-backup'),
  reset: $('st-reset'),
  migrationPreview: $('st-migration-preview'),
  migrationImport: $('st-migration-import'),
  migrationFeedback: $('st-migration-feedback'),
  notifications: $('st-notify'),
  presets: $('st-presets'),
};

const PROFILE_FIELDS = ['name', 'email'];
const BUSINESS_FIELDS = ['businessName', 'document', 'phone', 'email', 'address'];
const THEME_FIELDS = ['primary', 'secondary'];
const presets = [
  { label: 'Memomi', primary: '#C9E978', secondary: '#F8DDE8' },
  { label: 'Jardim', primary: '#B0D060', secondary: '#DDF1FA' },
  { label: 'Lavanda', primary: '#D9CCF5', secondary: '#F1EBFB' },
];
let settings = {};
let logo = null;
let migrationSnapshot = null;

function applyTheme(theme = {}) {
  const primary = /^#[\da-f]{6}$/i.test(theme.primary ?? '') ? theme.primary : '';
  const secondary = /^#[\da-f]{6}$/i.test(theme.secondary ?? '') ? theme.secondary : '';
  const root = document.documentElement;
  if (primary) {
    root.style.setProperty('--lime-300', primary);
    root.style.setProperty('--lime-100', `${primary}66`);
  } else {
    root.style.removeProperty('--lime-300');
    root.style.removeProperty('--lime-100');
  }
  if (secondary) {
    root.style.setProperty('--pink-100', secondary);
    root.style.setProperty('--pink-300', `${secondary}99`);
  } else {
    root.style.removeProperty('--pink-100');
    root.style.removeProperty('--pink-300');
  }
}

function applyBusinessIdentity() {
  const businessName = settings.businessName || 'Memomi';
  const brandName = els.brand.querySelector('.brand__name');
  if (brandName) brandName.textContent = businessName;
  let image = els.brand.querySelector('.brand__logo');
  if (logo && logo.startsWith('data:image/')) {
    if (!image) {
      image = document.createElement('img');
      image.className = 'brand__logo';
      image.alt = '';
      image.width = 84;
      image.height = 60;
      els.brand.prepend(image);
    }
    image.src = logo;
    brandName.hidden = true;
  } else {
    image?.remove();
    brandName.hidden = false;
  }
  const userName = document.querySelector('.sidebar__footer .user__name');
  if (userName) userName.textContent = businessName;
}

function renderLogoPreview() {
  els.logoPreview.replaceChildren();
  if (logo && logo.startsWith('data:image/')) {
    const image = document.createElement('img');
    image.src = logo;
    image.alt = 'Prévia do logo do negócio';
    els.logoPreview.append(image);
  } else {
    els.logoPreview.textContent = 'Logo padrão';
  }
  els.logoRemove.hidden = !logo;
}

function renderSettings() {
  const profile = settings.profile ?? {};
  els.profileForm.elements.name.value = profile.name ?? 'Administrador';
  els.profileForm.elements.email.value = profile.email ?? '';
  const businessValues = {
    businessName: settings.businessName ?? '',
    document: settings.document ?? '',
    phone: settings.phone ?? '',
    email: settings.email ?? '',
    address: settings.address ?? '',
  };
  BUSINESS_FIELDS.forEach((field) => { els.businessForm.elements[field].value = businessValues[field]; });
  const theme = settings.theme ?? {};
  els.themeForm.elements.primary.value = theme.primary ?? presets[0].primary;
  els.themeForm.elements.secondary.value = theme.secondary ?? presets[0].secondary;
  applyTheme(theme);
  applyBusinessIdentity();
  renderLogoPreview();
  renderPresets();
  renderNotifications();
  $('st-users').innerHTML = `<tr><td data-label="Nome">${escapeHtml(profile.name ?? 'Administrador')}</td><td data-label="E-mail">${escapeHtml(profile.email ?? '—')}</td><td data-label="Perfil">Administrador</td><td data-label="Status"><span class="badge badge--ok">Ativo</span></td></tr>`;
}

function renderPresets() {
  els.presets.querySelectorAll('[data-preset]').forEach((button) => button.remove());
  presets.forEach((preset, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn--secondary';
    button.dataset.preset = String(index);
    button.textContent = preset.label;
    button.addEventListener('click', () => {
      els.themeForm.elements.primary.value = preset.primary;
      els.themeForm.elements.secondary.value = preset.secondary;
      updateThemePreview();
    });
    els.presets.append(button);
  });
}

function updateThemePreview() {
  const preview = $('st-preview');
  preview.style.setProperty('--lime-300', els.themeForm.elements.primary.value);
  preview.style.setProperty('--pink-100', els.themeForm.elements.secondary.value);
  preview.style.setProperty('--pink-300', `${els.themeForm.elements.secondary.value}99`);
}

function renderNotifications() {
  const options = [
    ['lowStock', 'Estoque baixo'],
    ['pendingSales', 'Pedidos aguardando pagamento'],
    ['pendingBills', 'Contas a pagar'],
  ];
  const saved = settings.notifications ?? {};
  els.notifications.innerHTML = options.map(([key, label]) => `<label class="notification-option">
    <input type="checkbox" data-notification="${key}"${saved[key] === false ? '' : ' checked'}> ${label}
  </label>`).join('');
}

function selectTab(name) {
  els.tabs.querySelectorAll('[data-settings-tab]').forEach((button) => {
    const active = button.dataset.settingsTab === name;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  els.panels.forEach((panel) => { panel.hidden = panel.dataset.settingsPanel !== name; });
}

async function loadSettings() {
  try {
    settings = await storage.getSettings();
    logo = settings.logo ?? null;
    renderSettings();
  } catch (error) {
    console.error('Erro ao carregar configurações:', error);
    showToast('Não foi possível carregar as configurações.', 'error');
  }
}

function validateProfile(raw) {
  const errors = {};
  if (!raw.name) errors.name = 'Informe seu nome.';
  if (raw.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.email)) errors.email = 'Informe um e-mail válido.';
  return errors;
}

async function saveProfile(event) {
  event.preventDefault();
  const raw = readForm(els.profileForm, PROFILE_FIELDS);
  const errors = validateProfile(raw);
  if (Object.keys(errors).length) return showFieldErrors(els.profileForm, PROFILE_FIELDS, errors, 'sp');
  showFieldErrors(els.profileForm, PROFILE_FIELDS, {}, 'sp');
  try {
    settings = await storage.saveSettings({ profile: raw });
    renderSettings();
    showToast('Perfil salvo com sucesso.');
  } catch (error) {
    console.error('Erro ao salvar perfil:', error);
    showToast(error.message, 'error');
  }
}

function validateBusiness(raw) {
  const errors = {};
  if (!raw.businessName) errors.businessName = 'Informe o nome do negócio.';
  if (raw.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw.email)) errors.email = 'Informe um e-mail válido.';
  if (raw.phone && raw.phone.replace(/\D/g, '').length < 10) errors.phone = 'Informe o telefone com DDD.';
  return errors;
}

async function saveBusiness(event) {
  event.preventDefault();
  const raw = readForm(els.businessForm, BUSINESS_FIELDS);
  const errors = validateBusiness(raw);
  if (Object.keys(errors).length) return showFieldErrors(els.businessForm, BUSINESS_FIELDS, errors, 'sb');
  showFieldErrors(els.businessForm, BUSINESS_FIELDS, {}, 'sb');
  try {
    settings = await storage.saveSettings({ ...raw, logo });
    applyBusinessIdentity();
    showToast('Dados do negócio salvos com sucesso.');
  } catch (error) {
    console.error('Erro ao salvar dados do negócio:', error);
    showToast(error.message, 'error');
  }
}

async function handleLogoChange() {
  const file = els.logoInput.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    showToast('Escolha um arquivo de imagem válido.', 'error');
    els.logoInput.value = '';
    return;
  }
  try {
    logo = await resizeImageToDataURL(file, 300, 0.75);
    renderLogoPreview();
  } catch (error) {
    console.error('Erro ao processar o logo:', error);
    showToast(error.message, 'error');
  }
}

async function saveTheme(event) {
  event.preventDefault();
  const raw = readForm(els.themeForm, THEME_FIELDS);
  const validColor = (value) => /^#[\da-f]{6}$/i.test(value);
  const errors = {};
  THEME_FIELDS.forEach((field) => {
    if (!validColor(raw[field])) errors[field] = 'Selecione uma cor válida.';
  });
  if (Object.keys(errors).length) return showFieldErrors(els.themeForm, THEME_FIELDS, errors, 'sa');
  showFieldErrors(els.themeForm, THEME_FIELDS, {}, 'sa');
  try {
    settings = await storage.saveSettings({ theme: raw });
    applyTheme(settings.theme);
    showToast('Aparência salva com sucesso.');
  } catch (error) {
    console.error('Erro ao salvar a aparência:', error);
    showToast(error.message, 'error');
  }
}

async function handleNotificationChange(event) {
  const input = event.target.closest('[data-notification]');
  if (!input) return;
  const notifications = { ...(settings.notifications ?? {}), [input.dataset.notification]: input.checked };
  try {
    settings = await storage.saveSettings({ notifications });
    showToast('Preferência de notificação salva.');
  } catch (error) {
    input.checked = !input.checked;
    console.error('Erro ao salvar preferência de notificação:', error);
    showToast(error.message, 'error');
  }
}

async function downloadBackup() {
  try {
    const [products, customers, sales, financialTransactions, stockMovements] = await Promise.all([
      storage.getAll('products'), storage.getAll('customers'), storage.getAll('sales'),
      storage.getAll('financialTransactions'), storage.getAll('stockMovements'),
    ]);
    const [accountSettings, financialSettings, legacyBrowserData] = await Promise.all([
      storage.getSettings(), storage.getFinancialSettings(), Promise.resolve(storage.getLocalMigrationData({ includeKnownDemo: true })),
    ]);
    const backup = {
      version: 2,
      exportedAt: new Date().toISOString(),
      products, customers, sales, financialTransactions, stockMovements,
      settings: accountSettings, financialSettings, legacyBrowserData,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `memomi-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return true;
  } catch (error) {
    console.error('Erro ao gerar backup:', error);
    showToast('Não foi possível gerar o backup.', 'error');
    return false;
  }
}

function renderMigrationPreview(preview) {
  const labels = {
    products: 'Produtos',
    customers: 'Clientes',
    sales: 'Vendas',
    stockMovements: 'Movimentações de estoque',
    financialTransactions: 'Lançamentos financeiros',
  };
  const lines = Object.entries(labels).map(([key, label]) => {
    const item = preview[key];
    return `${label}: ${item.total} encontrados, ${item.importable} novos, ${item.duplicates} duplicados, ${item.invalid} inválidos.`;
  });
  if (preview.settings.status !== 'empty') {
    lines.push(`Configurações: ${preview.settings.status === 'ready' ? 'serão importadas' : 'já existem e serão preservadas'}.`);
  }
  const excluded = Object.values(migrationSnapshot?.excludedKnownDemo ?? {}).reduce((total, count) => total + count, 0);
  if (excluded) lines.push(`${excluded} registro(s) de demonstração conhecidos serão excluídos da importação e continuam no backup local.`);
  els.migrationFeedback.textContent = lines.join(' ');
}

async function previewMigration() {
  els.migrationPreview.disabled = true;
  els.migrationImport.disabled = true;
  els.migrationFeedback.textContent = 'Analisando os dados antigos deste navegador…';
  try {
    migrationSnapshot = storage.getLocalMigrationData();
    const response = await storage.previewLocalMigration(migrationSnapshot);
    renderMigrationPreview(response.data);
    const total = Object.values(migrationSnapshot).reduce((count, value) => (
      count + (Array.isArray(value) ? value.length : 0)
    ), 0) + Object.keys(migrationSnapshot.settings).length;
    els.migrationImport.disabled = total === 0;
    if (total === 0) els.migrationFeedback.textContent = 'Nenhum registro antigo foi encontrado neste navegador.';
  } catch (error) {
    migrationSnapshot = null;
    els.migrationFeedback.textContent = error.message;
    showToast('Não foi possível analisar os dados antigos.', 'error');
  } finally {
    els.migrationPreview.disabled = false;
  }
}

async function backupAndImport() {
  if (!migrationSnapshot) return;
  els.migrationImport.disabled = true;
  try {
    if (!await downloadBackup()) throw new Error('Faça um backup antes de importar os dados.');
    const summary = Object.entries(migrationSnapshot)
      .filter(([, value]) => Array.isArray(value) && value.length)
      .map(([name, value]) => `${value.length} ${name}`)
      .join(', ');
    const confirmed = await confirmDialog({
      title: 'Importar dados deste navegador',
      message: `Um backup JSON foi baixado. Importar: ${summary || 'configurações'}. Registros duplicados ou inválidos serão ignorados; nenhum registro do servidor será sobrescrito e os dados deste navegador não serão apagados. Continuar?`,
      confirmText: 'Importar dados',
    });
    if (!confirmed) return;
    const result = await storage.importLocalMigration(migrationSnapshot);
    const imported = Object.entries(result.data.imported)
      .map(([name, count]) => `${count} ${name}`)
      .join(', ');
    els.migrationFeedback.textContent = `Importação concluída: ${imported}. Os dados antigos permanecem neste navegador.`;
    migrationSnapshot = null;
    els.migrationImport.disabled = true;
    document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    showToast('Dados importados para sua conta.');
  } catch (error) {
    els.migrationFeedback.textContent = error.message;
    showToast('Não foi possível importar os dados.', 'error');
  } finally {
    if (migrationSnapshot) els.migrationImport.disabled = false;
  }
}

async function resetData() {
  const confirmed = await confirmDialog({
    title: 'Apagar dados persistidos da conta',
    message: 'Os cadastros, lançamentos financeiros e configurações persistidos nesta conta serão apagados. Os dados sincronizados da Nuvemshop e as cópias antigas neste navegador não serão alterados. Esta ação não pode ser desfeita.',
    confirmText: 'Apagar dados',
  });
  if (!confirmed) return;
  try {
    await storage.resetAccountData();
    await loadSettings();
    document.dispatchEvent(new CustomEvent('memomi:data-changed'));
    showToast('Dados persistidos da conta apagados. As cópias antigas do navegador foram mantidas.');
  } catch (error) {
    console.error('Erro ao apagar dados locais:', error);
    showToast(error.message, 'error');
  }
}

export async function initSettings() {
  els.tabs.addEventListener('click', (event) => {
    const tab = event.target.closest('[data-settings-tab]');
    if (tab) selectTab(tab.dataset.settingsTab);
  });
  els.profileForm.addEventListener('submit', saveProfile);
  els.businessForm.addEventListener('submit', saveBusiness);
  els.themeForm.addEventListener('submit', saveTheme);
  els.themeForm.addEventListener('input', updateThemePreview);
  els.logoInput.addEventListener('change', handleLogoChange);
  els.logoRemove.addEventListener('click', () => {
    logo = null;
    els.logoInput.value = '';
    renderLogoPreview();
  });
  els.notifications.addEventListener('change', handleNotificationChange);
  els.backup.addEventListener('click', downloadBackup);
  els.reset.addEventListener('click', resetData);
  els.migrationPreview.addEventListener('click', previewMigration);
  els.migrationImport.addEventListener('click', backupAndImport);
  selectTab('perfil');
  await loadSettings();
}
