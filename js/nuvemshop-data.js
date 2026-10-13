const REMOTE_PREFIX = 'nuvemshop_';
const RESOURCE_BY_COLLECTION = {
  products: 'products',
  customers: 'customers',
  sales: 'sales',
};
const CACHE_MS = 15000;
const cache = new Map();

function localized(value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  return value.pt ?? value['pt-BR'] ?? value.es ?? value.en
    ?? Object.values(value).find((text) => typeof text === 'string') ?? '';
}

function numeric(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function imageUrl(image) {
  const source = typeof image === 'string' ? image : image?.src ?? image?.url;
  if (typeof source !== 'string' || !source.trim()) return null;
  try {
    const url = new URL(source.trim());
    if (url.protocol === 'http:') url.protocol = 'https:';
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function imageUrls(images) {
  return Array.isArray(images) ? images.map(imageUrl).filter(Boolean) : [];
}

export function mapProducts(snapshot) {
  const categories = new Map(snapshot.categories.map((category) => [
    String(category.id),
    localized(category.name),
  ]));
  const variantsByProduct = new Map();
  snapshot.variants.forEach((entry) => {
    const key = String(entry.productId);
    const variants = variantsByProduct.get(key) ?? [];
    variants.push({ ...entry.variant, stockManagement: entry.stockManagement });
    variantsByProduct.set(key, variants);
  });

  return snapshot.products.map((product) => {
    const variants = variantsByProduct.get(String(product.id)) ?? [];
    const prices = variants.map((variant) => numeric(variant.price)).filter((price) => price !== null);
    const promotionalPrices = variants.map((variant) => numeric(variant.promotional_price))
      .filter((price) => price !== null && price > 0);
    const tracked = variants.filter((variant) => variant.stockManagement);
    const trackedStock = tracked.map((variant) => numeric(variant.stock));
    const stock = trackedStock.length && trackedStock.every((quantity) => quantity !== null)
      ? trackedStock.reduce((total, quantity) => total + quantity, 0)
      : null;
    const categoryRef = Array.isArray(product.categories) ? product.categories[0] : null;
    const categoryId = typeof categoryRef === 'object' ? categoryRef?.id : categoryRef;
    const category = (typeof categoryRef === 'object' && localized(categoryRef?.name))
      || categories.get(String(categoryId)) || null;
    const productImages = imageUrls(Array.isArray(product.images)
      ? product.images
      : product.image ? [product.image] : []);
    const name = localized(product.name) || null;

    return {
      id: `${REMOTE_PREFIX}product_${product.id}`,
      externalId: String(product.id),
      source: 'nuvemshop',
      name,
      description: localized(product.description) || null,
      category,
      sku: variants.find((variant) => variant.sku)?.sku ?? null,
      price: prices.length ? Math.min(...prices) : numeric(product.price),
      promoPrice: promotionalPrices.length ? Math.min(...promotionalPrices) : null,
      stock,
      inventoryManaged: tracked.length > 0,
      weight: numeric(product.weight),
      status: typeof product.published === 'boolean' ? (product.published ? 'active' : 'inactive') : null,
      image: productImages[0] ?? null,
      images: productImages,
      variants: variants.map((variant) => ({
        id: String(variant.id),
        sku: variant.sku ?? null,
        price: numeric(variant.price),
        stock: numeric(variant.stock),
        inventoryManaged: Boolean(variant.stockManagement),
      })),
      createdAt: product.created_at ?? null,
      updatedAt: product.updated_at ?? null,
    };
  });
}

export function mapCustomers(customers) {
  return customers.map((customer) => ({
    id: `${REMOTE_PREFIX}customer_${customer.id}`,
    externalId: String(customer.id),
    source: 'nuvemshop',
    name: localized(customer.name)
      || `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim()
      || null,
    phone: customer.phone ?? customer.default_address?.phone ?? null,
    email: customer.email ?? null,
    createdAt: customer.created_at ?? null,
    updatedAt: customer.updated_at ?? null,
  }));
}

function saleStatus(order) {
  if (order.cancelled_at || order.status === 'cancelled') return 'cancelled';
  if (order.payment_status === 'partially_refunded') return 'partially_refunded';
  if (order.payment_status === 'refunded') return 'refunded';
  if (order.payment_status === 'paid') return 'paid';
  if (order.payment_status === 'pending') return 'pending';
  if (order.payment_status === 'authorized') return 'processing';
  return null;
}

function paymentMethod(order) {
  const rawValue = order.payment_details?.method ?? order.gateway;
  if (typeof rawValue !== 'string' || !rawValue.trim()) return null;
  const value = rawValue.toLowerCase();
  if (value.includes('pix')) return 'pix';
  if (value.includes('card') || value.includes('credit') || value.includes('debit')) return 'card';
  if (value.includes('cash') || value.includes('dinheiro')) return 'cash';
  return rawValue;
}

export function mapOrders(orders, customers) {
  return orders.map((order) => {
    const total = numeric(order.total);
    const subtotal = numeric(order.subtotal);
    const customer = order.customer?.id == null
      ? customers.find((item) => item.email && item.email.toLowerCase() === String(order.contact_email ?? '').toLowerCase())
      : order.customer;
    return {
      id: `${REMOTE_PREFIX}order_${order.id}`,
      externalId: String(order.id),
      source: 'nuvemshop',
      number: String(order.number ?? order.id),
      customerId: customer?.id == null
        ? null
        : `${REMOTE_PREFIX}customer_${customer.id}`,
      date: order.created_at ?? order.paid_at
        ? String(order.created_at ?? order.paid_at).slice(0, 10)
        : null,
      items: (Array.isArray(order.products) ? order.products : []).map((item) => ({
        productId: item.product_id == null ? null : `${REMOTE_PREFIX}product_${item.product_id}`,
        variantId: item.variant_id == null ? null : String(item.variant_id),
        name: localized(item.name) || null,
        quantity: numeric(item.quantity) == null ? null : Math.trunc(numeric(item.quantity)),
        unitPrice: numeric(item.price),
      })),
      subtotal,
      discount: subtotal === null || total === null ? null : Math.max(0, subtotal - total),
      total,
      paymentMethod: paymentMethod(order),
      status: saleStatus(order),
    };
  });
}

async function fetchSnapshot(collection) {
  const cached = cache.get(collection);
  if (cached && Date.now() - cached.time < CACHE_MS) return cached.data;
  if (cached?.pending) return cached.pending;

  const resource = RESOURCE_BY_COLLECTION[collection];
  const pending = fetch(`/api/nuvemshop/snapshot?resource=${resource}`, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  }).then(async (response) => {
    if (!response.ok) throw new Error('Não foi possível carregar os dados sincronizados da Nuvemshop.');
    const snapshot = await response.json();
    if (!snapshot || typeof snapshot !== 'object') {
      throw new Error('O servidor retornou dados sincronizados inválidos.');
    }
    const requiredCollection = collection === 'sales' ? 'orders' : collection;
    if (!Array.isArray(snapshot[requiredCollection])) {
      throw new Error('O servidor retornou uma lista sincronizada inválida.');
    }
    const data = collection === 'products' ? mapProducts(snapshot)
      : collection === 'customers' ? mapCustomers(snapshot.customers)
        : mapOrders(snapshot.orders, Array.isArray(snapshot.customers) ? snapshot.customers : []);
    cache.set(collection, { time: Date.now(), data });
    return data;
  }).catch((error) => {
    cache.delete(collection);
    throw error;
  });
  cache.set(collection, { time: Date.now(), pending });
  return pending;
}

export async function getImportedRecords(collection) {
  if (!RESOURCE_BY_COLLECTION[collection]) return [];
  return fetchSnapshot(collection);
}

export function invalidateImportedRecords() {
  cache.clear();
}
