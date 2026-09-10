import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface SettingsState {
  serverUrl: string | null;
  apiToken: string | null;
  deviceId: string | null;
  setSettings: (settings: Partial<SettingsState>) => void;
  clearSettings: () => void;
  isConfigured: () => boolean;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      serverUrl: null,
      apiToken: null,
      deviceId: null,

      setSettings: settings => set(state => ({ ...state, ...settings })),

      clearSettings: () => set({ serverUrl: null, apiToken: null, deviceId: null }),

      isConfigured: () => {
        const state = get();
        return !!state.serverUrl && !!state.apiToken;
      },
    }),
    {
      name: 'pos-settings-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
