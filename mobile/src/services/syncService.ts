import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore, type MobileScaleConfig } from '../store/settingsStore';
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
  draftId?: number;
  supplierName?: string;
  productCount?: number;
  message: string;
};

export type VerifyConnectionResult = {
  ok: boolean;
  verified: boolean;
  status?: number;
  deviceName?: string;
  message: string;
};

export const MOBILE_PUSH_BATCH_SIZE = 500;

let activePushPromise: Promise<PushSyncResult> | null = null;

export const pushUnsyncedItems = async (): Promise<PushSyncResult> => {
  if (activePushPromise) {
    return activePushPromise;
  }

  activePushPromise = (async (): Promise<PushSyncResult> => {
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
    const initialSnapshot = useInventoryStore
      .getState()
      .scannedItems.filter(item => !item.isSynced)
      .map(item => ({ ...item }));

    if (initialSnapshot.length === 0) {
      return { ok: true, syncedCount: 0 };
    }

    let totalSynced = 0;
    try {
      for (let offset = 0; offset < initialSnapshot.length; offset += MOBILE_PUSH_BATCH_SIZE) {
        const batch = initialSnapshot.slice(offset, offset + MOBILE_PUSH_BATCH_SIZE);
        const response = await fetchWithTimeout(API_URL, {
          method: 'POST',
          headers: buildMobileAuthHeaders({ apiToken, deviceId: settings.deviceId }),
          body: JSON.stringify({
            device_id: settings.deviceId || 'device-expo-mobile',
            events: batch.map(item => ({
              event_id: item.id,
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
            error:
              response.status === 401 || response.status === 403
                ? `الجهاز غير مصرح له أو محظور (HTTP ${response.status})`
                : `فشل الخادم في قبول المزامنة (HTTP ${response.status})`,
          };
        }

        useInventoryStore
          .getState()
          .markSnapshotSynced(batch.map(item => ({ id: item.id, quantity: item.quantity })));
        totalSynced += batch.length;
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
  })();

  try {
    return await activePushPromise;
  } finally {
    activePushPromise = null;
  }
};

export const verifyDeviceConnection = async (params?: {
  serverUrl?: string;
  apiToken?: string;
  deviceId?: string;
}): Promise<VerifyConnectionResult> => {
  const settings = useSettingsStore.getState();
  const targetUrl = (params?.serverUrl ?? settings.serverUrl ?? '').trim().replace(/\/+$/, '');
  const targetToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const targetDevId = (params?.deviceId ?? settings.deviceId ?? '').trim();

  if (!targetUrl) {
    return { ok: false, verified: false, message: 'يرجى إدخال رابط الخادم أولاً' };
  }
  if (!/^https?:\/\/.+/i.test(targetUrl)) {
    return {
      ok: false,
      verified: false,
      message: 'رابط الخادم يجب أن يبدأ بـ http:// أو https://',
    };
  }
  if (!targetToken || !targetDevId) {
    return {
      ok: false,
      verified: false,
      message: 'يرجى إدخال معرف الجهاز ورمز المصادقة (Token) لإتمام التحقق.',
    };
  }

  try {
    const res = await fetchWithTimeout(
      `${targetUrl}/api/mobile/verify`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken: targetToken,
          deviceId: targetDevId,
          includeContentType: false,
        }),
      },
      8_000
    );

    const body = (await res.json().catch(() => null)) as {
      verified?: boolean;
      device?: { device_name?: string };
      error?: string;
    } | null;

    if (res.ok && body?.verified === true) {
      return {
        ok: true,
        verified: true,
        status: res.status,
        deviceName: body.device?.device_name,
        message: body.device?.device_name
          ? `✅ نجاح: الاتصال مصادق (${body.device.device_name})`
          : '✅ نجاح: الاتصال بالخادم سليم ومصادق',
      };
    }

    if (res.status === 401) {
      return {
        ok: false,
        verified: false,
        status: 401,
        message: '❌ فشل المصادقة: رمز التوكن غير صحيح (401)',
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        verified: false,
        status: 403,
        message: '❌ هذا الجهاز غير مسجل أو محظور من الإدارة (403)',
      };
    }

    return {
      ok: false,
      verified: false,
      status: res.status,
      message: `❌ فشل التحقق: الخادم رد بالرمز (${res.status})`,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.message.includes('Timeout') ? ' (انتهت مهلة الاتصال)' : '';
    return {
      ok: false,
      verified: false,
      message: `❌ خطأ: تعذر الوصول إلى الخادم عبر الشبكة${reason}`,
    };
  }
};

export const pullMobileConfig = async (params?: {
  serverUrl?: string;
  apiToken?: string;
  deviceId?: string;
}): Promise<MobileScaleConfig | null> => {
  const settings = useSettingsStore.getState();
  const targetUrl = (params?.serverUrl ?? settings.serverUrl ?? '').trim().replace(/\/+$/, '');
  const targetToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const targetDevId = (params?.deviceId ?? settings.deviceId ?? '').trim();
  if (!targetUrl || !targetToken || !targetDevId) return null;

  try {
    const res = await fetchWithTimeout(
      `${targetUrl}/api/mobile/config`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken: targetToken,
          deviceId: targetDevId,
          includeContentType: false,
        }),
      },
      8_000
    );
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      success?: boolean;
      config?: MobileScaleConfig;
    } | null;
    if (data?.success && data.config) {
      useSettingsStore.getState().setScaleConfig(data.config);
      return data.config;
    }
    return null;
  } catch {
    return null;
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
      draftId?: number;
      error?: string;
      items?: {
        meta?: { supplierName?: string };
        products?: unknown[];
      };
    } | null;

    if (response.status === 413) {
      return {
        ok: false,
        message: 'حجم صورة الفاتورة كبير جداً. يرجى إعادة التصوير بإضاءة واضحة.',
      };
    }

    if (!response.ok || !data?.success) {
      return {
        ok: false,
        message: data?.error || `فشل تحليل الفاتورة عبر الخادم (HTTP ${response.status})`,
      };
    }

    const supplierName = data.items?.meta?.supplierName || '';
    const productCount = Array.isArray(data.items?.products) ? data.items.products.length : 0;
    const draftSuffix = data.draftId ? ` • محفوظة برقم #${data.draftId}` : '';
    return {
      ok: true,
      draftId: data.draftId,
      supplierName,
      productCount,
      message: `تم تحليل وحفظ الفاتورة للحاسوب (${productCount} صنف${supplierName ? ` — ${supplierName}` : ''})${draftSuffix}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'تعذر الاتصال بالخادم أثناء تحليل الفاتورة.',
    };
  }
};
