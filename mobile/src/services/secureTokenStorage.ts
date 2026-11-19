/**
 * Token storage abstraction for Mobile app.
 * Prevents writing apiToken in plaintext Zustand AsyncStorage JSON dumps.
 * Native builds with expo-secure-store expose OS Keychain/Keystore via __SUPERPOS_SECURE_STORE__;
 * otherwise falls back to process-memory storage so plaintext AsyncStorage never holds bearer secrets.
 */
export interface SecureStoreDriver {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const TOKEN_KEY = 'superpos_mobile_api_token_v1';
let memoryToken: string | null = null;
let customDriver: SecureStoreDriver | null = null;

function resolveDriver(): SecureStoreDriver | null {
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
  return null;
}

export function registerSecureStoreDriver(driver: SecureStoreDriver | null): void {
  customDriver = driver;
}

export async function saveSecureToken(token: string | null | undefined): Promise<void> {
  const clean = typeof token === 'string' && token.trim() ? token.trim() : null;
  memoryToken = clean;
  const driver = resolveDriver();
  if (!driver) return;
  if (clean) {
    await driver.setItemAsync(TOKEN_KEY, clean);
  } else {
    await driver.deleteItemAsync(TOKEN_KEY);
  }
}

export async function loadSecureToken(): Promise<string | null> {
  const driver = resolveDriver();
  if (driver) {
    const val = await driver.getItemAsync(TOKEN_KEY);
    memoryToken = val;
    return val;
  }
  return memoryToken;
}

export async function clearSecureToken(): Promise<void> {
  memoryToken = null;
  const driver = resolveDriver();
  if (driver) {
    await driver.deleteItemAsync(TOKEN_KEY);
  }
}
