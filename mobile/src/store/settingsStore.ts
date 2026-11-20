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

const SETTINGS_STORAGE_KEY = 'pos-settings-storage';

interface LegacyMigrationResult {
  token: string | null;
  serverUrl: string | null;
  deviceId: string | null;
}

async function migrateLegacyPlaintextToken(): Promise<LegacyMigrationResult> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { token: null, serverUrl: null, deviceId: null };
    const parsed = JSON.parse(raw) as { state?: Record<string, unknown> } | null;
    if (!parsed?.state) return { token: null, serverUrl: null, deviceId: null };

    const serverUrl =
      typeof parsed.state.serverUrl === 'string' && parsed.state.serverUrl.trim()
        ? parsed.state.serverUrl.trim()
        : null;
    const deviceId =
      typeof parsed.state.deviceId === 'string' && parsed.state.deviceId.trim()
        ? parsed.state.deviceId.trim()
        : null;

    if (!('apiToken' in parsed.state)) {
      return { token: null, serverUrl, deviceId };
    }

    const legacyRaw = parsed.state.apiToken;
    const legacyToken = typeof legacyRaw === 'string' && legacyRaw.trim() ? legacyRaw.trim() : null;
    if (legacyToken) {
      await saveSecureToken(legacyToken);
    }
    delete parsed.state.apiToken;
    await AsyncStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parsed));
    return { token: legacyToken, serverUrl, deviceId };
  } catch {
    return { token: null, serverUrl: null, deviceId: null };
  }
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
        if (!useSettingsStore.persist.hasHydrated()) {
          await useSettingsStore.persist.rehydrate();
        }
        const existingToken = await loadSecureToken();
        const legacy = await migrateLegacyPlaintextToken();
        const finalToken = existingToken || legacy.token;
        const patch: Partial<SettingsState> = {};
        if (finalToken) patch.apiToken = finalToken;
        if (!get().serverUrl && legacy.serverUrl) patch.serverUrl = legacy.serverUrl;
        if (!get().deviceId && legacy.deviceId) patch.deviceId = legacy.deviceId;
        if (Object.keys(patch).length > 0) {
          set(patch);
        }
        return finalToken;
      },

      isConfigured: () => {
        const state = get();
        return !!state.serverUrl && !!state.apiToken;
      },
    }),
    {
      name: SETTINGS_STORAGE_KEY,
      storage: createJSONStorage(() => AsyncStorage),
      // Persist only non-secret endpoint metadata; apiToken never lands in plaintext AsyncStorage
      partialize: state => ({
        serverUrl: state.serverUrl,
        deviceId: state.deviceId,
      }),
    }
  )
);
