import type { Customer, ErpDocument, Product } from '../shared/types';

const RAW_BASE = import.meta.env.VITE_API_URL || 'http://127.0.0.1:3000';
export const API_BASE = RAW_BASE.replace(/\/+$/, '');
export function getApiBase(): string {
  return API_BASE;
}

export class AppError extends Error {
  status: number;
  payload: unknown;
  constructor(message: string, status: number, payload?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.payload = payload;
  }
}

type ApiErrorPayload = {
  error?: string;
};

type DiagnosticsResponse = {
  url: string;
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('younes_api_token');
  return token ? { Authorization: `Bearer ${token.replace(/^"|"$/g, '').trim()}` } : {};
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { timeoutMs?: number; retries?: number } = {}
): Promise<T> {
  const { timeoutMs = 15000, retries = 1, headers, ...rest } = options;
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...rest,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
          ...(headers as Record<string, string> | undefined),
        },
      });
      const contentType = res.headers.get('content-type') ?? '';
      const isJson = contentType.includes('application/json');
      const text = await res.text();
      // Only parse JSON when the server actually returns JSON — prevents "Unexpected token '<'" on HTML error pages
      const data: unknown =
        isJson && text
          ? (() => {
              try {
                return JSON.parse(text);
              } catch {
                return null;
              }
            })()
          : null;
      const errorMessage =
        typeof data === 'object' && data !== null && 'error' in data
          ? ((data as ApiErrorPayload).error ?? `HTTP ${res.status}`)
          : `HTTP ${res.status}`;

      if (!res.ok) {
        if (res.status === 401) {
          clearApiToken();
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('force-logout'));
          }
        }
        throw new AppError(errorMessage, res.status, data ?? text);
      }
      return (isJson ? data : text) as T;
    } catch (err) {
      const isAbort = (err as Error).name === 'AbortError';
      const isNetwork = !(err instanceof AppError);
      if ((isAbort || isNetwork) && attempt < retries) {
        attempt++;
        continue;
      }
      if (err instanceof AppError) throw err;
      if (isAbort) throw new AppError('Request timed out', 0);
      throw new AppError((err as Error).message || 'Network error', 0);
    } finally {
      clearTimeout(timer);
    }
  }
}

// ─── الدوال القديمة للتوافقية (Wrappers) ─────────────────────

export const ProductsAPI = {
  getAll: (options?: RequestInit) => apiFetch<Product[]>('/api/products', options),

  create: (p: unknown) =>
    apiFetch<{ success: boolean; product: Product }>('/api/products', {
      method: 'POST',
      body: JSON.stringify(p),
    }),

  update: (id: string | number, p: unknown) =>
    apiFetch<{ success: boolean; product: Product }>(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify(p),
    }),
  remove: (id: string | number) =>
    apiFetch<{ success: boolean }>(`/api/products/${id}`, { method: 'DELETE' }),
  fetchTempImage: (query: string) =>
    apiFetch<{ url: string }>(`/api/fetch-temp-image?q=${encodeURIComponent(query)}`),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  bulkAutoCategorize: () => apiFetch<any>('/api/products/bulk-auto-categorize', { method: 'POST' }),
  getImage: (id: string | number) =>
    apiFetch<{ success: boolean; imageUrl: string }>(`/api/products/${id}/image`),
};

