import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  saveSecureTokenWithStatus,
  loadSecureToken,
  clearSecureToken,
} from '../services/secureTokenStorage';
import {
  registerMobileAuthErrorSink,
  resolveOrGenerateDeviceId,
  type MobileAuthErrorState,
} from '../services/mobileAuthGuard';

export interface MobileScaleConfig {
  weightPrefixes: string[];
  pricePrefixes: string[];
  validateChecksum: boolean;
  priceDivisor: number;
  storeName?: string;
  currency?: string;
  wholeDinarsOnly?: boolean;
  allowExpectedStock?: boolean;
  allowStockLookup?: boolean;
  enableWarehouse?: boolean;
}

export interface MobileEpochMismatchState {
  previousEpoch: string | null;
  serverEpoch: string;
  pendingCount: number;
  detectedAt: number;
}

import type { MobileThemePreset } from '../constants/palette';

export type ThemePreference = 'system' | 'light' | 'dark';
export type MobileSoundProfile = 'zebra-laser' | 'crystal-pos' | 'industrial-warehouse';

interface SettingsState {
  serverUrl: string | null;
  apiToken: string | null;
  deviceId: string | null;
  serverFingerprint: string | null;
  dbEpoch: string | null;
  epochMismatch: MobileEpochMismatchState | null;
  scaleConfig: MobileScaleConfig | null;
  themePreference: ThemePreference;
  themePreset: MobileThemePreset;
  hapticsEnabled: boolean;
  scanSoundEnabled: boolean;
  soundProfile: MobileSoundProfile;
  soundVolume: number;
  skippedOnboarding: boolean;
  isHydrated: boolean;
  securePersistWarning: string | null;
  authError: MobileAuthErrorState | null;
  setSettings: (settings: Partial<SettingsState>) => void;
  setScaleConfig: (config: MobileScaleConfig | null) => void;
  setThemePreference: (pref: ThemePreference) => void;
  setThemePreset: (preset: MobileThemePreset) => void;
  setHapticsEnabled: (enabled: boolean) => void;
  setScanSoundEnabled: (enabled: boolean) => void;
  setSoundProfile: (profile: MobileSoundProfile) => void;
  setSoundVolume: (volume: number) => void;
  setSkippedOnboarding: (skipped: boolean) => void;
  setAuthError: (error: MobileAuthErrorState | null) => void;
  setEpochMismatch: (mismatch: MobileEpochMismatchState | null) => void;
  handleDeviceRevokedAuthError: (error: MobileAuthErrorState) => void;
  ensureUniqueDeviceId: () => string;
  clearSettings: () => void;
  hydrateSecureToken: () => Promise<string | null>;
  isConfigured: () => boolean;
}

const SETTINGS_STORAGE_KEY = 'pos-settings-storage';

