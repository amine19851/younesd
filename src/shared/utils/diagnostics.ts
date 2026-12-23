import { db } from '../../db/database';

const getErrorMessage = (reason: unknown): string => {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === 'string') return reason;
  try {
    return JSON.stringify(reason);
  } catch {
    return String(reason);
  }
};

export async function logDiagnostic(
  level: 'error' | 'warn' | 'net',
  message: string,
  meta?: unknown
) {
  try {
    await db.diagnostics_log.add({
      ts: Date.now(),
      level,
      message: String(message).slice(0, 500),
      meta: meta ? JSON.stringify(meta).slice(0, 2000) : undefined,
    });
    // keep only the last 500
    const count = await db.diagnostics_log.count();
    if (count > 500) {
      const old = await db.diagnostics_log
        .orderBy('ts')
        .limit(count - 500)
        .primaryKeys();
      await db.diagnostics_log.bulkDelete(old);
    }
  } catch {
    /* never throw from the logger */
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('error', (e: ErrorEvent) =>
    logDiagnostic('error', e.message, { src: e.filename, line: e.lineno })
  );
  window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) =>
    logDiagnostic('error', `unhandledrejection: ${getErrorMessage(e.reason)}`)
  );
}

export async function getRecentDiagnostics() {
  try {
    return await db.diagnostics_log.orderBy('ts').reverse().toArray();
  } catch {
    return [];
  }
}

export async function exportDiagnostics() {
  const rows = await getRecentDiagnostics();
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `superpos-diagnostics-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}
