import type { Customer, ErpDocument, Product, CartItem } from '../shared/types';

const RAW_BASE = import.meta.env.VITE_API_URL || '';
export const API_BASE = RAW_BASE.replace(/\/+$/, '');
export function getApiBase(): string {
  return API_BASE || window.location.origin;
}

export const REQUEST_TIMEOUT_CODE = 'REQUEST_TIMEOUT';
export const REQUEST_TIMEOUT_MESSAGE =
  'انتهت مهلة انتظار استجابة الخادم — يرجى المحاولة مجدداً أو التحقق من الشبكة';

export class AppError extends Error {
  status: number;
  payload: unknown;
  code?: string;
  constructor(message: string, status: number, payload?: unknown, code?: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.payload = payload;
    if (code) this.code = code;
  }
}

type ApiErrorPayload = {
  error?: string;
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem('younes_api_token');
  return token ? { Authorization: `Bearer ${token.replace(/^"|"$/g, '').trim()}` } : {};
}

export type ApiFetchOptions = RequestInit & {
  timeoutMs?: number;
  bodyReadTimeoutMs?: number;
  retries?: number;
  skipAuthLogout?: boolean;
};

export async function apiFetch<T = unknown>(
  path: string,
  options: ApiFetchOptions = {}
): Promise<T> {
  const {
    timeoutMs = 15000,
    bodyReadTimeoutMs,
    retries: rawRetries,
    skipAuthLogout = false,
    headers,
    ...rest
  } = options;
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  const method = rest.method?.toUpperCase() || 'GET';
  const retries = rawRetries ?? (method === 'GET' || method === 'HEAD' ? 1 : 0);
  const isFormData = typeof FormData !== 'undefined' && rest.body instanceof FormData;
  const customHeaders: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...authHeaders(),
    ...(headers as Record<string, string>),
  };

  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !customHeaders['Idempotency-Key']) {
    let bodyKey: string | undefined;
    if (typeof rest.body === 'string' && rest.body.includes('idempotencyKey')) {
      try {
        const parsed = JSON.parse(rest.body) as { idempotencyKey?: unknown };
        if (typeof parsed.idempotencyKey === 'string' && parsed.idempotencyKey.trim()) {
          bodyKey = parsed.idempotencyKey.trim();
        }
      } catch {
        // ignore non-JSON bodies
      }
    }
    customHeaders['Idempotency-Key'] = bodyKey || crypto.randomUUID();
  }

  let attempt = 0;
  while (true) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(
      () => controller.abort(),
      timeoutMs
    );
    try {
      const res = await fetch(url, {
        ...rest,
        method,
        signal: controller.signal,
        headers: customHeaders,
        credentials: 'include',
      });
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      const resolvedBodyTimeoutMs = bodyReadTimeoutMs ?? Math.max(timeoutMs, 30000);
      timer = setTimeout(() => controller.abort(), resolvedBodyTimeoutMs);
      const status = typeof res.status === 'number' ? res.status : res.ok ? 200 : 500;
      const hasHeadersGet = typeof res.headers?.get === 'function';
      const contentType = hasHeadersGet ? (res.headers.get('content-type') ?? '') : '';
      const hasTextFn = typeof res.text === 'function';
      const hasJsonFn = typeof res.json === 'function';
      const isJson =
        contentType.includes('application/json') ||
        ((!hasHeadersGet || (!contentType && !hasTextFn)) && hasJsonFn);
      let text = '';
      // Only parse JSON when the server actually returns JSON — prevents "Unexpected token '<'" on HTML error pages
      let data: unknown = null;
      if (hasTextFn) {
        text = await res.text();
        if (isJson && text) {
          try {
            data = JSON.parse(text);
          } catch {
            data = null;
          }
        }
      } else if (isJson && hasJsonFn) {
        data = await res.json().catch(() => null);
      }
      const errorMessage =
        typeof data === 'object' && data !== null && 'error' in data
          ? ((data as ApiErrorPayload).error ?? `HTTP ${status}`)
          : `HTTP ${status}`;

      if (!res.ok) {
        const errorCode =
          typeof data === 'object' && data !== null && 'code' in data
            ? String((data as { code?: unknown }).code || '')
            : '';
        const isSupervisorPinAuthError =
          errorCode === 'INVALID_SUPERVISOR_PIN' ||
          errorCode === 'VOID_PIN_REQUIRED' ||
          errorCode === 'SUPERVISOR_PIN_REQUIRED';
        const isExternalAiError = errorCode.startsWith('AI_');
        if (status === 401 && !skipAuthLogout && !isSupervisorPinAuthError && !isExternalAiError) {
          clearApiToken();
          if (typeof window !== 'undefined') {
            const isIdleTimeout = errorMessage === 'SESSION_IDLE_TIMEOUT';
            window.dispatchEvent(
              new CustomEvent('force-logout', {
                detail: { reason: isIdleTimeout ? 'idle' : 'auth' },
              })
            );
          }
        }
        throw new AppError(errorMessage, status, data ?? (text || null));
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
      if (isAbort) {
        throw new AppError(
          REQUEST_TIMEOUT_MESSAGE,
          0,
          { code: REQUEST_TIMEOUT_CODE },
          REQUEST_TIMEOUT_CODE
        );
      }
      throw new AppError((err as Error).message || 'Network error', 0);
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }
}

// ─── الدوال القديمة للتوافقية (Wrappers) ─────────────────────

