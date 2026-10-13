const API_ORIGIN = 'https://api.tiendanube.com';
const API_VERSION = '/2025-03';
const PAGE_SIZE = 200;
const MAX_PAGES = 1000;
const MAX_RATE_LIMIT_WAIT_MS = 2000;

export class NuvemshopApiError extends Error {
  constructor(code, message, { httpStatus = null, retryAfter = null } = {}) {
    super(message);
    this.name = 'NuvemshopApiError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.retryAfter = retryAfter;
  }
}

function apiError(message, options = {}) {
  return new NuvemshopApiError('API_ERROR', message, options);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function retryDelay(response) {
  const value = response.headers.get('Retry-After');
  const rateLimitReset = response.headers.get('x-rate-limit-reset');
  if (!value && rateLimitReset) {
    const milliseconds = Number(rateLimitReset);
    if (Number.isFinite(milliseconds)) {
      return Math.min(Math.max(milliseconds, 0), MAX_RATE_LIMIT_WAIT_MS);
    }
  }
  if (!value) return 250;
  const seconds = Number(value);
  const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  return Math.min(Math.max(milliseconds, 0), MAX_RATE_LIMIT_WAIT_MS);
}

function nextLink(response) {
  const header = response.headers.get('Link');
  if (!header) return null;
  for (const link of header.split(',')) {
    const match = link.match(/<([^>]+)>\s*;\s*rel="?next"?/i);
    if (match) return match[1];
  }
  return null;
}

function parseResponse(response) {
  return response.json().catch(() => {
    throw apiError('A Nuvemshop retornou uma resposta inválida.', { httpStatus: response.status });
  });
}

export function createNuvemshopClient({
  accessToken,
  storeId,
  contactEmail,
  fetchImpl = (...args) => globalThis.fetch(...args),
}) {
  const token = typeof accessToken === 'string' ? accessToken.trim() : '';
  const id = typeof storeId === 'string' ? storeId.trim() : String(storeId ?? '').trim();
  const userAgent = `Memomi Hub (${contactEmail || 'contato não informado'})`;

  function assertConfigured() {
    if (!token) {
      throw new NuvemshopApiError(
        'MISSING_TOKEN',
        'NUVEMSHOP_ACCESS_TOKEN must be configured in backend/.env.',
      );
    }
    if (!/^[1-9]\d{0,19}$/.test(id)) {
      throw new NuvemshopApiError(
        'MISSING_STORE_ID',
        'Configure um NUVEMSHOP_STORE_ID válido em backend/.env.',
      );
    }
  }

  function resourceUrl(resource) {
    assertConfigured();
    const url = new URL(`${API_VERSION}/${id}/${resource}`, API_ORIGIN);
    url.searchParams.set('per_page', String(PAGE_SIZE));
    return url;
  }

  async function request(url) {
    let response;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        response = await fetchImpl(url, {
          headers: {
            Accept: 'application/json',
            Authorization: `bearer ${token}`,
            'User-Agent': userAgent,
          },
          signal: AbortSignal.timeout(15000),
          redirect: 'error',
          cache: 'no-store',
        });
      } catch {
        throw apiError('Não foi possível conectar à API da Nuvemshop.');
      }
      if (response.status === 429 && attempt < 2) {
        await delay(retryDelay(response));
        continue;
      }
      break;
    }

    if (response.status === 401) {
      throw new NuvemshopApiError(
        'INVALID_TOKEN',
        'A Nuvemshop recusou as credenciais configuradas.',
        { httpStatus: response.status },
      );
    }
    if (response.status === 429) {
      throw new NuvemshopApiError(
        'RATE_LIMITED',
        'A Nuvemshop limitou as solicitações. Tente novamente mais tarde.',
        { httpStatus: response.status, retryAfter: response.headers.get('Retry-After') },
      );
    }
    if (!response.ok) {
      throw apiError(
        response.status === 403
          ? 'A Nuvemshop negou o acesso a este recurso.'
          : 'A API da Nuvemshop não conseguiu concluir a solicitação.',
        { httpStatus: response.status },
      );
    }
    return { body: await parseResponse(response), response };
  }

  async function getStore() {
    const url = resourceUrl('store');
    url.searchParams.delete('per_page');
    const { body } = await request(url);
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.id == null) {
      throw apiError('A Nuvemshop retornou dados de loja inválidos.');
    }
    return body;
  }

  async function getAll(resource) {
    let url = resourceUrl(resource);
    const visited = new Set();
    const records = [];

    for (let page = 0; url && page < MAX_PAGES; page += 1) {
      const key = url.toString();
      if (visited.has(key)) throw apiError('A paginação da Nuvemshop contém um ciclo.');
      visited.add(key);

      const { body, response } = await request(url);
      if (!Array.isArray(body)) {
        throw apiError(`A Nuvemshop retornou uma lista inválida de ${resource}.`);
      }
      records.push(...body);

      const link = nextLink(response);
      if (!link) return records;
      const nextUrl = new URL(link, url);
      if (nextUrl.origin !== API_ORIGIN || !nextUrl.pathname.startsWith(`${API_VERSION}/${id}/`)) {
        throw apiError('A Nuvemshop retornou um link de paginação inválido.');
      }
      url = nextUrl;
    }

    if (url) throw apiError('A Nuvemshop excedeu o limite de páginas permitido.');
    return records;
  }

  return { getAll, getStore };
}
