import { useOcrQueueStore } from '../store/ocrQueueStore';
import { useSettingsStore } from '../store/settingsStore';
import { showMobileToast } from '../store/outboxUiStore';
import { fetchJsonWithTimeout } from '../utils/fetchWithTimeout';
import { resolveMediaPayloadBase64 } from '../utils/mediaFileStore';
import { buildMobileAuthHeaders } from './mobileAuthHeaders';
import { discoverMovedLanServer, type LanDiscoveryResult } from './lanDiscovery';
import { clearMobileAuthFailure, handleMobileAuthHttpFailure } from './mobileAuthGuard';
import { reconcileMobileDbEpoch } from './mobileEpochGuard';
import { isPermanentClientHttpError } from './syncPairingService';
import {
  saveExpiringBatchesCacheSqlite,
  loadExpiringBatchesCacheSqlite,
  savePoCacheSqlite,
  loadPoCacheSqlite,
  type MobileExpiringBatchCache,
  type MobilePurchaseOrderCache,
} from '../db';

export type LiveScanResult = {
  ok: boolean;
  found?: boolean;
  productName?: string;
  authCode?: string;
  message: string;
};

export type PhoneOcrExtractedLine = {
  name: string;
  quantity?: number;
  unitPrice?: number;
  matchType?: 'alias' | 'exact' | 'fuzzy' | 'new';
};

export type PhoneOcrResult = {
  ok: boolean;
  draftId?: number;
  supplierName?: string;
  productCount?: number;
  productsPreview?: PhoneOcrExtractedLine[];
  duplicateInvoiceWarning?: string;
  itemsSumMismatch?: boolean;
  networkFailure?: boolean;
  permanentClientError?: boolean;
  authCode?: string;
  message: string;
};

export interface MobileSubmissionCountRow {
  id: number;
  event_id: string | null;
  barcode: string;
  counted_quantity: number;
  location: 'shop' | 'warehouse';
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
  processed_at: number | null;
}

export interface MobileSubmissionGhostRow {
  id: number;
  event_id: string | null;
  barcode: string;
  suggested_name: string | null;
  status: 'pending' | 'resolved' | 'dismissed';
  createdAt: string;
  resolved_at: number | null;
}

export interface MobileSubmissionReceiptRow {
  id: number;
  event_id: string;
  po_id: string | null;
  location: 'shop' | 'warehouse';
  status: 'pending' | 'approved' | 'rejected';
  notes: string | null;
  resulting_document_id: string | null;
  created_at: number;
  processed_at: number | null;
  processed_by: string | null;
}

export interface MobileSubmissionTransferRow {
  id: number;
  event_id: string;
  barcode: string;
  from_location: 'shop' | 'warehouse';
  to_location: 'shop' | 'warehouse';
  requested_quantity: number;
  status: 'pending' | 'approved' | 'rejected';
  notes: string | null;
  resulting_ledger_ref: string | null;
  created_at: number;
  processed_at: number | null;
  processed_by: string | null;
}

export interface MobileSubmissionProductEditRow {
  id: number;
  event_id: string;
  barcode: string;
  proposed_sell_price_cents: number | null;
  proposed_additional_barcode: string | null;
  status: 'pending' | 'approved' | 'rejected';
  notes: string | null;
  created_at: number;
  processed_at: number | null;
  processed_by: string | null;
}

export interface MobileSubmissionOcrDraftRow {
  id: number;
  supplier_name: string | null;
  product_count: number;
  status: 'pending' | 'imported' | 'dismissed';
  created_at: number;
  processed_at: number | null;
}

export interface MobileSubmissionsResult {
  ok: boolean;
  counts: MobileSubmissionCountRow[];
  ghosts: MobileSubmissionGhostRow[];
  receipts: MobileSubmissionReceiptRow[];
  transfers: MobileSubmissionTransferRow[];
  productEdits: MobileSubmissionProductEditRow[];
  ocrDrafts: MobileSubmissionOcrDraftRow[];
  error?: string;
}