export const ProductsAPI = {
  getAll: (options?: ApiFetchOptions) =>
    apiFetch<Product[]>('/api/products', { timeoutMs: 35000, retries: 0, ...options }),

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
  fetchTempImage: (query: string, barcode?: string) => {
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (barcode) params.set('barcode', barcode);
    return apiFetch<{ success?: boolean; imageUrl?: string; url: string; source?: string }>(
      `/api/fetch-temp-image?${params.toString()}`,
      { timeoutMs: 35000, retries: 0 }
    );
  },
  importRemoteImage: (imageUrl: string) =>
    apiFetch<{ success: boolean; imageUrl?: string; url?: string; error?: string }>(
      '/api/import-remote-image',
      {
        method: 'POST',
        body: JSON.stringify({ imageUrl }),
        timeoutMs: 20000,
        retries: 0,
      }
    ),
  smartLookupBarcode: (barcode: string, downloadImage = true) =>
    apiFetch<{
      success: boolean;
      found: boolean;
      source?: string;
      name?: string;
      brand?: string;
      quantityLabel?: string;
      categoryHint?: string;
      imageUrl?: string;
      url?: string;
    }>(
      `/api/products/smart-lookup-barcode?barcode=${encodeURIComponent(barcode)}&downloadImage=${downloadImage ? '1' : '0'}`,
      { timeoutMs: 22000, retries: 0 }
    ),
  startBulkAutoFetchImages: () =>
    apiFetch<{ success: boolean; total?: number; count?: number; message?: string }>(
      '/api/products/bulk-auto-fetch-images',
      { method: 'POST' }
    ),
  getBulkAutoFetchStatus: () =>
    apiFetch<{
      success: boolean;
      running: boolean;
      current: number;
      total: number;
      succeeded: number;
      failed: number;
      cancelled: boolean;
      lastProductName?: string;
    }>('/api/products/bulk-auto-fetch-images/status'),
  cancelBulkAutoFetchImages: () =>
    apiFetch<{ success: boolean; cancelling: boolean }>(
      '/api/products/bulk-auto-fetch-images/cancel',
      { method: 'POST' }
    ),
  bulkAutoCategorize: () =>
    apiFetch<unknown>('/api/products/bulk-auto-categorize', { method: 'POST' }),
  bulkAutoCategorizeLocal: (body: { dryRun?: boolean } = {}) =>
    apiFetch<{
      success: boolean;
      total: number;
      categorizedCount: number;
      unmatchedCount: number;
      breakdown: Record<string, number>;
      dryRun?: boolean;
    }>('/api/products/bulk-auto-categorize/local', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 35000,
      retries: 0,
    }),
  bulkUpdateFields: (body: {
    productIds: Array<string | number>;
    updates: { category?: string; minStock?: number };
  }) =>
    apiFetch<{ success: boolean; updatedCount: number }>('/api/products/bulk-update-fields', {
      method: 'POST',
      body: JSON.stringify(body),
      timeoutMs: 35000,
      retries: 0,
    }),
  getBulkCategorizeStatus: () =>
    apiFetch<{
      success: boolean;
      running: boolean;
      current: number;
      total: number;
      categorizedCount: number;
      failedCount: number;
      cancelled: boolean;
      lastProductName?: string;
    }>('/api/products/bulk-auto-categorize/status'),
  cancelBulkCategorize: () =>
    apiFetch<{ success: boolean; cancelling: boolean }>(
      '/api/products/bulk-auto-categorize/cancel',
      { method: 'POST' }
    ),
  getImage: (id: string | number) =>
    apiFetch<{ success: boolean; imageUrl: string }>(`/api/products/${id}/image`),
  addBatch: (
    id: string | number,
    batchData: {
      batchNo: string;
      expiryDate: string;
      qty: number;
      cost?: number;
      location?: 'shop' | 'warehouse';
    }
  ) =>
    apiFetch<{ success: boolean; batches: unknown[]; product: Product }>(
      `/api/products/${id}/batches`,
      {
        method: 'POST',
        body: JSON.stringify(batchData),
      }
    ),
  deleteBatch: (id: string | number, batchNo: string, location?: 'shop' | 'warehouse') =>
    apiFetch<{ success: boolean; batches: unknown[]; product: Product }>(
      `/api/products/${id}/batches/${encodeURIComponent(batchNo)}${location ? `?location=${encodeURIComponent(location)}` : ''}`,
      { method: 'DELETE' }
    ),
};

export const InventoryAPI = {
  adjust: (body: Record<string, unknown>) =>
    apiFetch<unknown>('/api/inventory/adjust', { method: 'POST', body: JSON.stringify(body) }),

  packUnpack: (body: Record<string, unknown>) =>
    apiFetch<unknown>('/api/inventory/pack-unpack', { method: 'POST', body: JSON.stringify(body) }),

  diagnose: () =>
    apiFetch<unknown>('/api/system/doctor/diagnose', { timeoutMs: 35000, retries: 0 }),

  fix: (body: Record<string, unknown>) =>
    apiFetch<unknown>('/api/system/doctor/fix', {
      method: 'POST',
      timeoutMs: 45000,
      retries: 0,
      body: JSON.stringify({
        ...body,
        idempotencyKey:
          body.idempotencyKey ||
          (typeof globalThis.crypto?.randomUUID === 'function'
            ? globalThis.crypto.randomUUID()
            : `fix-${String(body.type || 'op')}-${Date.now()}`),
      }),
    }),

  merge: (body: Record<string, unknown>) =>
    apiFetch<unknown>('/api/system/doctor/merge', {
      method: 'POST',
      timeoutMs: 45000,
      retries: 0,
      body: JSON.stringify(body),
    }),

  consolidateDuplicates: (body: { dryRun?: boolean; stockStrategy?: 'keep_max' | 'sum' } = {}) =>
    apiFetch<{
      success: boolean;
      dryRun?: boolean;
      safeGroupCount: number;
      conflictGroupCount: number;
      rowsToMerge?: number;
      mergedCount?: number;
      unitsRemoved: number;
      valueReversalCents: number;
      valueReversalDzd: number;
      docId?: string | null;
      conflictGroups?: Array<{
        key: string;
        sampleName: string;
        prices: number[];
        count: number;
      }>;
    }>('/api/system/doctor/consolidate-duplicates', {
      method: 'POST',
      timeoutMs: 120000,
      retries: 0,
      body: JSON.stringify(body),
    }),

  purchase: (body: Record<string, unknown>) =>
    apiFetch<unknown>('/api/purchase', {
      method: 'POST',
      timeoutMs: 45000,
      retries: 0,
      body: JSON.stringify(body),
    }),
};

