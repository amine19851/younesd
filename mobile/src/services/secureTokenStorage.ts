import * as SecureStore from 'expo-secure-store';

/**
 * Token storage abstraction for Mobile app backed by expo-secure-store.
 * Stores apiToken inside OS Keychain / Android Keystore (WHEN_UNLOCKED_THIS_DEVICE_ONLY)
 * instead of plaintext AsyncStorage JSON dumps, with an in-memory fallback when SecureStore
 * is unavailable (e.g., web runtime).
 */
export interface SecureStoreDriver {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const SECURE_TOKEN_KEY = 'superpos_mobile_api_token_v1';
const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

let memoryToken: string | null = null;
let customDriver: SecureStoreDriver | null = null;

async function isNativeSecureStoreReady(): Promise<boolean> {
  try {
    return typeof SecureStore.isAvailableAsync === 'function'
      ? await SecureStore.isAvailableAsync()
      : false;
  } catch {
    return false;
  }
}

const expoSecureStoreDriver: SecureStoreDriver = {
  getItemAsync: async key => {
    if (!(await isNativeSecureStoreReady())) return memoryToken;
    try {
      return await SecureStore.getItemAsync(key, SECURE_STORE_OPTIONS);
    } catch {
      try {
        await SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS);
      } catch {
        // ignore secondary keystore cleanup error
      }
      return memoryToken;
    }
  },
  setItemAsync: async (key, value) => {
    if (!(await isNativeSecureStoreReady())) return;
    try {
      await SecureStore.setItemAsync(key, value, SECURE_STORE_OPTIONS);
    } catch {
      // keep memoryToken active without crashing caller
    }
  },
  deleteItemAsync: async key => {
    if (!(await isNativeSecureStoreReady())) return;
    try {
      await SecureStore.deleteItemAsync(key, SECURE_STORE_OPTIONS);
    } catch {
      // ignore native keystore deletion error
    }
  },
};

function resolveDriver(): SecureStoreDriver {
  if (customDriver) return customDriver;
  const g = globalThis as { __SUPERPOS_SECURE_STORE__?: SecureStoreDriver };
  if (
    g.__SUPERPOS_SECURE_STORE__ &&
    typeof g.__SUPERPOS_SECURE_STORE__.getItemAsync === 'function' &&
    typeof g.__SUPERPOS_SECURE_STORE__.setItemAsync === 'function' &&
    typeof g.__SUPERPOS_SECURE_STORE__.deleteItemAsync === 'function'
  ) {
    return g.__SUPERPOS_SECURE_STORE__;
  }
  return expoSecureStoreDriver;
}

export function registerSecureStoreDriver(driver: SecureStoreDriver | null): void {
  customDriver = driver;
}

export async function saveSecureToken(token: string | null | undefined): Promise<void> {
  const clean = typeof token === 'string' && token.trim() ? token.trim() : null;
  memoryToken = clean;
  const driver = resolveDriver();
  if (clean) {
    await driver.setItemAsync(SECURE_TOKEN_KEY, clean);
  } else {
    await driver.deleteItemAsync(SECURE_TOKEN_KEY);
  }
}

export async function loadSecureToken(): Promise<string | null> {
  const driver = resolveDriver();
  const val = await driver.getItemAsync(SECURE_TOKEN_KEY);
  const clean = typeof val === 'string' && val.trim() ? val.trim() : null;
  memoryToken = clean;
  return clean;
}

export async function clearSecureToken(): Promise<void> {
  memoryToken = null;
  const driver = resolveDriver();
  await driver.deleteItemAsync(SECURE_TOKEN_KEY);
}
