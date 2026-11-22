import { randomUUID } from 'node:crypto';
import { getSnapshot } from '../nuvemshop/repository.js';
import { listRecordsForUser } from '../data/repository.js';
import { config } from '../config.js';
import { mapProducts } from '../../../js/nuvemshop-data.js';
import { classifyIntent } from './intent-classifier.js';
import {
  conversationBelongsToUser,
  saveInteraction,
} from './repository.js';

const normalize = (value) => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('pt-BR')
  .replace(/[^a-z0-9-]+/g, ' ')
  .trim();

const statusLabels = {
  paid: 'pago',
  pending: 'pendente',
  processing: 'em processamento',
  authorized: 'autorizado',
  cancelled: 'cancelado',
  canceled: 'cancelado',
  refunded: 'reembolsado',
  partially_refunded: 'parcialmente reembolsado',
  open: 'aberto',
  closed: 'concluído',
  shipped: 'enviado',
  delivered: 'entregue',
};

function getProducts(userId) {
  const localProducts = listRecordsForUser(userId, 'products');
  const remoteSnapshot = config.nuvemshopStoreId
    ? getSnapshot(config.nuvemshopStoreId, ['products', 'variants', 'categories'])
    : { products: [], variants: [], categories: [] };
  return [...localProducts, ...mapProducts(remoteSnapshot)];
}

function matchingProducts(products, query) {
  const normalizedQuery = normalize(query);
  if (!normalizedQuery) return [];
  const terms = normalizedQuery.split(/\s+/).filter((term) => term.length > 1);
  if (!terms.length) return [];
  return products.filter((product) => {
    const searchable = normalize(`${product.name ?? ''} ${product.sku ?? ''}`);
    return searchable.includes(normalizedQuery)
      || terms.every((term) => searchable.includes(term));
  }).slice(0, 3);
}

function formatPrice(price) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(price);
}

function statusLabel(value) {
  if (typeof value !== 'string' || !value) return 'não informado';
  return statusLabels[normalize(value).replaceAll(' ', '_')] ?? value;
}

function productAnswer(userId, query, intent) {
  const matches = matchingProducts(getProducts(userId), query);
  if (!matches.length) {
    return {
      answer: query
        ? `Não encontrei “${query}” nos produtos locais ou nos dados sincronizados disponíveis.`
        : 'Diga o nome ou o SKU do produto que você procura.',
      requiresHuman: false,
    };
  }

  const descriptions = matches.map((product) => {
    const name = product.name || 'Produto sem nome';
    if (intent === 'consultar_estoque') {
      if (!Number.isFinite(product.stock)) return `${name}: quantidade de estoque não informada nos dados disponíveis.`;
      return `${name}: ${product.stock} unidade(s) registradas em estoque.`;
    }
    if (!Number.isFinite(product.price)) return `${name}: preço não informado nos dados disponíveis.`;
    return `${name}: ${formatPrice(product.price)}.`;
  });
  return { answer: descriptions.join('\n'), requiresHuman: false };
}

function getOrders(userId) {
  const localSales = listRecordsForUser(userId, 'sales').map((sale) => ({
    number: sale.number,
    status: sale.status,
    date: sale.date,
    shippingStatus: sale.shippingStatus,
  }));
  const remoteOrders = config.nuvemshopStoreId
    ? getSnapshot(config.nuvemshopStoreId, 'orders').orders.map((order) => ({
      number: order.number ?? order.id,
      status: order.payment_status ?? order.status,
      date: order.created_at ?? order.paid_at,
      shippingStatus: order.shipping_status ?? order.fulfillment_status,
    }))
    : [];
  return [...localSales, ...remoteOrders];
}

function orderAnswer(userId, orderNumber, intent) {
  if (!orderNumber) {
    return {
      answer: 'Informe o número do pedido para consultar os dados registrados. Não envie CPF, e-mail ou dados de pagamento.',
      requiresHuman: false,
    };
  }
  const normalizedNumber = normalize(orderNumber);
  const order = getOrders(userId).find((candidate) => (
    normalize(candidate.number) === normalizedNumber
  ));
  if (!order) {
    return {
      answer: 'Não localizei esse número entre os pedidos e vendas disponíveis. Um atendente pode ajudar a verificar.',
      requiresHuman: true,
    };
  }

  const status = statusLabel(order.status);
  const date = typeof order.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(order.date)
    ? ` Registrado em ${order.date.slice(0, 10)}.`
    : '';
  if (intent === 'consultar_prazo') {
    const shippingStatus = typeof order.shippingStatus === 'string'
      ? statusLabel(order.shippingStatus)
      : null;
    const shippingInfo = shippingStatus ? ` Situação de envio registrada: ${shippingStatus}.` : '';
    return {
      answer: `O status registrado para o pedido ${order.number} é ${status}.${shippingInfo}${date} Não há previsão de entrega estruturada nos dados disponíveis; encaminhe essa dúvida para atendimento humano.`,
      requiresHuman: true,
    };
  }
  return {
    answer: `O status registrado para o pedido ${order.number} é ${status}.${date}`,
    requiresHuman: false,
  };
}

function buildAnswer(userId, classification) {
  switch (classification.intent) {
    case 'saudacao':
      return { answer: 'Olá! Posso ajudar a consultar produtos, estoque, pedidos e prazos registrados.', requiresHuman: false };
    case 'consultar_produto':
    case 'consultar_estoque':
      return productAnswer(userId, classification.query, classification.intent);
    case 'consultar_pedido':
    case 'consultar_prazo':
      return orderAnswer(userId, classification.order_number, classification.intent);
    case 'faq':
      return {
        answer: 'Ainda não há respostas de FAQ revisadas cadastradas. Para evitar informar uma política incorreta, vou encaminhar essa dúvida para atendimento humano.',
        requiresHuman: true,
      };
    case 'atendimento_humano':
      return { answer: 'Entendi. Esta conversa foi sinalizada para atendimento humano.', requiresHuman: true };
    default:
      return {
        answer: 'Não consegui identificar essa dúvida com segurança. Vou sinalizar para atendimento humano.',
        requiresHuman: true,
      };
  }
}

export async function processMessage({ userId, message, conversationId }) {
  if (conversationId && !conversationBelongsToUser(userId, conversationId)) {
    const error = new Error('Conversa não encontrada.');
    error.status = 404;
    throw error;
  }

  const classification = await classifyIntent(message);
  const { answer, requiresHuman } = buildAnswer(userId, classification);
  const resolvedConversationId = conversationId ?? randomUUID();
  const saved = saveInteraction({
    userId,
    conversationId: resolvedConversationId,
    userText: message,
    answer,
    intent: classification.intent,
    requiresHuman,
  });

  return {
    conversationId: saved.conversationId,
    intent: classification.intent,
    source: 'rules',
    requiresHuman,
    messages: [saved.userMessage, saved.assistantMessage],
  };
}
