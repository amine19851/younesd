import { getOutboxStats, wipeAllMobileSqliteData } from '../db';
import { useCatalogStore } from '../store/catalogStore';
import { useInventoryStore } from '../store/inventoryStore';
import { useOcrQueueStore } from '../store/ocrQueueStore';
import { useSettingsStore } from '../store/settingsStore';
import { showMobileToast } from '../store/outboxUiStore';

export type MobileEpochReconcileOutcome =
  | 'ignored'
  | 'initialized'
  | 'matched'
  | 'auto_purged'
  | 'quarantined';

async function countPendingLocalWork(): Promise<number> {
  const inv = useInventoryStore.getState();
  const pendingCounts = inv.scannedItems.filter(i => !i.isSynced && !i.deadLetterReason).length;
  const pendingGhosts = inv.ghostItems.filter(g => g.status === 'pending').length;
  const pendingOcr = useOcrQueueStore
    .getState()
    .pendingDrafts.filter(d => !d.permanentFailed).length;
  const stats = await getOutboxStats().catch(() => null);
  const outboxPending = stats?.pending ?? 0;
  return Math.max(pendingCounts + pendingGhosts, outboxPending) + pendingOcr;
}

/**
 * Purges all local mobile SQLite tables and Zustand stores cleanly for a new
 * server database epoch (post Go-Live Reset or fresh shop pairing).
 */
export async function purgeMobileLocalDataForEpoch(nextDbEpoch: string | null): Promise<void> {
  useCatalogStore.getState().cancelCatalogSync();
  await wipeAllMobileSqliteData().catch(() => false);
  useCatalogStore.getState().resetLocalCatalogState();
  useInventoryStore.getState().resetAllLocalInventoryState();
  useOcrQueueStore.getState().clearOcrQueue();

  useSettingsStore.getState().setSettings({
    dbEpoch: nextDbEpoch,
    epochMismatch: null,
  });
}

/**
 * Compares the server's `dbEpoch` with the phone's stored epoch.
 * - If identical -> clears any quarantine and returns `'matched'`.
 * - If first time -> stores it and returns `'initialized'`.
 * - If changed AND 0 pending items -> auto-purges stale catalog/caches immediately (`'auto_purged'`).
 * - If changed AND pending local items exist -> quarantines auto-push and surfaces an explicit
 *   Arabic confirmation banner (`'quarantined'`) so old test-phase scans NEVER contaminate a fresh shop DB.
 */
export async function reconcileMobileDbEpoch(
  serverDbEpoch: string | null | undefined
): Promise<MobileEpochReconcileOutcome> {
  const cleanServerEpoch = typeof serverDbEpoch === 'string' ? serverDbEpoch.trim() : '';
  if (!cleanServerEpoch) return 'ignored';

  const settings = useSettingsStore.getState();
  const storedEpoch = settings.dbEpoch?.trim() || null;

  if (!storedEpoch) {
    settings.setSettings({ dbEpoch: cleanServerEpoch, epochMismatch: null });
    return 'initialized';
  }

  if (storedEpoch === cleanServerEpoch) {
    if (settings.epochMismatch) {
      settings.setEpochMismatch(null);
    }
    return 'matched';
  }

  const pendingCount = await countPendingLocalWork();
  if (pendingCount === 0) {
    await purgeMobileLocalDataForEpoch(cleanServerEpoch);
    return 'auto_purged';
  }

  settings.setEpochMismatch({
    previousEpoch: storedEpoch,
    serverEpoch: cleanServerEpoch,
    pendingCount,
    detectedAt: Date.now(),
  });
  return 'quarantined';
}

/**
 * Executed when the user taps the Arabic confirmation button after a Desktop Go-Live Reset:
 * wipes all stale test-phase data on the phone and pulls the clean production catalog from scratch.
 */
export async function confirmAndPurgeForNewEpoch(): Promise<{
  ok: boolean;
  pulledCount: number;
  error?: string;
}> {
  const settings = useSettingsStore.getState();
  const nextEpoch = settings.epochMismatch?.serverEpoch ?? settings.dbEpoch ?? null;

  await purgeMobileLocalDataForEpoch(nextEpoch);

  const freshSettings = useSettingsStore.getState();
  const serverUrl = freshSettings.serverUrl?.trim();
  const apiToken = freshSettings.apiToken?.trim();
  const deviceId = freshSettings.deviceId || freshSettings.ensureUniqueDeviceId();

  if (!serverUrl || !apiToken) {
    showMobileToast({
      message: 'تم تطهير بيانات الهاتف بنجاح — أعد مسح رمز QR من الحاسوب للانطلاق.',
      tone: 'success',
    });
    return { ok: true, pulledCount: 0 };
  }

  const pullRes = await useCatalogStore
    .getState()
    .pullCatalog(serverUrl, apiToken, deviceId, { fullSync: true, restartFromZero: true })
    .catch(() => ({ success: false, count: 0, error: 'تعذر سحب الكتالوج الجديد الآن' }));

  if (pullRes.success) {
    showMobileToast({
      message: `تم تطهير الهاتف وسحب الكتالوج النظيف (${pullRes.count} صنف) بنجاح.`,
      tone: 'success',
    });
    return { ok: true, pulledCount: pullRes.count };
  }

  showMobileToast({
    message: pullRes.error || 'تم تطهير الهاتف، لكن تعذر سحب الكتالوج الآن — أعد المحاولة لاحقاً.',
    tone: 'warning',
  });
  return { ok: false, pulledCount: 0, error: pullRes.error };
}