export interface ActivePosTerminalInfo {
  terminalId: string;
  username?: string;
  ready: boolean;
  modalBlocking: boolean;
}

export interface UploadMobileProductPhotoResult {
  ok: boolean;
  imageUrl?: string;
  authCode?: string;
  message: string;
}

export const sendLiveBarcodeScan = async (
  barcode: string,
  options?: { autoDiscoverLan?: boolean; requireActivePos?: boolean; terminalId?: string }
): Promise<LiveScanResult> => {
  const cleanBarcode = barcode.trim();
  if (!cleanBarcode) {
    return { ok: false, message: 'الباركود فارغ' };
  }

  const settings = useSettingsStore.getState();
  const serverUrl = settings.serverUrl?.trim();
  const apiToken = settings.apiToken?.trim();
  if (!serverUrl || !apiToken) {
    return {
      ok: false,
      message: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.',
    };
  }

  const activeDeviceId = settings.deviceId || settings.ensureUniqueDeviceId();
  const endpoint = serverUrl.replace(/\/+$/, '') + '/api/mobile/live-scan';
  try {
    const { response, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      product?: { name?: string };
      error?: string;
    }>(
      endpoint,
      {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: activeDeviceId }),
        body: JSON.stringify({
          device_id: activeDeviceId,
          barcode: cleanBarcode,
          ...(options?.requireActivePos ? { requireActivePos: true } : {}),
          ...(options?.terminalId ? { terminalId: options.terminalId } : {}),
        }),
      },
      10_000
    );

    if (!response.ok) {
      const authFail = handleMobileAuthHttpFailure(response.status, data);
      return {
        ok: false,
        ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
        message: authFail.handled
          ? authFail.message
          : data?.error || `فشل الإرسال (HTTP ${response.status})`,
      };
    }

    clearMobileAuthFailure();
    if (data?.success && data.product?.name) {
      return {
        ok: true,
        found: true,
        productName: data.product.name,
        message: `تم إرسال "${data.product.name}" إلى شاشة الكاشير بنجاح`,
      };
    }

    return {
      ok: true,
      found: false,
      message: `تم إرسال الباركود (${cleanBarcode}) — الصنف غير مسجل بعد`,
    };
  } catch {
    if (options?.autoDiscoverLan) {
      const discovery: LanDiscoveryResult = await discoverMovedLanServer({
        previousServerUrl: serverUrl,
        apiToken,
        deviceId: activeDeviceId,
      }).catch((): LanDiscoveryResult => ({ found: false, probedCount: 0 }));
      if (discovery.found && discovery.serverUrl) {
        showMobileToast({
          message: `تم تحديث عنوان الحاسوب تلقائياً (${discovery.serverUrl})`,
          tone: 'info',
        });
        return sendLiveBarcodeScan(cleanBarcode, {
          autoDiscoverLan: false,
          ...(options?.requireActivePos ? { requireActivePos: true } : {}),
          ...(options?.terminalId ? { terminalId: options.terminalId } : {}),
        });
      }
    }
    return {
      ok: false,
      message: 'تعذر الوصول إلى الخادم لإرسال المسح المباشر.',
    };
  }
};

