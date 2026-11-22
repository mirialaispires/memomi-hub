/* ==========================================================
   navigation.js — navegação entre telas e controle da sidebar
   A tela atual é guardada no endereço (#produtos, #vendas...),
   então o botão "voltar" do navegador e o F5 funcionam.
   ========================================================== */

const DEFAULT_PAGE = 'dashboard';
const MOBILE_BREAKPOINT = 768; // px — mesmo valor usado no responsive.css

// Título e descrição do header para cada tela.
// "title" pode ser função quando o texto muda (ex.: saudação).
const PAGES = {
  dashboard:     { title: () => `${getGreeting()}! 🌱`, description: 'Que hoje seja um dia de boas vendas e clientes felizes!', label: 'Dashboard' },
  produtos:      { title: () => 'Produtos',      description: 'Cadastre e organize os produtos da loja.',   label: 'Produtos' },
  vendas:        { title: () => 'Vendas',        description: 'Registre e acompanhe os pedidos.',           label: 'Vendas' },
  clientes:      { title: () => 'Clientes',      description: 'Conheça quem compra de você.',               label: 'Clientes' },
  estoque:       { title: () => 'Estoque',       description: 'Controle entradas, saídas e níveis mínimos.', label: 'Estoque' },
  assistente:    { title: () => 'Assistente',    description: 'Consulte os dados registrados e encaminhe dúvidas quando necessário.', label: 'Assistente' },
  financeiro:    { title: () => 'Financeiro',    description: 'Receitas, despesas e saldo do período.',     label: 'Financeiro' },
  relatorios:    { title: () => 'Relatórios',    description: 'Analise os números do negócio.',             label: 'Relatórios' },
  integracoes:   { title: () => 'Integrações',   description: 'Conecte o Memomi Hub a outros serviços.',    label: 'Integrações' },
  configuracoes: { title: () => 'Configurações', description: 'Ajuste o sistema ao seu jeito.',             label: 'Configurações' },
};

// Elementos da página que vamos controlar
const els = {
  sidebar: document.getElementById('sidebar'),
  overlay: document.getElementById('overlay'),
  btnCollapse: document.getElementById('btn-collapse'),
  btnMenu: document.getElementById('btn-menu'),
  title: document.getElementById('page-title'),
  desc: document.getElementById('page-desc'),
  main: document.getElementById('conteudo'),
  links: document.querySelectorAll('.nav__link'),
  pages: document.querySelectorAll('.page'),
};

function getGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function isMobile() {
  return window.innerWidth <= MOBILE_BREAKPOINT;
}

/* ---------- Troca de tela ---------- */

function getCurrentPageId() {
  const id = window.location.hash.replace('#', '');
  return PAGES[id] ? id : DEFAULT_PAGE;
}

function showCurrentPage() {
  const id = getCurrentPageId();
  const page = PAGES[id];

  // Mostra só a seção da tela atual
  els.pages.forEach((section) => {
    section.hidden = section.dataset.page !== id;
  });

  // Marca o item ativo do menu
  els.links.forEach((link) => {
    const isActive = link.dataset.page === id;
    link.classList.toggle('is-active', isActive);
    if (isActive) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  // Atualiza o header e o título da aba do navegador
  els.title.textContent = page.title();
  els.desc.textContent = page.description;
  document.title = `${page.label} · Memomi Hub`;

  closeMobileMenu();
  window.scrollTo(0, 0);
}

/* ---------- Sidebar: recolher (desktop) ---------- */

function toggleCollapse() {
  const collapsed = document.body.classList.toggle('is-collapsed');
  els.btnCollapse.setAttribute('aria-expanded', String(!collapsed));
  els.btnCollapse.setAttribute('aria-label', collapsed ? 'Expandir menu' : 'Recolher menu');
  // Ainda não salvamos essa preferência. Quando o storage.js existir (Etapa 2),
  // ele poderá guardar isso.
}

/* ---------- Sidebar: abrir/fechar (celular) ---------- */

function openMobileMenu() {
  els.sidebar.classList.add('is-open');
  els.overlay.hidden = false;
  els.btnMenu.setAttribute('aria-expanded', 'true');
}

function closeMobileMenu() {
  els.sidebar.classList.remove('is-open');
  els.overlay.hidden = true;
  els.btnMenu.setAttribute('aria-expanded', 'false');
}

/* ---------- Inicialização ---------- */

export function initNavigation() {
  window.addEventListener('hashchange', showCurrentPage);

  els.btnCollapse.addEventListener('click', toggleCollapse);
  els.btnMenu.addEventListener('click', openMobileMenu);
  els.overlay.addEventListener('click', closeMobileMenu);

  // Esc fecha o menu no celular
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isMobile()) closeMobileMenu();
  });

  // Se a janela crescer, garante que o menu mobile não fique preso aberto
  window.addEventListener('resize', () => {
    if (!isMobile()) closeMobileMenu();
  });

  showCurrentPage();
}