export const InventoryAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  adjust: (body: any) =>
    apiFetch<unknown>('/api/inventory/adjust', { method: 'POST', body: JSON.stringify(body) }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  packUnpack: (body: any) =>
    apiFetch<unknown>('/api/inventory/pack-unpack', { method: 'POST', body: JSON.stringify(body) }),

  diagnose: () => apiFetch<unknown>('/api/system/doctor/diagnose'),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  fix: (body: any) =>
    apiFetch<unknown>('/api/system/doctor/fix', { method: 'POST', body: JSON.stringify(body) }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  merge: (body: any) =>
    apiFetch<unknown>('/api/system/doctor/merge', { method: 'POST', body: JSON.stringify(body) }),

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  purchase: (body: any) =>
    apiFetch<unknown>('/api/purchase', { method: 'POST', body: JSON.stringify(body) }),
};

export const CustomersAPI = {
  getAll: (options?: RequestInit) => apiFetch<Customer[]>('/api/customers', options),

  create: (c: unknown) =>
    apiFetch<{ success: boolean; customer: Customer }>('/api/customers', {
      method: 'POST',
      body: JSON.stringify(c),
    }),

  update: (id: string | number, c: unknown) =>
    apiFetch<{ success: boolean; customer: Customer }>(`/api/customers/${id}`, {
      method: 'PUT',
      body: JSON.stringify(c),
    }),
  remove: (id: string | number) =>
    apiFetch<{ success: boolean }>(`/api/customers/${id}`, { method: 'DELETE' }),
  getLedger: (id: string | number) => apiFetch<unknown[]>(`/api/customers/${id}/ledger`),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pay: (id: string | number, body: any) =>
    apiFetch<{ success: boolean }>(`/api/customers/${id}/payment`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const PosAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  checkout: (body: any) =>
    apiFetch<unknown>('/api/checkout', { method: 'POST', body: JSON.stringify(body) }),

  heartbeat: () => apiFetch<unknown>('/api/heartbeat'),
  getIp: () => apiFetch<{ ip: string }>('/api/ip'),

  scanBarcode: (barcode: string) =>
    apiFetch<unknown>('/api/phone/barcode', { method: 'POST', body: JSON.stringify({ barcode }) }),
};

export const ReturnsAPI = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  submitReturn: (payload: any) =>
    apiFetch<unknown>('/api/returns', { method: 'POST', body: JSON.stringify(payload) }),
};

export const DocumentsAPI = {
  getAll: () => apiFetch<ErpDocument[]>('/api/documents'),
  getById: async (id: string): Promise<ErpDocument> => {
    const docs = await DocumentsAPI.getAll();
    const doc = docs.find(d => d.id === id);
    if (!doc) throw new Error('Original sale document not found or invalid');
    return doc;
  },
};

export const UsersAPI = {
  getAll: () => apiFetch<unknown[]>('/api/users'),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  create: (body: any) =>
    apiFetch<{ success: boolean; id: number }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  update: (id: string | number, body: any) =>
    apiFetch<{ success: boolean }>(`/api/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  delete: (id: string | number) =>
    apiFetch<{ success: boolean }>(`/api/users/${id}`, { method: 'DELETE' }),
  generateRecoveryKey: () =>
    apiFetch<{ success: boolean; recoveryKey: string }>('/api/auth/recovery-key', {
      method: 'POST',
    }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  recoverPassword: (body: any) =>
    apiFetch<{ success: boolean }>('/api/auth/recover', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
};

export const AiAPI = {
  scanInvoice: (image: string, mimeType: string) =>
    apiFetch<unknown>('/api/ocr/scan-invoice', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
    }),

  extractDate: (image: string, mimeType: string) =>
    apiFetch<unknown>('/api/ocr/extract-date', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
    }),
  voiceCommand: (text: string) =>
    apiFetch<unknown>('/api/voice-command', { method: 'POST', body: JSON.stringify({ text }) }),

  restockAdvice: () => apiFetch<unknown>('/api/predictive-restock'),

  analytics: (query: string, stats?: unknown) =>
    apiFetch<unknown>('/api/phone/analytics', {
      method: 'POST',
      body: JSON.stringify({ query, stats }),
    }),
};

export const ImagesAPI = {
  search: (q: string) =>
    apiFetch<DiagnosticsResponse>(`/api/search-image?q=${encodeURIComponent(q)}`),
};

export function getApiToken(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem('younes_api_token');
  return raw ? raw.replace(/^"|"$/g, '').trim() : null;
}

export function setApiToken(token: string): void {
  if (typeof window !== 'undefined') localStorage.setItem('younes_api_token', token);
}

export function clearApiToken(): void {
  if (typeof window !== 'undefined') localStorage.removeItem('younes_api_token');
}

export function getAssetUrl(p?: string | null): string {
  if (!p) return '';
  return `${API_BASE}${p.startsWith('/') ? p : '/' + p}`;
}
