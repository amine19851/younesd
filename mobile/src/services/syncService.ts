import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';

export const pushUnsyncedItems = async () => {
  const settings = useSettingsStore.getState();
  if (!settings.isConfigured()) {
    console.warn('Sync failed: Server URL or API Token is not configured.');
    return;
  }

  const API_URL = settings.serverUrl.replace(/\/+$/, '') + '/api/mobile/push';

  const state = useInventoryStore.getState();
  const unsyncedItems = state.scannedItems.filter(item => !item.isSynced);

  if (unsyncedItems.length === 0) return;

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${settings.apiToken}`,
      },
      body: JSON.stringify({
        device_id: settings.deviceId || 'device-expo-mobile',
        events: unsyncedItems.map(item => ({
          event_id: item.id || `ev_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`,
          entity_type: 'inventory_count',
          entity_id: item.barcode,
          action: 'INSERT',
          payload: { counted: item.quantity },
          created_at: Math.floor(Date.now() / 1000),
        })),
      }),
    });

    if (response.ok) {
      const syncedIds = unsyncedItems.map(item => item.id);
      state.markAsSynced(syncedIds);
      console.log('Synced successfully!');
    } else {
      console.error('Sync failed with status:', response.status);
    }
  } catch (error) {
    console.error('Sync failed:', error);
  }
};