export const sendPhoneOcrInvoice = async ({
  text,
  imageBase64,
  images,
  mimeType = 'image/jpeg',
  idempotencyKey,
  autoDiscoverLan = false,
}: {
  text?: string;
  imageBase64?: string;
  images?: Array<{ image: string; mimeType?: string }>;
  mimeType?: string;
  idempotencyKey?: string;
  autoDiscoverLan?: boolean;
}): Promise<PhoneOcrResult> => {
  const cleanText = text?.trim() || '';
  const cleanImage = imageBase64?.trim() || '';
  const cleanImages = Array.isArray(images)
    ? images
        .map(p => ({
          image: String(p?.image || '').trim(),
          mimeType: p?.mimeType || mimeType,
        }))
        .filter(p => p.image.length > 0)
    : [];
  if (!cleanText && !cleanImage && cleanImages.length === 0) {
    return { ok: false, message: 'يرجى التقاط صورة الفاتورة أو إدخال نصها أولاً.' };
  }

  const settings = useSettingsStore.getState();
  const serverUrl = settings.serverUrl?.trim();
  const apiToken = settings.apiToken?.trim();
  if (!serverUrl || !apiToken) {
    return {
      ok: false,
      message: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.',
    };
  }

  const activeDeviceId = settings.deviceId || settings.ensureUniqueDeviceId();
  const endpoint = serverUrl.replace(/\/+$/, '') + '/api/phone/ocr';
  const headers: Record<string, string> = {
    ...buildMobileAuthHeaders({ apiToken, deviceId: activeDeviceId }),
    ...(idempotencyKey ? { 'x-idempotency-key': idempotencyKey } : {}),
  };

  const bodyPayload: Record<string, unknown> = {};
  if (cleanImages.length > 1) {
    // Avoid duplicating page 0 inside imageBase64 when sending multi-page images[] (saves 33-50% Wi-Fi bandwidth)
    bodyPayload.images = cleanImages;
    bodyPayload.mimeType = cleanImages[0]!.mimeType;
  } else if (cleanImages.length === 1) {
    bodyPayload.imageBase64 = cleanImages[0]!.image;
    bodyPayload.mimeType = cleanImages[0]!.mimeType;
  } else if (cleanImage) {
    bodyPayload.imageBase64 = cleanImage;
    bodyPayload.mimeType = mimeType;
  }
  if (cleanText) {
    bodyPayload.text = cleanText;
  }

  try {
    const { response, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      draftId?: number;
      error?: string;
      items?: {
        meta?: {
          supplierName?: string;
          duplicateInvoiceWarning?: string;
          itemsSumMismatch?: boolean;
          totalMismatch?: boolean;
        };
        products?: Array<Record<string, unknown>>;
      };
    }>(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      cleanImages.length > 1 ? 110_000 : 85_000
    );

    if (response.status === 413) {
      return {
        ok: false,
        permanentClientError: true,
        message: 'حجم صورة الفاتورة كبير جداً. يرجى إعادة التصوير بإضاءة واضحة.',
      };
    }

    if (!response.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(response.status, data);
      return {
        ok: false,
        networkFailure: response.status >= 500 || response.status === 408 || response.status === 429,
        permanentClientError: isPermanentClientHttpError(response.status),
        ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
        message: authFail.handled
          ? authFail.message
          : data?.error || `فشل تحليل الفاتورة عبر الخادم (HTTP ${response.status})`,
      };
    }

    clearMobileAuthFailure();
    const supplierName = data.items?.meta?.supplierName || '';
    const duplicateInvoiceWarning =
      typeof data.items?.meta?.duplicateInvoiceWarning === 'string' &&
      data.items.meta.duplicateInvoiceWarning.trim()
        ? data.items.meta.duplicateInvoiceWarning.trim()
        : undefined;
    const itemsSumMismatch = Boolean(
      data.items?.meta?.itemsSumMismatch || data.items?.meta?.totalMismatch
    );
    const rawProducts = Array.isArray(data.items?.products) ? data.items.products : [];
    const productCount = rawProducts.length;
    const productsPreview: PhoneOcrExtractedLine[] = rawProducts.slice(0, 6).map(p => {
      const name = String(p?.name || p?.productName || p?.title || 'صنف مستخرج').trim();
      const rawQty = p?.quantity ?? p?.qty;
      const rawPrice = p?.buyPrice ?? p?.unitPrice ?? p?.price;
      const quantity = typeof rawQty === 'number' && Number.isFinite(rawQty) ? rawQty : undefined;
      const unitPrice =
        typeof rawPrice === 'number' && Number.isFinite(rawPrice) ? rawPrice : undefined;
      const rawMatch = p?.matchType;
      const matchType =
        rawMatch === 'alias' || rawMatch === 'exact' || rawMatch === 'fuzzy' || rawMatch === 'new'
          ? rawMatch
          : undefined;
      return {
        name: name || 'صنف مستخرج',
        ...(quantity !== undefined ? { quantity } : {}),
        ...(unitPrice !== undefined ? { unitPrice } : {}),
        ...(matchType ? { matchType } : {}),
      };
    });

    const draftSuffix = data.draftId ? ` • محفوظة برقم #${data.draftId}` : '';
    return {
      ok: true,
      draftId: data.draftId,
      supplierName,
      productCount,
      productsPreview,
      ...(duplicateInvoiceWarning ? { duplicateInvoiceWarning } : {}),
      ...(itemsSumMismatch ? { itemsSumMismatch } : {}),
      message: `تم تحليل وحفظ الفاتورة للحاسوب (${productCount} صنف${supplierName ? ` — ${supplierName}` : ''})${draftSuffix}`,
    };
  } catch (err) {
    if (autoDiscoverLan) {
      const discovery: LanDiscoveryResult = await discoverMovedLanServer({
        previousServerUrl: serverUrl,
        apiToken,
        deviceId: activeDeviceId,
      }).catch((): LanDiscoveryResult => ({ found: false, probedCount: 0 }));
      if (discovery.found && discovery.serverUrl) {
        return sendPhoneOcrInvoice({
          text,
          imageBase64,
          images,
          mimeType,
          idempotencyKey,
          autoDiscoverLan: false,
        });
      }
    }
    return {
      ok: false,
      networkFailure: true,
      message: err instanceof Error ? err.message : 'تعذر الاتصال بالخادم أثناء تحليل الفاتورة.',
    };
  }
};