interface LegacyMigrationResult {
  token: string | null;
  serverUrl: string | null;
  deviceId: string | null;
  migrationFailed?: boolean;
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
      const saveRes = await saveSecureTokenWithStatus(legacyToken);
      if (!saveRes.ok) {
        // Keep legacy token intact and surface a visible warning instead of silently deleting it.
        return { token: legacyToken, serverUrl, deviceId, migrationFailed: true };
      }
    }
    delete parsed.state.apiToken;
    await AsyncStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(parsed));
    return { token: legacyToken, serverUrl, deviceId, migrationFailed: false };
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
      serverFingerprint: null,
      dbEpoch: null,
      epochMismatch: null,
      scaleConfig: null,
      themePreference: 'dark',
      themePreset: 'obsidian-emerald',
      hapticsEnabled: true,
      scanSoundEnabled: true,
      soundProfile: 'zebra-laser',
      soundVolume: 85,
      skippedOnboarding: false,
      isHydrated: false,
      securePersistWarning: null,
      authError: null,

      setSettings: settings => {
        if ('apiToken' in settings) {
          void saveSecureTokenWithStatus(settings.apiToken).then(res => {
            if (!res.ok) {
              set({
                securePersistWarning:
                  'تعذر حفظ رمز المصادقة بشكل دائم في المخزن الآمن للجهاز؛ قد تحتاج لإعادة الربط بعد إغلاق التطبيق.',
              });
            } else if (get().securePersistWarning) {
              set({ securePersistWarning: null });
            }
          });
        }
        set(state => ({
          ...state,
          ...settings,
          ...('apiToken' in settings || 'serverUrl' in settings ? { authError: null } : {}),
        }));
      },

      setScaleConfig: config => {
        set({ scaleConfig: config });
      },

      setThemePreference: pref => {
        set({ themePreference: pref });
      },

      setThemePreset: preset => {
        set({ themePreset: preset });
      },

      setHapticsEnabled: enabled => {
        set({ hapticsEnabled: enabled });
      },

      setScanSoundEnabled: enabled => {
        set({ scanSoundEnabled: enabled });
      },

      setSoundProfile: profile => {
        set({ soundProfile: profile });
      },

      setSoundVolume: volume => {
        const clamped = Number.isFinite(volume) ? Math.max(25, Math.min(100, Math.round(volume))) : 85;
        set({ soundVolume: clamped });
      },

      setSkippedOnboarding: skipped => {
        set({ skippedOnboarding: skipped });
      },

      setAuthError: error => {
        set({ authError: error });
      },

      setEpochMismatch: mismatch => {
        set({ epochMismatch: mismatch });
      },

      handleDeviceRevokedAuthError: error => {
        // Clear revoked credentials from Keystore/memory while preserving serverUrl, deviceId & unsynced scans
        void clearSecureToken();
        set({ apiToken: null, authError: error });
      },

      ensureUniqueDeviceId: () => {
        const current = get().deviceId;
        if (current && current.trim()) return current.trim();
        const generated = resolveOrGenerateDeviceId(null);
        set({ deviceId: generated });
        return generated;
      },

      clearSettings: () => {
        void clearSecureToken();
        set({
          serverUrl: null,
          apiToken: null,
          deviceId: null,
          serverFingerprint: null,
          dbEpoch: null,
          epochMismatch: null,
          scaleConfig: null,
          securePersistWarning: null,
          authError: null,
        });
      },

      hydrateSecureToken: async () => {
        if (!useSettingsStore.persist.hasHydrated()) {
          await useSettingsStore.persist.rehydrate();
        }
        const existingToken = await loadSecureToken();
        const legacy = await migrateLegacyPlaintextToken();
        const finalToken = existingToken || legacy.token;
        const resolvedDevId =
          get().deviceId || legacy.deviceId || resolveOrGenerateDeviceId(null);
        const patch: Partial<SettingsState> = { isHydrated: true, deviceId: resolvedDevId };
        if (finalToken) patch.apiToken = finalToken;
        if (legacy.migrationFailed) {
          patch.securePersistWarning =
            'تعذر نقل رمز المصادقة إلى المخزن الآمن للجهاز؛ يرجى إعادة التحقق من الربط.';
        }
        if (!get().serverUrl && legacy.serverUrl) patch.serverUrl = legacy.serverUrl;
        set(patch);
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
        serverFingerprint: state.serverFingerprint,
        dbEpoch: state.dbEpoch,
        scaleConfig: state.scaleConfig,
        themePreference: state.themePreference,
        themePreset: state.themePreset,
        hapticsEnabled: state.hapticsEnabled,
        scanSoundEnabled: state.scanSoundEnabled,
        soundProfile: state.soundProfile,
        soundVolume: state.soundVolume,
        skippedOnboarding: state.skippedOnboarding,
      }),
    }
  )
);

registerMobileAuthErrorSink({
  onRevoked: err => {
    useSettingsStore.getState().handleDeviceRevokedAuthError(err);
  },
  onAuthError: err => {
    useSettingsStore.getState().setAuthError(err);
  },
  onClearAuthError: () => {
    if (useSettingsStore.getState().authError) {
      useSettingsStore.getState().setAuthError(null);
    }
  },
});
