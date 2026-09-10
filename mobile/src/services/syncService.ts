import { useInventoryStore } from '../store/inventoryStore';

const API_URL = 'http://192.168.1.100:5000/api/mobile/sync/push'; // TODO: Update this to dynamic local IP later

export const pushUnsyncedItems = async () => {
  const state = useInventoryStore.getState();
  const unsyncedItems = state.scannedItems.filter(item => !item.isSynced);

  if (unsyncedItems.length === 0) return;

  try {
    const response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        deviceId: 'device-expo-1', // Default ID for now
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
    }
  } catch (error) {
    console.error('Sync failed:', error);
  }
};