let activeOcrFlushPromise: Promise<{
  ok: boolean;
  sentCount: number;
  remainingCount: number;
  lastResult?: PhoneOcrResult;
  error?: string;
}> | null = null;

export const flushPendingOcrQueue = async (): Promise<{
  ok: boolean;
  sentCount: number;
  remainingCount: number;
  lastResult?: PhoneOcrResult;
  error?: string;
}> => {
  if (activeOcrFlushPromise) {
    return activeOcrFlushPromise;
  }

  activeOcrFlushPromise = (async () => {
    if (useSettingsStore.getState().epochMismatch) {
      return {
        ok: false,
        sentCount: 0,
        remainingCount: useOcrQueueStore.getState().pendingDrafts.length,
        error: 'تم إيقاف رفع الفواتير مؤقتاً حتى تأكيد تطهير بيانات التجربة.',
      };
    }

    const queueStore = useOcrQueueStore.getState();
    const snapshot = queueStore.pendingDrafts.filter(d => !d.permanentFailed);
    if (snapshot.length === 0) {
      return {
        ok: true,
        sentCount: 0,
        remainingCount: queueStore.pendingDrafts.length,
      };
    }

    let sentCount = 0;
    let lastResult: PhoneOcrResult | undefined;
    let lastError: string | undefined;

    for (const draft of snapshot) {
      let multiImages: Array<{ image: string; mimeType: string }> | undefined;
      let resolvedDraftImage: string | null = null;
      if (draft.mode === 'image') {
        const mime = draft.mimeType || 'image/jpeg';
        if (draft.imagesBase64 && draft.imagesBase64.length > 1) {
          const resolvedPages = await Promise.all(
            draft.imagesBase64.map(p => resolveMediaPayloadBase64(p))
          );
          multiImages = resolvedPages
            .filter((p): p is string => Boolean(p))
            .map(img => ({ image: img, mimeType: mime }));
        } else {
          resolvedDraftImage = await resolveMediaPayloadBase64(draft.imageBase64);
          if (resolvedDraftImage?.startsWith('[')) {
            try {
              const arr = JSON.parse(resolvedDraftImage) as string[];
              if (Array.isArray(arr) && arr.length > 1) {
                multiImages = arr.map(img => ({ image: img, mimeType: mime }));
              }
            } catch {
              // treat as single raw base64
            }
          }
        }
      }
      const res = await sendPhoneOcrInvoice({
        ...(draft.mode === 'image'
          ? multiImages && multiImages.length > 1
            ? { images: multiImages, mimeType: draft.mimeType || 'image/jpeg' }
            : {
                imageBase64: resolvedDraftImage ?? draft.imageBase64,
                mimeType: draft.mimeType || 'image/jpeg',
              }
          : { text: draft.text }),
        idempotencyKey: draft.idempotencyKey,
        autoDiscoverLan: true,
      });

      if (res.ok) {
        useOcrQueueStore.getState().removeOcrDraft(draft.id);
        sentCount += 1;
        lastResult = res;
      } else {
        useOcrQueueStore.getState().setOcrDraftError(draft.id, res.message, {
          permanentClientError: Boolean(res.permanentClientError),
        });
        lastError = res.message;
        if (res.networkFailure || res.authCode) {
          break;
        }
      }
    }

    const remainingCount = useOcrQueueStore.getState().pendingDrafts.length;
    return {
      ok: remainingCount === 0 || sentCount > 0,
      sentCount,
      remainingCount,
      ...(lastResult ? { lastResult } : {}),
      ...(lastError ? { error: lastError } : {}),
    };
  })().finally(() => {
    activeOcrFlushPromise = null;
  });

  return activeOcrFlushPromise;
};

