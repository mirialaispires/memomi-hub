/* ==========================================================
   utils.js — funções auxiliares usadas por vários módulos
   Nada aqui conhece produtos, vendas ou clientes: são apenas
   ferramentas genéricas (formatar, converter, proteger texto).
   ========================================================== */

/* ---------- Formatação ---------- */

// 1234.5 → "R$ 1.234,50"
export function formatCurrency(value) {
  if (value == null || value === '') return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
    .format(amount);
}

// "2026-09-29" (ou data ISO completa) → "29/09/2026"
// Não usamos new Date() aqui de propósito: ele pode "voltar um dia" por causa de fuso horário.
export function formatDate(isoDate) {
  const [year, month, day] = String(isoDate ?? '').slice(0, 10).split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
}

// 12.4 → "+12,4%"   |   -3 → "-3,0%"
export function formatPercent(value) {
  const number = Number(value) || 0;
  const sign = number > 0 ? '+' : '';
  return `${sign}${number.toFixed(1).replace('.', ',')}%`;
}

/* ---------- Conversão ---------- */

// Converte o que o usuário digitou em número. Aceita "12,50", "1.234,56" e "12.5".
// Retorna NaN se não for um número válido (use Number.isNaN para verificar).
export function parseNumber(input) {
  if (typeof input === 'number') return input;
  let text = String(input ?? '').replace(/R\$|\s/g, '');
  if (text === '') return NaN;
  if (text.includes(',')) {
    text = text.replace(/\./g, '').replace(',', '.'); // "1.234,56" → "1234.56"
  }
  return Number(text);
}

/* ---------- Datas ---------- */

// Date → "AAAA-MM-DD" usando o fuso local.
// (toISOString() usa UTC e, à noite no Brasil, já mostraria o dia seguinte.)
export function toISODate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/* ---------- Identificadores ---------- */

// generateId('prod') → "prod_lq3x8k2m9ab"
// BACKEND NECESSÁRIO: quando existir banco de dados, o próprio banco vai gerar os IDs.
export function generateId(prefix = 'id') {
  const random = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}${random}`;
}

/* ---------- Texto e segurança ---------- */

// Protege contra código malicioso ao colocar texto do usuário dentro de HTML.
// Use SEMPRE que montar HTML com innerHTML usando dados digitados.
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Deixa o texto minúsculo e sem acentos, para a busca achar "Caneca" ao digitar "caneca" ou "cáneca".
export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/* ---------- Controle de eventos ---------- */

// Espera o usuário parar de digitar antes de executar a função (útil na busca).
export function debounce(callback, delay = 300) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
}

/* ---------- Imagens ---------- */

// Lê uma imagem escolhida pelo usuário e devolve uma versão reduzida (texto "data URL").
// Reduzir é necessário porque o localStorage guarda só ~5 MB.
// BACKEND NECESSÁRIO: no futuro a imagem será enviada ao servidor.
export function resizeImageToDataURL(file, maxSize = 600, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Este arquivo não é uma imagem válida.'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF'; // fundo branco (PNG transparente vira JPG)
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
