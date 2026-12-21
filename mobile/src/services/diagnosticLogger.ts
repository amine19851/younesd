import AsyncStorage from '@react-native-async-storage/async-storage';

export type DiagnosticLevel = 'info' | 'warn' | 'error' | 'fatal';

export interface DiagnosticLogEntry {
  id: string;
  at: string;
  level: DiagnosticLevel;
  source: string;
  message: string;
  stack?: string;
}

export const DIAGNOSTIC_LOG_STORAGE_KEY = 'younespos_mobile_diag_log_v1';
export const BOOT_SENTINEL_STORAGE_KEY = 'younespos_mobile_boot_sentinel_v1';
export const MAX_DIAGNOSTIC_ENTRIES = 50;

let entriesCache: DiagnosticLogEntry[] = [];
let hydrated = false;
let persistChain: Promise<void> = Promise.resolve();

function sanitizeText(value: unknown, maxLen: number): string {
  const raw =
    value instanceof Error
      ? value.message
      : typeof value === 'string'
        ? value
        : value === undefined || value === null
          ? ''
          : String(value);
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function schedulePersist(): void {
  const snapshot = entriesCache.slice(0, MAX_DIAGNOSTIC_ENTRIES);
  persistChain = persistChain
    .then(async () => {
      await AsyncStorage.setItem(DIAGNOSTIC_LOG_STORAGE_KEY, JSON.stringify(snapshot));
    })
    .catch(() => {
      // Never allow diagnostic persistence failures to cascade
    });
}

export function recordDiagnosticEvent(input: {
  level: DiagnosticLevel;
  source: string;
  message: unknown;
  stack?: unknown;
}): DiagnosticLogEntry {
  const entry: DiagnosticLogEntry = {
    id: `diag-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    at: new Date().toISOString(),
    level: input.level,
    source: sanitizeText(input.source, 64) || 'app',
    message: sanitizeText(input.message, 320) || 'خطأ غير محدد',
    ...(input.stack ? { stack: sanitizeText(input.stack, 480) } : {}),
  };

  entriesCache = [entry, ...entriesCache].slice(0, MAX_DIAGNOSTIC_ENTRIES);
  schedulePersist();
  return entry;
}

export function getDiagnosticEntries(): DiagnosticLogEntry[] {
  return [...entriesCache];
}

export async function loadDiagnosticEntries(): Promise<DiagnosticLogEntry[]> {
  if (hydrated) {
    return getDiagnosticEntries();
  }
  try {
    const raw = await AsyncStorage.getItem(DIAGNOSTIC_LOG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const stored = parsed.filter(
          (item): item is DiagnosticLogEntry =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as DiagnosticLogEntry).id === 'string' &&
            typeof (item as DiagnosticLogEntry).message === 'string'
        );
        // Merge any early in-memory entries captured before hydration finished
        const seen = new Set(entriesCache.map(e => e.id));
        const merged = [...entriesCache];
        for (const row of stored) {
          if (!seen.has(row.id)) {
            seen.add(row.id);
            merged.push(row);
          }
        }
        entriesCache = merged.slice(0, MAX_DIAGNOSTIC_ENTRIES);
      }
    }
  } catch {
    // ignore corrupt diagnostic log
  } finally {
    hydrated = true;
  }
  return getDiagnosticEntries();
}

export async function clearDiagnosticEntries(): Promise<void> {
  entriesCache = [];
  hydrated = true;
  try {
    await AsyncStorage.removeItem(DIAGNOSTIC_LOG_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function resetDiagnosticLoggerForTests(): void {
  entriesCache = [];
  hydrated = false;
  persistChain = Promise.resolve();
}

/**
 * Boot Crash Sentinel: detects if the previous Android process was terminated abruptly
 * (e.g. native OOM/LMKD kill or fatal crash) before clean background/shutdown, and records
 * a blackbox entry so field diagnostics are never blind.
 */
export async function checkAndArmBootSentinel(meta?: {
  version?: string;
  buildCode?: number;
}): Promise<{ previousUnexpectedExit: boolean }> {
  let previousUnexpectedExit = false;
  try {
    const prevRaw = await AsyncStorage.getItem(BOOT_SENTINEL_STORAGE_KEY);
    if (prevRaw) {
      const prev = JSON.parse(prevRaw) as { active?: boolean; startedAt?: string };
      if (prev?.active === true) {
        previousUnexpectedExit = true;
        recordDiagnosticEvent({
          level: 'warn',
          source: 'boot-sentinel',
          message: `إغلاق غير متوقع للجلسة السابقة (بدأت ${prev.startedAt || 'غير معروف'})`,
        });
      }
    }
    await AsyncStorage.setItem(
      BOOT_SENTINEL_STORAGE_KEY,
      JSON.stringify({
        active: true,
        startedAt: new Date().toISOString(),
        version: meta?.version ?? '1.3.3',
        buildCode: meta?.buildCode ?? 8,
      })
    );
  } catch {
    // non-fatal
  }
  return { previousUnexpectedExit };
}

export async function disarmBootSentinel(): Promise<void> {
  try {
    await AsyncStorage.setItem(
      BOOT_SENTINEL_STORAGE_KEY,
      JSON.stringify({ active: false, closedAt: new Date().toISOString() })
    );
  } catch {
    // ignore
  }
}

export function formatDiagnosticReport(meta?: {
  appVersion?: string;
  buildCode?: number;
  catalogCount?: number;
  serverFingerprint?: string | null;
}): string {
  const lines: string[] = [
    `YounesPOS Mobile Diagnostics — v${meta?.appVersion ?? '1.3.3'} (Build ${meta?.buildCode ?? 8})`,
    `Catalog: ${meta?.catalogCount ?? 0} | Fingerprint: ${meta?.serverFingerprint ?? 'none'}`,
    `Generated: ${new Date().toISOString()}`,
    '---',
  ];
  const entries = getDiagnosticEntries();
  if (entries.length === 0) {
    lines.push('No recorded errors or warnings.');
  } else {
    for (const e of entries) {
      lines.push(`[${e.at}] [${e.level.toUpperCase()}] (${e.source}) ${e.message}`);
      if (e.stack) lines.push(`  stack: ${e.stack}`);
    }
  }
  return lines.join('\n');
}