export const fetchMobilePurchaseOrders = async (): Promise<{
  ok: boolean;
  fromCache: boolean;
  purchaseOrders: MobilePurchaseOrderCache[];
  error?: string;
}> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    const cached = await loadPoCacheSqlite().catch(() => []);
    return { ok: false, fromCache: true, purchaseOrders: cached, error: 'الخادم غير مضبوط' };
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      purchaseOrders?: MobilePurchaseOrderCache[];
    }>(
      `${baseUrl}/api/mobile/purchase-orders`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      12_000
    );
    if (!res.ok || !data?.success || !Array.isArray(data.purchaseOrders)) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      const cached = await loadPoCacheSqlite().catch(() => []);
      return {
        ok: false,
        fromCache: true,
        purchaseOrders: cached,
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    await savePoCacheSqlite(data.purchaseOrders).catch(() => false);
    return { ok: true, fromCache: false, purchaseOrders: data.purchaseOrders };
  } catch {
    const cached = await loadPoCacheSqlite().catch(() => []);
    return {
      ok: false,
      fromCache: true,
      purchaseOrders: cached,
      error: 'تعذر جلب أوامر الشراء — عرض النسخة المخزنة محلياً',
    };
  }
};

export const fetchMobileSubmissions = async (
  limit = 40
): Promise<MobileSubmissionsResult> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  const empty: MobileSubmissionsResult = {
    ok: false,
    counts: [],
    ghosts: [],
    receipts: [],
    transfers: [],
    productEdits: [],
    ocrDrafts: [],
  };
  if (!baseUrl || !apiToken) {
    return { ...empty, error: 'الخادم غير مضبوط' };
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<
      Partial<MobileSubmissionsResult> & {
        success?: boolean;
        code?: string;
        error?: string;
      }
    >(
      `${baseUrl}/api/mobile/my-submissions?limit=${encodeURIComponent(String(limit))}`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      10_000
    );
    if (!res.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      return {
        ...empty,
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    return {
      ok: true,
      counts: Array.isArray(data.counts) ? data.counts : [],
      ghosts: Array.isArray(data.ghosts) ? data.ghosts : [],
      receipts: Array.isArray(data.receipts) ? data.receipts : [],
      transfers: Array.isArray(data.transfers) ? data.transfers : [],
      productEdits: Array.isArray(data.productEdits) ? data.productEdits : [],
      ocrDrafts: Array.isArray(data.ocrDrafts) ? data.ocrDrafts : [],
    };
  } catch {
    return { ...empty, error: 'تعذر جلب حالة العمليات من المكتب' };
  }
};

export const fetchActivePosTerminals = async (): Promise<{
  ok: boolean;
  terminals: ActivePosTerminalInfo[];
  error?: string;
}> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    return { ok: false, terminals: [], error: 'الخادم غير مضبوط' };
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      terminals?: ActivePosTerminalInfo[];
    }>(
      `${baseUrl}/api/mobile/pos-terminals`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      5_000
    );
    if (!res.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      return {
        ok: false,
        terminals: [],
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    return {
      ok: true,
      terminals: Array.isArray(data.terminals) ? data.terminals : [],
    };
  } catch {
    return { ok: false, terminals: [], error: 'تعذر فحص حالة شاشة الكاشير على الحاسوب' };
  }
};

