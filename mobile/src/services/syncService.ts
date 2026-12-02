import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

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

  try {
    const response = await fetchWithTimeout(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiToken}`,
        'x-device-token': apiToken,
      },
      body: JSON.stringify({
        device_id: settings.deviceId || 'device-expo-mobile',
        events: unsyncedItems.map(item => ({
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

    if (response.ok) {
      const syncedIds = unsyncedItems.map(item => item.id);
      state.markAsSynced(syncedIds);
      console.log('Synced successfully!');
      return { ok: true, syncedCount: syncedIds.length };
    } else {
      console.error('Sync failed with status:', response.status);
      return {
        ok: false,
        syncedCount: 0,
        error: `فشل الخادم في قبول المزامنة (HTTP ${response.status})`,
      };
    }
  } catch (error) {
    console.error('Sync failed:', error);
    return {
      ok: false,
      syncedCount: 0,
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiToken}`,
          'x-device-token': apiToken,
        },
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
