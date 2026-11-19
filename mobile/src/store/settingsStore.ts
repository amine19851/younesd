import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  saveSecureToken,
  loadSecureToken,
  clearSecureToken,
} from '../services/secureTokenStorage';

interface SettingsState {
  serverUrl: string | null;
  apiToken: string | null;
  deviceId: string | null;
  setSettings: (settings: Partial<SettingsState>) => void;
  clearSettings: () => void;
  hydrateSecureToken: () => Promise<string | null>;
  isConfigured: () => boolean;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      serverUrl: null,
      apiToken: null,
      deviceId: null,

      setSettings: settings => {
        if ('apiToken' in settings) {
          void saveSecureToken(settings.apiToken);
        }
        set(state => ({ ...state, ...settings }));
      },

      clearSettings: () => {
        void clearSecureToken();
        set({ serverUrl: null, apiToken: null, deviceId: null });
      },

      hydrateSecureToken: async () => {
        const token = await loadSecureToken();
        if (token) {
          set({ apiToken: token });
        }
        return token;
      },

      isConfigured: () => {
        const state = get();
        return !!state.serverUrl && !!state.apiToken;
      },
    }),
    {
      name: 'pos-settings-storage',
      storage: createJSONStorage(() => AsyncStorage),
      // Persist only non-secret endpoint metadata; apiToken never lands in plaintext AsyncStorage
      partialize: state => ({
        serverUrl: state.serverUrl,
        deviceId: state.deviceId,
      }),
    }
  )
);
