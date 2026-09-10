import { useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';

export const pushUnsyncedItems = async () => {
  const settings = useSettingsStore.getState();
  if (!settings.isConfigured()) {
    console.warn('Sync failed: Server URL or API Token is not configured.');
    return;
  }

  const API_URL = settings.serverUrl + '/api/mobile/sync/push';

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
        deviceId: settings.deviceId || 'device-expo-unknown',
        events: unsyncedItems.map(item => ({
          entity_type: 'inventory_count',
          entity_id: item.barcode,
          action: 'INSERT',
          payload: { counted: item.quantity },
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
