export function isStaleMobileCountError(err: unknown): err is { message?: string } {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; payload?: { code?: unknown } | null };
  return e.status === 409 && e.payload?.code === 'STALE_MOBILE_COUNT';
}

export function computeProductStatus(totalStock: number, minStock?: number): string {
  const threshold = minStock != null && minStock > 0 ? minStock : 10;
  return totalStock <= 0 ? 'out' : totalStock <= threshold ? 'low' : 'good';
}

export function formatDzdFromCents(cents: number): string {
  const dinars = cents / 100;
  return `${dinars.toLocaleString('en-US', { maximumFractionDigits: 2 })} دج`;
}

export function generateDefaultDeviceId(): string {
  const bytes = new Uint8Array(3);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `device-expo-${hex}`;
  }
  return `device-expo-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
}

export function formatCountdown(secondsRemaining: number): string {
  const clamped = Math.max(0, Math.floor(secondsRemaining));
  const mins = String(Math.floor(clamped / 60)).padStart(2, '0');
  const secs = String(clamped % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}
