const PAYMENT_METHODS = new Set(['pix', 'card', 'cash', 'other']);
const RECURRENCES = new Set(['weekly', 'monthly', 'quarterly', 'yearly']);
const COST_BEHAVIORS = new Set(['fixed', 'variable', 'unknown']);

function decimalToCents(value, label) {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof raw !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(raw)) {
    throw new TypeError(`${label} deve ser um valor monetário com no máximo duas casas decimais.`);
  }
  const [whole, fraction = ''] = raw.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new TypeError(`${label} excede o limite permitido.`);
  return Number(cents);
}

function text(value, field, maxLength, required = false) {
  if (typeof value !== 'string') throw new TypeError(`${field} deve ser texto.`);
  const result = value.trim();
  if (required && !result) throw new TypeError(`${field} é obrigatório.`);
  if (result.length > maxLength) throw new TypeError(`${field} excede o limite permitido.`);
  return result;
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function normalizeTransaction(input, { allowId = false, requireId = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Lançamento financeiro inválido.');
  }

  const type = input.type;
  if (type !== 'income' && type !== 'expense') throw new TypeError('Tipo de lançamento inválido.');

  const amountCents = decimalToCents(input.amount, 'Valor');
  if (amountCents <= 0) throw new TypeError('Informe um valor monetário maior que zero.');

  if (!validDate(input.date)) throw new TypeError('Data inválida. Use o formato AAAA-MM-DD.');
  if (!PAYMENT_METHODS.has(input.paymentMethod)) throw new TypeError('Forma de pagamento inválida.');
  if (input.status !== 'paid' && input.status !== 'pending') throw new TypeError('Situação inválida.');

  const costBehavior = type === 'expense' ? (input.costBehavior ?? 'unknown') : 'unknown';
  if (!COST_BEHAVIORS.has(costBehavior)) throw new TypeError('Classificação de custo inválida.');
  const recurring = type === 'expense' && input.recurring === true;
  const recurrenceFrequency = recurring ? input.recurrenceFrequency : null;
  if (recurring && !RECURRENCES.has(recurrenceFrequency)) {
    throw new TypeError('Periodicidade recorrente inválida.');
  }

  const linkedOrderId = input.linkedOrderId == null || input.linkedOrderId === ''
    ? null
    : text(input.linkedOrderId, 'Pedido vinculado', 128);
  if (linkedOrderId && type !== 'income') {
    throw new TypeError('Somente receitas podem ser vinculadas a um pedido.');
  }

  const normalized = {
    type,
    amountCents,
    date: input.date,
    description: text(input.description, 'Descrição', 120, true),
    category: text(input.category, 'Categoria', 60, true),
    paymentMethod: input.paymentMethod,
    status: input.status,
    notes: input.notes == null ? '' : text(input.notes, 'Observação', 300),
    costBehavior,
    recurring,
    recurrenceFrequency,
    linkedOrderId,
  };

  if (allowId) {
    if (requireId && input.id == null) throw new TypeError('O identificador é obrigatório para importar um lançamento.');
    if (input.id != null) normalized.id = text(String(input.id), 'Identificador', 128, true);
  }
  return normalized;
}

export function normalizeCashBalance(input) {
  if (input === null) return null;
  return decimalToCents(input, 'Saldo disponível');
}
