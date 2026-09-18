import { create } from 'zustand';
import { AppState } from './storeTypes';

import { createInventorySlice } from './slices/inventorySlice';
import { createSalesSlice } from './slices/salesSlice';
import { createProcurementSlice } from './slices/procurementSlice';
import { createTreasurySlice } from './slices/treasurySlice';
import { createSettingsSlice } from './slices/settingsSlice';

import { createAuthSlice } from './authSlice';

export type { AppState } from './storeTypes';

export const useStore = create<AppState>()((...a) => ({
  ...createSettingsSlice(...a),
  ...createInventorySlice(...a),
  ...createSalesSlice(...a),
  ...createProcurementSlice(...a),
  ...createTreasurySlice(...a),
  ...createAuthSlice(...a),
}));