export const fetchMobileExpiringBatches = async (params?: {
  days?: number;
  location?: 'all' | 'shop' | 'warehouse';
}): Promise<{
  ok: boolean;
  fromCache: boolean;
  batches: MobileExpiringBatchCache[];
  error?: string;
}> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    const cached = await loadExpiringBatchesCacheSqlite().catch(() => []);
    return { ok: false, fromCache: true, batches: cached, error: 'الخادم غير مضبوط' };
  }
  const days = params?.days ?? 90;
  const location = params?.location ?? 'all';
  try {
    const qs = new URLSearchParams({ days: String(days), location });
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      batches?: MobileExpiringBatchCache[];
    }>(
      `${baseUrl}/api/mobile/batches/expiring?${qs.toString()}`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      12_000
    );
    if (!res.ok || !data?.success || !Array.isArray(data.batches)) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      const cached = await loadExpiringBatchesCacheSqlite().catch(() => []);
      return {
        ok: false,
        fromCache: true,
        batches: cached,
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    if (days >= 90 && location === 'all') {
      await saveExpiringBatchesCacheSqlite(data.batches).catch(() => false);
    }
    return { ok: true, fromCache: false, batches: data.batches };
  } catch {
    const cached = await loadExpiringBatchesCacheSqlite().catch(() => []);
    return {
      ok: false,
      fromCache: true,
      batches: cached,
      error: 'تعذر تحديث رادار الصلاحية — عرض النسخة المخزنة محلياً',
    };
  }
};

export const uploadMobileProductPhoto = async (params: {
  productId: number | string;
  imageBase64: string;
  mimeType?: string;
}): Promise<UploadMobileProductPhotoResult> => {
  const settings = useSettingsStore.getState();
  if (settings.epochMismatch) {
    return {
      ok: false,
      authCode: 'EPOCH_MISMATCH_QUARANTINED',
      message: 'تم تصفير قاعدة بيانات الحاسوب للانطلاق — يرجى تأكيد التطهير أولاً.',
    };
  }
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    return { ok: false, message: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.' };
  }
  const cleanPayload = (params.imageBase64 || '').trim();
  if (!cleanPayload) {
    return { ok: false, message: 'لم يتم التقاط صورة صالحة.' };
  }

  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      imageUrl?: string;
      dbEpoch?: string;
      code?: string;
      error?: string;
    }>(
      `${baseUrl}/api/mobile/products/${encodeURIComponent(String(params.productId))}/photo`,
      {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: activeDevId }),
        body: JSON.stringify({
          imageBase64: cleanPayload,
          mimeType: params.mimeType || 'image/jpeg',
        }),
      },
      20_000
    );

    if (!res.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      return {
        ok: false,
        ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
        message: authFail.handled
          ? authFail.message
          : data?.error || `تعذر رفع صورة المنتج (HTTP ${res.status})`,
      };
    }

    clearMobileAuthFailure();
    if (data.dbEpoch) {
      await reconcileMobileDbEpoch(data.dbEpoch).catch(() => 'ignored');
    }
    return {
      ok: true,
      imageUrl: data.imageUrl,
      message: 'تم تحديث صورة المنتج على الحاسوب بنجاح',
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.message.includes('Timeout') ? ' (انتهت مهلة الاتصال)' : '';
    return {
      ok: false,
      message: `تعذر إرسال صورة المنتج إلى الحاسوب عبر الشبكة${reason}`,
    };
  }
};