export const CustomersAPI = {
  getAll: (options?: ApiFetchOptions) =>
    apiFetch<Customer[]>('/api/customers', { timeoutMs: 35000, retries: 0, ...options }),
  getById: (id: string | number, options?: RequestInit) =>
    apiFetch<{ success: boolean; customer: Customer }>(`/api/customers/${id}`, options),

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
  reconcile: (id: string | number) =>
    apiFetch<{
      success: boolean;
      reconciled: boolean;
      discrepancyCents: number;
      calculated: { debtCents: number; creditCents: number };
      actual: { debtCents: number; creditCents: number };
    }>(`/api/customers/${id}/reconcile`),
  pay: (id: string | number, body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; document?: Record<string, unknown> }>(
      `/api/customers/${id}/payment`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
};

export const PosAPI = {
  checkout: (body: Record<string, unknown>) =>
    apiFetch<unknown>('/api/checkout', { method: 'POST', body: JSON.stringify(body) }),

  quickReturn: (body: Record<string, unknown>) =>
    apiFetch<{
      success?: boolean;
      duplicate?: boolean;
      document?: Record<string, unknown>;
      products?: unknown[];
      forcedCreditOverride?: boolean;
      remainingRefundableCents?: number;
    }>('/api/returns/quick', {
      method: 'POST',
      body: JSON.stringify(body),
      retries: 0,
    }),

  exchange: (body: Record<string, unknown>) =>
    apiFetch<{
      success?: boolean;
      duplicate?: boolean;
      exchangeGroupId?: string;
      returnDocument?: Record<string, unknown>;
      saleDocument?: Record<string, unknown>;
      products?: unknown[];
      returnTotalCents?: number;
      saleTotalCents?: number;
      clearingCents?: number;
      netDiffCents?: number;
      changeDueCents?: number;
      forcedCreditOverride?: boolean;
      refundMethod?: 'cash' | 'credit' | 'bank' | null;
    }>('/api/pos/exchange', {
      method: 'POST',
      body: JSON.stringify(body),
      retries: 0,
    }),

  heartbeat: () => apiFetch<unknown>('/api/heartbeat'),
  getIp: () => apiFetch<{ ip: string }>('/api/ip'),

  scanBarcode: (barcode: string) =>
    apiFetch<unknown>('/api/phone/barcode', { method: 'POST', body: JSON.stringify({ barcode }) }),
};

export {
  LoyaltyAPI,
  PromotionsAPI,
  type LoyaltyPolicy,
  type TaxPolicy,
  type LoyaltyLedgerEntry,
  type Promotion,
  type AppliedPromotion,
} from './loyaltyPromoApi';

export const ReturnsAPI = {
  submitReturn: (payload: Record<string, unknown>) =>
    apiFetch<unknown>('/api/returns', { method: 'POST', body: JSON.stringify(payload) }),
};

export type CancelInvoiceBody = {
  idempotencyKey: string;
  reason?: string;
  supervisorPin?: string;
};

export type CancelInvoiceResponse = {
  success: boolean;
  duplicate?: boolean;
  invoice: ErpDocument;
  cancellation?: {
    id: string;
    invoiceId: string;
    idempotencyKey: string;
    reason?: string;
    cancelledBy: string;
    cancelledAt: string;
    previousStatus?: string | null;
    metadata?: string;
  };
};

export function cancelInvoiceApi(
  invoiceId: string,
  body: CancelInvoiceBody
): Promise<CancelInvoiceResponse> {
  if (!body.idempotencyKey || typeof body.idempotencyKey !== 'string') {
    throw new AppError('idempotencyKey required', 400, { error: 'idempotencyKey required' });
  }

  return apiFetch<CancelInvoiceResponse>(`/api/invoices/${encodeURIComponent(invoiceId)}/cancel`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export const DocumentsAPI = {
  getAll: (
    params?: {
      limit?: number;
      type?: string;
      status?: string;
      from?: string;
      to?: string;
      search?: string;
    },
    options?: ApiFetchOptions
  ) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.type) qs.set('type', params.type);
    if (params?.status) qs.set('status', params.status);
    if (params?.from) qs.set('from', params.from);
    if (params?.to) qs.set('to', params.to);
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<ErpDocument[]>(`/api/documents${suffix}`, {
      timeoutMs: 35000,
      retries: 0,
      ...options,
    });
  },
  getById: async (id: string): Promise<ErpDocument> => {
    try {
      const res = await apiFetch<ErpDocument | ErpDocument[]>(
        `/api/documents/${encodeURIComponent(id)}`
      );
      const doc = Array.isArray(res) ? res.find(d => d.id === id) : res;
      if (!doc || !doc.id) throw new Error('Original sale document not found or invalid');
      return doc;
    } catch (err) {
      if (err instanceof AppError && err.status === 404) {
        throw new Error('Original sale document not found or invalid');
      }
      throw err;
    }
  },
  cancel: cancelInvoiceApi,
};

export interface AdminUserRecord {
  id: number;
  username: string;
  display_name: string;
  fullName: string;
  role: 'admin' | 'manager' | 'cashier';
  roleId: number;
  status: 'active' | 'inactive';
  isActive: number | boolean;
  must_change_password?: number | boolean;
  mustChangeCredentials?: number | boolean;
  hasPin?: number | boolean;
  createdAt?: string;
}

export const UsersAPI = {
  getAll: () => apiFetch<AdminUserRecord[]>('/api/users'),
  create: (body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; id: number }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  update: (id: string | number, body: Record<string, unknown>) =>
    apiFetch<{ success: boolean }>(`/api/users/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  delete: (id: string | number) =>
    apiFetch<{ success: boolean }>(`/api/users/${id}`, { method: 'DELETE' }),
};

export const AiAPI = {
  scanInvoice: (
    image: string,
    mimeType: string,
    images?: Array<{ image: string; mimeType: string }>
  ) =>
    apiFetch<unknown>('/api/ocr/scan-invoice', {
      method: 'POST',
      body: JSON.stringify(
        images && images.length > 0 ? { images, mimeType } : { image, mimeType }
      ),
      timeoutMs: 110000,
      retries: 0,
    }),

  saveAlias: (
    supplierItemName: string,
    internalProductId: string | number,
    supplierId?: string | number
  ) =>
    apiFetch<{ success: boolean; supplierId?: string }>('/api/ocr/save-alias', {
      method: 'POST',
      body: JSON.stringify({ supplierItemName, internalProductId, supplierId }),
    }),

  checkDuplicateInvoice: (supplierId: string | number, invoiceNumber: string) =>
    apiFetch<{
      success: boolean;
      duplicate?: {
        duplicateInvoiceId: string;
        invoiceNumber: string;
        date: string;
        totalAmountCents: number;
      } | null;
      warning?: string | null;
    }>(
      `/api/ocr/check-duplicate-invoice?supplierId=${encodeURIComponent(String(supplierId))}&invoiceNumber=${encodeURIComponent(invoiceNumber)}`
    ),

  saveSupplierAlias: (rawSupplierName: string, internalSupplierId: string | number) =>
    apiFetch<{ success: boolean }>('/api/ocr/save-supplier-alias', {
      method: 'POST',
      body: JSON.stringify({ rawSupplierName, internalSupplierId }),
    }),

  listAliases: (search = '', limit = 100) =>
    apiFetch<{
      success: boolean;
      aliases: Array<{
        id: number;
        supplier_item_name: string;
        supplier_id?: string | null;
        internal_product_id: string | number;
        confidence_score?: number;
        created_at?: string;
        product_name?: string | null;
        supplier_name?: string | null;
      }>;
    }>(
      `/api/ocr/aliases?search=${encodeURIComponent(search)}&limit=${encodeURIComponent(String(limit))}`
    ),

  deleteAlias: (id: number) =>
    apiFetch<{ success: boolean; deletedId: number }>(
      `/api/ocr/aliases/${encodeURIComponent(String(id))}`,
      {
        method: 'DELETE',
      }
    ),

  scanExpense: (image: string, mimeType: string) =>
    apiFetch<{
      success: boolean;
      data?: {
        recipient: string;
        date: string;
        amount: number;
        category: string;
        invoiceNumber: string;
        notes: string;
      };
      error?: string;
    }>('/api/ocr/scan-expense', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
      timeoutMs: 85000,
      retries: 0,
    }),

  scanProductLabel: (image: string, mimeType: string) =>
    apiFetch<{
      success: boolean;
      data?: {
        productName: string;
        barcode?: string | null;
        expiryDate?: string | null;
        batchNumber?: string | null;
        netWeightOrVolume?: string | null;
        suggestedCategory?: string;
      };
      error?: string;
    }>('/api/ocr/scan-product-label', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
      timeoutMs: 85000,
      retries: 0,
    }),

  scanPaymentSlip: (image: string, mimeType: string) =>
    apiFetch<{
      success: boolean;
      data?: {
        transactionId: string;
        date: string;
        amount: number;
        senderName: string;
        recipientAccount: string;
        paymentMethod: string;
      };
      error?: string;
    }>('/api/ocr/scan-payment-slip', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
      timeoutMs: 85000,
      retries: 0,
    }),

  attachDocument: (payload: {
    entityType: string;
    entityId: string | number;
    imageBase64: string;
    mimeType?: string;
  }) =>
    apiFetch<{
      success: boolean;
      attachment?: {
        id: string;
        entityType: string;
        entityId: string;
        filePath: string;
        fileHash: string;
        fileSize: number;
        mimeType: string;
      };
      error?: string;
    }>('/api/ocr/attach-document', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getAttachments: (entityType: string, entityId: string | number) =>
    apiFetch<{
      success: boolean;
      attachments: Array<{
        id: string;
        entity_type: string;
        entity_id: string;
        file_path: string;
        file_hash: string;
        mime_type: string;
        file_size: number;
        created_at: string;
      }>;
    }>(`/api/ocr/attachments/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`),

  deleteAttachment: (id: string) =>
    apiFetch<{ success: boolean; error?: string }>(
      `/api/ocr/attachments/${encodeURIComponent(id)}`,
      {
        method: 'DELETE',
      }
    ),

  extractDate: (image: string, mimeType: string) =>
    apiFetch<{
      success: boolean;
      data?: { expiryDate?: string | null; batchNumber?: string | null };
      error?: string;
    }>('/api/ocr/extract-date', {
      method: 'POST',
      body: JSON.stringify({ image, mimeType }),
      timeoutMs: 85000,
      retries: 0,
    }),
  voiceCommand: (text: string) =>
    apiFetch<unknown>('/api/voice-command', {
      method: 'POST',
      body: JSON.stringify({ text }),
      timeoutMs: 55000,
      retries: 0,
    }),

  restockAdvice: () =>
    apiFetch<unknown>('/api/predictive-restock', { timeoutMs: 70000, retries: 0 }),

  analytics: (query: string) =>
    apiFetch<unknown>('/api/phone/analytics', {
      method: 'POST',
      body: JSON.stringify({ query }),
      timeoutMs: 70000,
      retries: 0,
    }),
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

export const ShiftsAPI = {
  getCurrent: () => apiFetch<Record<string, unknown>>('/api/shifts/current'),
  openShift: (cashier: string, openingCash: number) =>
    apiFetch<Record<string, unknown>>('/api/shifts/open', {
      method: 'POST',
      body: JSON.stringify({ openingFloatCents: Math.round(openingCash * 100) }),
    }),
  closeShift: (shiftId: string, closingCashOrOpeningFloat: number, maybeClosingCash?: number) => {
    const closingCash =
      typeof maybeClosingCash === 'number' ? maybeClosingCash : closingCashOrOpeningFloat;
    return apiFetch<Record<string, unknown>>(`/api/shifts/${shiftId}/close`, {
      method: 'POST',
      body: JSON.stringify({
        actualCashCents: Math.round(closingCash * 100),
      }),
    });
  },
};

export type SuspendedCartSummary = {
  id: string;
  createdAt: string;
  cart: CartItem[];
  note?: string;
  customerId?: number | null;
  cashierUserId?: number;
  globalDiscount?: number;
  paymentMethod?: 'cash' | 'credit' | 'split';
  isReturnMode?: boolean;
  linkedOriginalDocId?: string | null;
};

export const CartsAPI = {
  suspend: (
    items: CartItem[],
    customerId?: number,
    note?: string,
    extras?: {
      globalDiscount?: number;
      paymentMethod?: 'cash' | 'credit' | 'split';
      isReturnMode?: boolean;
      linkedOriginalDocId?: string | null;
    }
  ) =>
    apiFetch<{ ok: boolean; suspendedCartId?: string; code?: string }>('/api/carts/suspend', {
      method: 'POST',
      body: JSON.stringify({ items, customerId, note, ...extras }),
    }),

  listSuspended: () =>
    apiFetch<{ ok: boolean; carts?: SuspendedCartSummary[]; code?: string }>(
      '/api/carts/suspended'
    ),

  resume: (id: string) =>
    apiFetch<{ ok: boolean; cart?: SuspendedCartSummary; code?: string }>(
      `/api/carts/${id}/resume`,
      { method: 'POST' }
    ),

  cancel: (id: string) =>
    apiFetch<{ ok: boolean; code?: string }>(`/api/carts/${id}/cancel`, { method: 'POST' }),
};

export type BackupStatus = {
  lastBackupAt: string | null;
  lastOffsiteCopyAt: string | null;
  lastOffsiteError: string | null;
  lastOffsiteErrorAt: string | null;
  offsiteConfigured: boolean;
  offsiteDirConfigured?: boolean;
  offsiteEncryptionActive?: boolean;
  cloudConfigured?: boolean;
  lastCloudSyncAt?: string | null;
  lastCloudError?: string | null;
  lastCloudErrorAt?: string | null;
  localAgeHours: number | null;
  offsiteAgeHours: number | null;
  localStale: boolean;
  offsiteStale: boolean;
  offsiteMissing: boolean;
};

export type ManualBackupResponse = {
  success: boolean;
  message: string;
  file: string;
};

export type PreUpdateCheckResponse = {
  success: boolean;
  appVersion: string;
  schemaVersion: number;
  appliedMigrationsCount: number;
  checks: {
    openShiftsCount: number;
    openShifts: Array<{ id: string | number; user_id?: number; opened_at?: string }>;
    integrityOk: boolean;
    journalMode: string;
    hasRecentBackup: boolean;
    lastBackupFile: string | null;
    lastBackupAt: string | null;
    localAgeHours: number | null;
  };
  serverReadyForUpdate: boolean;
};

export type GoLiveResetMode = 'operational_reset' | 'clean_slate_keep_setup' | 'factory_wipe';

export interface GoLiveResetStatusResponse {
  success: boolean;
  counts: {
    salesCount: number;
    documentsCount: number;
    ledgerCount: number;
    shiftsCount: number;
    openShiftsCount: number;
    productsCount: number;
    customersCount: number;
    suppliersCount: number;
    mobileDevicesCount: number;
    expensesCount: number;
    supplierInvoicesCount: number;
    purchaseOrdersCount: number;
  };
  distinctSaleDays: number;
  autoLockThresholdDays: number;
  manualLocked: boolean;
  autoLocked: boolean;
  autoLockOverridden?: boolean;
  autoLockOverrideUntil?: string | null;
  autoLockOverrideRemainingSec?: number;
  autoLockOverridePhrase?: string;
  isLocked: boolean;
  lockReason: 'manual' | 'auto_production_days' | null;
  lockedAt: string | null;
  lockedBy: string | null;
  dbEpoch: string | null;
  confirmationPhrase: string;
}

export const SystemAPI = {
  health: (options?: ApiFetchOptions) =>
    apiFetch<{ ok?: boolean; status?: string; serverTime?: string; dbEpoch?: string }>(
      '/api/health',
      {
        retries: 0,
        timeoutMs: 2000,
        skipAuthLogout: true,
        ...options,
      }
    ),
  getGoLiveResetStatus: () =>
    apiFetch<GoLiveResetStatusResponse>('/api/system/golive-reset/status', {
      retries: 0,
      timeoutMs: 10000,
    }),
  verifyGoLiveResetPin: (pin: string) =>
    apiFetch<{
      success: boolean;
      verified: boolean;
      actor?: { id: number; fullName: string; role: string };
      dbEpoch?: string | null;
      allowOverrideLock?: boolean;
      error?: string;
      code?: string;
    }>('/api/system/golive-reset/verify-pin', {
      method: 'POST',
      body: JSON.stringify({ pin }),
      retries: 0,
      timeoutMs: 10000,
    }),
  unlockAutoGoLiveReset: (pin: string, confirmationPhrase: string) =>
    apiFetch<GoLiveResetStatusResponse>('/api/system/golive-reset/unlock-auto', {
      method: 'POST',
      body: JSON.stringify({ pin, confirmationPhrase }),
      retries: 0,
      timeoutMs: 10000,
    }),
  lockGoLiveReset: (pin: string) =>
    apiFetch<GoLiveResetStatusResponse>('/api/system/golive-reset/lock', {
      method: 'POST',
      body: JSON.stringify({ pin }),
      retries: 0,
      timeoutMs: 10000,
    }),
  getBackupStatus: () =>
    apiFetch<BackupStatus>('/api/system/backup-status', { retries: 0, timeoutMs: 5000 }),
  getPreUpdateCheck: () =>
    apiFetch<PreUpdateCheckResponse>('/api/system/pre-update-check', {
      retries: 0,
      timeoutMs: 10000,
    }),
  createBackup: () =>
    apiFetch<ManualBackupResponse>('/api/backup', {
      method: 'POST',
      retries: 0,
      timeoutMs: 90000,
    }),
  syncOffsiteBackup: () =>
    apiFetch<{ success: boolean; file?: string; status?: BackupStatus; message?: string }>(
      '/api/system/sync-offsite-backup',
      {
        method: 'POST',
        retries: 0,
        timeoutMs: 120000,
      }
    ),
  exportLogs: (limit = 200) =>
    apiFetch<{
      success: boolean;
      exportedAt: string;
      system: {
        appVersion: string;
        nodeVersion: string;
        platform: string;
        arch: string;
        uptimeSeconds: number;
        memoryRssMb: number;
        dbSizeBytes: number | null;
        journalMode: string;
        schemaVersion: number;
        appliedMigrationsCount: number;
      };
      auditSummary: { totalEntries: number; lastAuditAt: string | null };
      recentServerErrorsCount: number;
      recentServerErrors: Array<Record<string, unknown>>;
    }>(`/api/system/logs/export?limit=${encodeURIComponent(String(limit))}`, {
      retries: 0,
      timeoutMs: 15000,
    }),
};

export type SaveSettingsResponse = {
  success: boolean;
  message: string;
  ignored?: string[];
};

export const SettingsAPI = {
  getAll: (options?: ApiFetchOptions) =>
    apiFetch<{ success: boolean; settings: Record<string, unknown> }>('/api/settings', options),
  saveSettings: (settings: Record<string, unknown>) =>
    apiFetch<SaveSettingsResponse>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(settings),
    }),
};

export type PendingMobileCount = {
  id: number;
  event_id: string;
  device_id: string;
  device_name?: string;
  barcode: string;
  product_id?: number | string;
  product_name?: string;
  current_stock?: number;
  shopStock?: number;
  warehouseStock?: number;
  buyPriceCents?: number;
  counted_quantity: number;
  baseline_stock?: number | null;
  historical_baseline?: number | null;
  net_after_scan?: number;
  session_id?: string | null;
  session_name?: string | null;
  location?: 'shop' | 'warehouse';
  scan_mode?: string;
  raw_barcode?: string | null;
  note?: string | null;
  is_stale_hint?: boolean;
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
};

export type MobileFailedSyncEvent = {
  event_id: string;
  device_id: string;
  device_name?: string | null;
  entity_type?: string;
  entity_id?: string | null;
  action?: string;
  payload?: string | null;
  error_message?: string | null;
  created_at: number;
};

export type MobileAuditSession = {
  id: string;
  device_id: string;
  device_name?: string | null;
  name: string;
  zone?: string | null;
  location: 'shop' | 'warehouse';
  count_mode: 'blind' | 'assisted';
  status: 'open' | 'submitted' | 'closed' | 'cancelled';
  started_at: number;
  submitted_at?: number | null;
  closed_at?: number | null;
};

export type MobileGhostItem = {
  id: number;
  barcode: string;
  imageBase64?: string | null;
  device_id?: string | null;
  device_name?: string | null;
  session_id?: string | null;
  notes?: string | null;
  suggested_name?: string | null;
  suggested_price_cents?: number | null;
  counted_quantity?: number | null;
  resolved_product_id?: number | null;
  status: 'pending' | 'resolved' | 'dismissed';
  createdAt: string;
};

export type MobileDevice = {
  device_id: string;
  device_name: string;
  is_active: boolean;
  is_revoked?: boolean;
  revoked_at?: number | null;
  token_rotated_at?: number | null;
  last_sync_at: number | null;
  last_ip?: string | null;
  created_at: number | null;
};

export type OcrDraftAttachment = {
  id: string;
  entity_type?: string;
  entity_id?: string;
  file_path: string;
  file_hash?: string;
  mime_type: string;
  file_size?: number;
  created_at?: string;
};

export type PendingOcrDraft = {
  id: number;
  device_id: string | null;
  device_name: string | null;
  supplier_name: string;
  used_model: string;
  product_count: number;
  status: 'pending' | 'imported' | 'dismissed';
  created_at: number;
  processed_at: number | null;
  payload: Record<string, unknown> | null;
  attachments?: OcrDraftAttachment[];
};

export type PendingMobileReceiptItem = {
  productId: number | string | null;
  productName: string | null;
  barcode: string | null;
  qty: number;
  baseUnitsQty?: number;
  batchNumber?: string;
  expiryDate?: string;
  location?: 'shop' | 'warehouse';
  derivedUnitCostCents: number;
  derivedUnitCost: number;
  missingCostWarning: boolean;
  orderedQty: number | null;
  alreadyReceivedQty: number | null;
  isUnlisted: boolean;
};

export type PendingMobileReceipt = {
  id: number;
  event_id: string;
  device_id: string;
  device_name?: string | null;
  po_id?: string | null;
  po_status?: string | null;
  po_order_number?: string | null;
  supplier_id?: string | number | null;
  supplier_name?: string | null;
  location: 'shop' | 'warehouse';
  items: PendingMobileReceiptItem[];
  notes?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
};

export type PendingMobileTransferBatch = {
  batchNumber: string;
  expiryDate: string;
  quantityCents: number;
  location: 'shop' | 'warehouse';
};

export type PendingMobileTransfer = {
  id: number;
  event_id: string;
  device_id: string;
  device_name?: string | null;
  product_id: number | string | null;
  product_name?: string | null;
  barcode?: string | null;
  unitType?: string;
  from_location: 'shop' | 'warehouse';
  to_location: 'shop' | 'warehouse';
  requested_quantity: number;
  batch_number?: string | null;
  baseline_source_stock?: number | null;
  current_source_stock?: number | null;
  current_target_stock?: number | null;
  is_stale_hint?: boolean;
  available_batches?: PendingMobileTransferBatch[];
  notes?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
};

export type PendingMobileProductEdit = {
  id: number;
  event_id: string;
  device_id: string;
  device_name?: string | null;
  product_id: number | string | null;
  product_name?: string | null;
  barcode?: string | null;
  current_buy_price_cents?: number | null;
  current_sell_price_cents?: number | null;
  current_wholesale_price_cents?: number | null;
  proposed_sell_price_cents?: number | null;
  proposed_wholesale_price_cents?: number | null;
  proposed_additional_barcode?: string | null;
  notes?: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
};

export type PendingMobileWriteoff = {
  event_id: string;
  device_id: string;
  device_name?: string | null;
  product_id: number | string | null;
  product_name?: string | null;
  barcode?: string | null;
  location: 'shop' | 'warehouse';
  requested_quantity: number;
  current_stock?: number | null;
  unit_cost_cents: number;
  estimated_loss_cents: number;
  batch_number?: string | null;
  expiry_date?: string | null;
  reason?: string | null;
  status: 'pending_approval' | 'approved' | 'rejected';
  created_at: number;
};

export const MobileAPI = {
  getPendingCounts: () =>
    apiFetch<{
      success: boolean;
      counts: PendingMobileCount[];
      failedEvents?: MobileFailedSyncEvent[];
      sessions?: MobileAuditSession[];
    }>('/api/mobile/counts/pending'),
  approveCount: (
    id: number | string,
    opts?: {
      force?: boolean;
      countedQuantity?: number;
      resolutionMode?: 'variance' | 'overwrite';
    }
  ) => {
    const bodyObj: Record<string, unknown> = {};
    if (opts?.force) bodyObj.force = true;
    if (opts?.countedQuantity !== undefined) bodyObj.countedQuantity = opts.countedQuantity;
    if (opts?.resolutionMode) bodyObj.resolutionMode = opts.resolutionMode;
    const hasBody = Object.keys(bodyObj).length > 0;
    return apiFetch<{ success: boolean; approved: boolean; newStock: number; product?: Product }>(
      `/api/mobile/counts/${id}/approve`,
      hasBody ? { method: 'POST', body: JSON.stringify(bodyObj) } : { method: 'POST' }
    );
  },
  rejectCount: (id: number | string) =>
    apiFetch<{ success: boolean; rejected: boolean }>(`/api/mobile/counts/${id}/reject`, {
      method: 'POST',
    }),
  bulkRejectCounts: (ids: (number | string)[]) =>
    apiFetch<{ success: boolean; rejectedCount: number; rejectedIds: number[] }>(
      '/api/mobile/counts/bulk-reject',
      {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }
    ),
  retrySyncEvent: (eventId: string) =>
    apiFetch<{ success: boolean; event_id: string; status: string }>(
      `/api/mobile/sync-events/${encodeURIComponent(eventId)}/retry`,
      { method: 'POST' }
    ),
  dismissSyncEvent: (eventId: string) =>
    apiFetch<{ success: boolean; event_id: string; status: string }>(
      `/api/mobile/sync-events/${encodeURIComponent(eventId)}/dismiss`,
      { method: 'POST' }
    ),
  getGhostItems: (status: 'pending' | 'resolved' | 'dismissed' = 'pending') =>
    apiFetch<MobileGhostItem[]>(`/api/ghost-items?status=${encodeURIComponent(status)}`),
  resolveGhostItem: (
    id: number,
    body: {
      action: 'link' | 'create' | 'dismiss';
      targetProductId?: number;
      name?: string;
      sellPriceCents?: number;
      buyPriceCents?: number;
      category?: string;
    }
  ) =>
    apiFetch<{
      success: boolean;
      resolved: boolean;
      action: string;
      productId?: number;
      product?: Product;
    }>(`/api/ghost-items/${id}/resolve`, { method: 'POST', body: JSON.stringify(body) }),
  bulkApproveCounts: (body: {
    ids?: (number | string)[];
    force?: boolean;
    resolutionMode?: 'variance' | 'overwrite';
  }) =>
    apiFetch<{
      success: boolean;
      approvedCount: number;
      approvedProducts: Product[];
      staleCount?: number;
      staleIds?: (number | string)[];
      missingCount?: number;
      missingIds?: (number | string)[];
      missingBarcodes?: string[];
    }>('/api/mobile/counts/bulk-approve', {
      method: 'POST',
      timeoutMs: 45000,
      retries: 0,
      body: JSON.stringify(body),
    }),
  registerDevice: (device_id: string, device_name: string) =>
    apiFetch<{
      success: boolean;
      message: string;
      device_id: string;
      token: string;
    }>('/api/mobile/register', {
      method: 'POST',
      body: JSON.stringify({ device_id, device_name }),
    }),
  createPairingCode: (device_id: string, device_name: string) =>
    apiFetch<{
      success: boolean;
      pairingCode: string;
      device_id: string;
      device_name: string;
      expiresAt: number;
      ttlSeconds: number;
    }>('/api/mobile/pair/code', {
      method: 'POST',
      body: JSON.stringify({ device_id, device_name }),
    }),
  getDevices: () => apiFetch<{ success: boolean; devices: MobileDevice[] }>('/api/mobile/devices'),
  updateDevice: (deviceId: string, patch: { device_name?: string; is_active?: boolean }) =>
    apiFetch<{ success: boolean; device: MobileDevice }>(
      `/api/mobile/devices/${encodeURIComponent(deviceId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),
  revokeDevice: (deviceId: string) =>
    apiFetch<{ success: boolean; revoked: boolean; device_id: string }>(
      `/api/mobile/devices/${encodeURIComponent(deviceId)}`,
      {
        method: 'DELETE',
      }
    ),
  getPendingOcrDrafts: (status: 'pending' | 'imported' | 'dismissed' = 'pending') =>
    apiFetch<{ success: boolean; drafts: PendingOcrDraft[] }>(
      `/api/phone/ocr-drafts?status=${encodeURIComponent(status)}`
    ),
  updateOcrDraftStatus: (
    id: number,
    status: 'imported' | 'dismissed',
    promotion?: { entityType?: 'supplier_invoice' | 'purchase_order'; entityId?: string | number }
  ) =>
    apiFetch<{ success: boolean; id: number; status: string; attachmentsPromoted?: number }>(
      `/api/phone/ocr-drafts/${id}/status`,
      {
        method: 'POST',
        body: JSON.stringify({
          status,
          ...(promotion?.entityType ? { entityType: promotion.entityType } : {}),
          ...(promotion?.entityId !== undefined ? { entityId: String(promotion.entityId) } : {}),
        }),
      }
    ),
  getPendingReceipts: () =>
    apiFetch<{ success: boolean; receipts: PendingMobileReceipt[] }>(
      '/api/mobile/receipts/pending'
    ),
  approveReceipt: (
    id: number | string,
    body: {
      idempotencyKey?: string;
      supplierId?: string | number;
      location?: 'shop' | 'warehouse';
      allowZeroCost?: boolean;
      allowOverReceipt?: boolean;
      allowUnlistedItems?: boolean;
      items?: Array<Record<string, unknown>>;
    } = {}
  ) => {
    const idemKey =
      body.idempotencyKey ||
      (typeof globalThis.crypto?.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `mob-rcv-${id}-${Date.now()}`);
    return apiFetch<{
      success: boolean;
      receipt?: { id: number; status: string };
      purchaseOrder?: unknown;
      supplierInvoice?: unknown;
      changedProductIds?: number[];
      duplicate?: boolean;
    }>(`/api/mobile/receipts/${id}/approve`, {
      method: 'POST',
      timeoutMs: 45000,
      retries: 0,
      headers: { 'Idempotency-Key': idemKey },
      body: JSON.stringify({ ...body, idempotencyKey: idemKey }),
    });
  },
  rejectReceipt: (id: number | string, reason?: string) =>
    apiFetch<{ success: boolean; rejected: boolean }>(`/api/mobile/receipts/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  getPendingTransfers: () =>
    apiFetch<{ success: boolean; transfers: PendingMobileTransfer[] }>(
      '/api/mobile/transfers/pending'
    ),
  approveTransfer: (
    id: number | string,
    body: { quantity?: number; batchNumber?: string; force?: boolean; allowExpired?: boolean } = {}
  ) =>
    apiFetch<{ success: boolean; approved: boolean; product?: Product }>(
      `/api/mobile/transfers/${id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  rejectTransfer: (id: number | string, reason?: string) =>
    apiFetch<{ success: boolean; rejected: boolean }>(`/api/mobile/transfers/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  getPendingProductEdits: () =>
    apiFetch<{ success: boolean; edits: PendingMobileProductEdit[] }>(
      '/api/mobile/product-edits/pending'
    ),
  approveProductEdit: (
    id: number | string,
    body: {
      sellPrice?: number;
      wholesalePrice?: number;
      additionalBarcode?: string | null;
      forcePrice?: boolean;
    } = {}
  ) =>
    apiFetch<{ success: boolean; approved: boolean; product?: Product }>(
      `/api/mobile/product-edits/${id}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      }
    ),
  rejectProductEdit: (id: number | string, reason?: string) =>
    apiFetch<{ success: boolean; rejected: boolean }>(`/api/mobile/product-edits/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify(reason ? { reason } : {}),
    }),
  getPendingWriteoffs: () =>
    apiFetch<{ success: boolean; writeoffs: PendingMobileWriteoff[] }>(
      '/api/mobile/writeoffs/pending'
    ),
  approveWriteoff: (
    eventId: string,
    body: {
      quantity?: number;
      batchNumber?: string;
      location?: 'shop' | 'warehouse';
      reason?: string;
    } = {}
  ) =>
    apiFetch<{
      success: boolean;
      approved: boolean;
      eventId: string;
      documentId?: string | null;
      amountCents?: number;
      product?: Product;
    }>(`/api/mobile/writeoffs/${encodeURIComponent(eventId)}/approve`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  rejectWriteoff: (eventId: string, reason?: string) =>
    apiFetch<{ success: boolean; rejected: boolean; eventId: string }>(
      `/api/mobile/writeoffs/${encodeURIComponent(eventId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify(reason ? { reason } : {}),
      }
    ),
};

export const PurchaseOrdersAPI = {
  getAll: (
    params?: { status?: string; supplierId?: string; limit?: number },
    options?: ApiFetchOptions
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.supplierId) qs.set('supplierId', params.supplierId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ success: boolean; purchaseOrders: unknown[] }>(
      `/api/purchase-orders${suffix}`,
      options
    );
  },
  create: (body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; purchaseOrder: unknown; idMap?: Record<string, string | number> }>(
      '/api/purchase-orders',
      { method: 'POST', body: JSON.stringify(body) }
    ),
  update: (id: string, body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; purchaseOrder: unknown }>(
      `/api/purchase-orders/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    ),
};

export const SupplierInvoicesAPI = {
  getAll: (params?: { supplierId?: string; limit?: number }, options?: ApiFetchOptions) => {
    const qs = new URLSearchParams();
    if (params?.supplierId) qs.set('supplierId', params.supplierId);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiFetch<{ success: boolean; supplierInvoices: unknown[] }>(
      `/api/supplier-invoices${suffix}`,
      options
    );
  },
  create: (body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; invoice: unknown }>('/api/supplier-invoices', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  pay: (id: string, body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; invoice: unknown }>(
      `/api/supplier-invoices/${encodeURIComponent(id)}/payment`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
};

export const AuthAPI = {
  getUsers: () =>
    apiFetch<Array<{ id: number; fullName: string }>>('/api/auth/users/for-login', {
      retries: 0,
      skipAuthLogout: true,
    }),
  getOwner: () =>
    apiFetch<{ ok: boolean; owner?: { id: number; fullName: string } }>('/api/auth/owner', {
      retries: 0,
      skipAuthLogout: true,
    }),
  loginPin: <T = unknown>(userId: number, pin: string) =>
    apiFetch<T>('/api/auth/login-pin', {
      method: 'POST',
      retries: 0,
      skipAuthLogout: true,
      body: JSON.stringify({ userId, pin }),
    }),
  loginOwner: <T = unknown>(pin: string) =>
    apiFetch<T>('/api/auth/login-owner', {
      method: 'POST',
      retries: 0,
      skipAuthLogout: true,
      body: JSON.stringify({ pin }),
    }),
  recoverOwner: <T = unknown>(recoveryCode: string, newPin: string) =>
    apiFetch<T>('/api/auth/recovery/recover', {
      method: 'POST',
      retries: 0,
      skipAuthLogout: true,
      body: JSON.stringify({ recoveryCode, newPin }),
    }),
  changePin: (currentPin: string, newPin: string) =>
    apiFetch<{ ok?: boolean; code?: string; retryAfterMs?: number }>('/api/auth/change-pin', {
      method: 'POST',
      retries: 0,
      skipAuthLogout: true,
      body: JSON.stringify({ currentPin, newPin }),
    }),
  logout: () =>
    apiFetch<unknown>('/api/auth/logout', {
      method: 'POST',
      retries: 0,
      skipAuthLogout: true,
    }),
  getSession: <T = unknown>() =>
    apiFetch<T>('/api/auth/session', {
      retries: 0,
      skipAuthLogout: true,
    }),
};

export const SyncAPI = {
  fetchPage: (path: string, params: URLSearchParams, options?: ApiFetchOptions) =>
    apiFetch<Record<string, unknown>>(`${path}?${params.toString()}`, {
      retries: 0,
      skipAuthLogout: true,
      ...options,
    }),
};

export const SuppliersAPI = {
  getAll: (options?: ApiFetchOptions) =>
    apiFetch<{ suppliers?: unknown[] }>('/api/suppliers', {
      timeoutMs: 30000,
      retries: 0,
      ...options,
    }),
  pay: (id: string | number, body: Record<string, unknown>) =>
    apiFetch<{ success?: boolean; docId?: string; supplier?: unknown }>(
      `/api/suppliers/${encodeURIComponent(String(id))}/payment`,
      {
        method: 'POST',
        body: JSON.stringify(body),
        retries: 0,
      }
    ),
};

export const TreasuryAPI = {
  getAssets: (options?: ApiFetchOptions) =>
    apiFetch<{ assets?: unknown[] }>('/api/assets', { retries: 0, ...options }),
  getLoans: (options?: ApiFetchOptions) =>
    apiFetch<{ loans?: unknown[] }>('/api/loans', { retries: 0, ...options }),
  getExpenses: (options?: ApiFetchOptions) =>
    apiFetch<{ expenses?: unknown[] }>('/api/expenses', { retries: 0, ...options }),
  getExpenseTemplates: (options?: ApiFetchOptions) =>
    apiFetch<{ templates?: unknown[] }>('/api/expense-templates', { retries: 0, ...options }),
};

export const LedgerAPI = {
  getAll: (options?: ApiFetchOptions) =>
    apiFetch<unknown[]>('/api/ledger', { timeoutMs: 35000, retries: 0, ...options }),
};
