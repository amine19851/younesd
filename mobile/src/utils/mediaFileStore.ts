const FILE_REF_PREFIX = 'file-ref://';
const MEDIA_SUBDIR = 'younespos_media/';

export interface MediaFileSystemLike {
  documentDirectory?: string | null;
  EncodingType?: { Base64?: string };
  makeDirectoryAsync?: (uri: string, options?: { intermediates?: boolean }) => Promise<void>;
  writeAsStringAsync?: (
    uri: string,
    contents: string,
    options?: { encoding?: string }
  ) => Promise<void>;
  readAsStringAsync?: (uri: string, options?: { encoding?: string }) => Promise<string>;
  deleteAsync?: (uri: string, options?: { idempotent?: boolean }) => Promise<void>;
  getInfoAsync?: (uri: string) => Promise<{ exists: boolean }>;
}

let cachedFs: MediaFileSystemLike | null | undefined;
let testFsOverride: MediaFileSystemLike | null | undefined;

export function registerMediaFileSystemForTests(fs: MediaFileSystemLike | null | undefined): void {
  testFsOverride = fs;
  if (fs === undefined) {
    cachedFs = undefined;
  }
}

async function getNativeFileSystem(): Promise<MediaFileSystemLike | null> {
  if (testFsOverride !== undefined) return testFsOverride;
  if (cachedFs !== undefined) return cachedFs;
  if (typeof process !== 'undefined' && process.env?.VITEST) {
    cachedFs = null;
    return null;
  }
  try {
    const mod = (await import('expo-file-system/legacy')) as unknown as MediaFileSystemLike;
    if (mod && typeof mod.documentDirectory === 'string' && mod.documentDirectory.length > 0) {
      cachedFs = mod;
      return mod;
    }
  } catch {
    // Non-native / Vitest environment
  }
  cachedFs = null;
  return null;
}

export function isExternalMediaFileRef(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(FILE_REF_PREFIX);
}

/**
 * Offloads a large Base64 image string (or `data:image/...;base64,...` URI) onto the device's
 * native filesystem (`documentDirectory/younespos_media/`) and returns a tiny `file-ref://...`
 * pointer (< 200 bytes) safe for SQLite CursorWindow and Zustand RAM.
 * Falls back transparently to the original string in headless Vitest / Web runtimes.
 */
export async function offloadBase64ToMediaFile(
  rawValue: string | null | undefined,
  fileId: string
): Promise<string | null> {
  if (!rawValue) return null;
  if (isExternalMediaFileRef(rawValue)) return rawValue;

  let dataUrlPrefix = '';
  let pureBase64 = rawValue;
  const commaIdx = rawValue.indexOf(';base64,');
  if (rawValue.startsWith('data:') && commaIdx > 0) {
    dataUrlPrefix = rawValue.slice(0, commaIdx + 8);
    pureBase64 = rawValue.slice(commaIdx + 8);
  }

  // Only offload payloads worth writing to disk (> 4 KB) — checked before any async tick
  if (pureBase64.length < 4_096) {
    return rawValue;
  }

  const fs = await getNativeFileSystem();
  if (!fs?.documentDirectory || !fs.writeAsStringAsync) {
    return rawValue;
  }

  try {
    const dirUri = `${fs.documentDirectory}${MEDIA_SUBDIR}`;
    if (fs.makeDirectoryAsync) {
      await fs.makeDirectoryAsync(dirUri, { intermediates: true }).catch(() => {});
    }
    const safeId = fileId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileUri = `${dirUri}${safeId}.b64`;
    const encoding = fs.EncodingType?.Base64;
    if (encoding) {
      await fs.writeAsStringAsync(fileUri, pureBase64, { encoding });
    } else {
      await fs.writeAsStringAsync(fileUri, pureBase64);
    }
    const encodedMeta = encodeURIComponent(dataUrlPrefix);
    return `${FILE_REF_PREFIX}${encodedMeta}|${fileUri}`;
  } catch {
    return rawValue;
  }
}

/**
 * Resolves a stored `image_base64` value: if it is a `file-ref://` pointer, reads the file
 * back from disk just-in-time for HTTP upload; otherwise returns the inline string directly.
 */
export async function resolveMediaPayloadBase64(
  storedValue: string | null | undefined
): Promise<string | null> {
  if (!storedValue) return null;
  if (!isExternalMediaFileRef(storedValue)) return storedValue;

  const rest = storedValue.slice(FILE_REF_PREFIX.length);
  const sepIdx = rest.indexOf('|');
  if (sepIdx < 0) return null;
  const prefix = decodeURIComponent(rest.slice(0, sepIdx));
  const fileUri = rest.slice(sepIdx + 1);

  const fs = await getNativeFileSystem();
  if (!fs?.readAsStringAsync) return null;

  try {
    const encoding = fs.EncodingType?.Base64;
    const base64 = encoding
      ? await fs.readAsStringAsync(fileUri, { encoding })
      : await fs.readAsStringAsync(fileUri);
    return `${prefix}${base64}`;
  } catch {
    return null;
  }
}

/**
 * Deletes an offloaded media file once its parent OCR draft or Ghost Item is synced/removed.
 */
export async function deleteOffloadedMediaFile(
  storedValue: string | null | undefined
): Promise<void> {
  if (!storedValue || !isExternalMediaFileRef(storedValue)) return;
  const rest = storedValue.slice(FILE_REF_PREFIX.length);
  const sepIdx = rest.indexOf('|');
  if (sepIdx < 0) return;
  const fileUri = rest.slice(sepIdx + 1);
  const fs = await getNativeFileSystem();
  if (!fs?.deleteAsync) return;
  await fs.deleteAsync(fileUri, { idempotent: true }).catch(() => {});
}
