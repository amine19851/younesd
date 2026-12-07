import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildMobileAuthHeaders } from './mobileAuthHeaders';

export type LiveScanResult = {
  ok: boolean;
  found?: boolean;
  productName?: string;
  message: string;
};

export type PushSyncResult = {
  ok: boolean;
  syncedCount: number;
  error?: string;
};

export type PhoneOcrResult = {
  ok: boolean;
  supplierName?: string;
  productCount?: number;
  message: string;
};

export const MOBILE_PUSH_BATCH_SIZE = 500;

export const pushUnsyncedItems = async (): Promise<PushSyncResult> => {
  const settings = useSettingsStore.getState();
  const serverUrl = settings.serverUrl?.trim();
  const apiToken = settings.apiToken?.trim();
  if (!serverUrl || !apiToken) {
    console.warn('Sync failed: Server URL or API Token is not configured.');
    return {
      ok: false,
      syncedCount: 0,
      error: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.',
    };
  }

  const API_URL = serverUrl.replace(/\/+$/, '') + '/api/mobile/push';

  const state = useInventoryStore.getState();
  const unsyncedItems = state.scannedItems.filter(item => !item.isSynced);

  if (unsyncedItems.length === 0) {
    return { ok: true, syncedCount: 0 };
  }

  let totalSynced = 0;
  try {
    for (let offset = 0; offset < unsyncedItems.length; offset += MOBILE_PUSH_BATCH_SIZE) {
      const batch = unsyncedItems.slice(offset, offset + MOBILE_PUSH_BATCH_SIZE);
      const response = await fetchWithTimeout(API_URL, {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: settings.deviceId }),
        body: JSON.stringify({
          device_id: settings.deviceId || 'device-expo-mobile',
          events: batch.map(item => ({
            event_id: item.id || `ev_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
            entity_type: 'inventory_count',
            entity_id: item.barcode,
            action: 'INSERT',
            payload: { counted: item.quantity },
            created_at:
              item.timestamp && Number.isFinite(Date.parse(item.timestamp))
                ? Math.floor(Date.parse(item.timestamp) / 1000)
                : Math.floor(Date.now() / 1000),
          })),
        }),
      });

      if (!response.ok) {
        console.error('Sync failed with status:', response.status);
        return {
          ok: false,
          syncedCount: totalSynced,
          error: `فشل الخادم في قبول المزامنة (HTTP ${response.status})`,
        };
      }

      const batchIds = batch.map(item => item.id);
      state.markAsSynced(batchIds);
      totalSynced += batchIds.length;
    }

    console.log('Synced successfully!');
    return { ok: true, syncedCount: totalSynced };
  } catch (error) {
    console.error('Sync failed:', error);
    return {
      ok: false,
      syncedCount: totalSynced,
      error: error instanceof Error ? error.message : 'تعذر الاتصال بالخادم أثناء المزامنة',
    };
  }
};

export const sendLiveBarcodeScan = async (barcode: string): Promise<LiveScanResult> => {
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

  const endpoint = serverUrl.replace(/\/+$/, '') + '/api/mobile/live-scan';
  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: settings.deviceId }),
        body: JSON.stringify({
          device_id: settings.deviceId || 'device-expo-mobile',
          barcode: cleanBarcode,
        }),
      },
      10_000
    );

    const data = (await response.json().catch(() => null)) as {
      success?: boolean;
      product?: { name?: string };
      error?: string;
    } | null;

    if (!response.ok) {
      return {
        ok: false,
        message: data?.error || `فشل الإرسال (HTTP ${response.status})`,
      };
    }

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
    return {
      ok: false,
      message: 'تعذر الوصول إلى الخادم لإرسال المسح المباشر.',
    };
  }
};

export const sendPhoneOcrInvoice = async ({
  text,
  imageBase64,
  mimeType = 'image/jpeg',
}: {
  text?: string;
  imageBase64?: string;
  mimeType?: string;
}): Promise<PhoneOcrResult> => {
  const cleanText = text?.trim() || '';
  const cleanImage = imageBase64?.trim() || '';
  if (!cleanText && !cleanImage) {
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

  const endpoint = serverUrl.replace(/\/+$/, '') + '/api/phone/ocr';
  try {
    const response = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: settings.deviceId }),
        body: JSON.stringify({
          ...(cleanImage ? { imageBase64: cleanImage, mimeType } : {}),
          ...(cleanText ? { text: cleanText } : {}),
        }),
      },
      60_000
    );

    const data = (await response.json().catch(() => null)) as {
      success?: boolean;
      error?: string;
      items?: {
        meta?: { supplierName?: string };
        products?: unknown[];
      };
    } | null;

    if (!response.ok || !data?.success) {
      return {
        ok: false,
        message: data?.error || `فشل تحليل الفاتورة عبر الخادم (HTTP ${response.status})`,
      };
    }

    const supplierName = data.items?.meta?.supplierName || '';
    const productCount = Array.isArray(data.items?.products) ? data.items.products.length : 0;
    return {
      ok: true,
      supplierName,
      productCount,
      message: `تم تحليل وإرسال الفاتورة للحاسوب (${productCount} صنف${supplierName ? ` — ${supplierName}` : ''})`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'تعذر الاتصال بالخادم أثناء تحليل الفاتورة.',
    };
  }
};
