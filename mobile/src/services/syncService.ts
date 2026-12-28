import { useInventoryStore, type ScannedItem } from '../store/inventoryStore';
import { useOcrQueueStore } from '../store/ocrQueueStore';
import { useSettingsStore, type MobileScaleConfig } from '../store/settingsStore';
import { showMobileToast } from '../store/outboxUiStore';
import { fetchJsonWithTimeout } from '../utils/fetchWithTimeout';
import { resolveMediaPayloadBase64 } from '../utils/mediaFileStore';
import { buildMobileAuthHeaders } from './mobileAuthHeaders';
import { discoverMovedLanServer, type LanDiscoveryResult } from './lanDiscovery';
import {
  clearMobileAuthFailure,
  handleMobileAuthHttpFailure,
  resolveOrGenerateDeviceId,
} from './mobileAuthGuard';
import { reconcileMobileDbEpoch } from './mobileEpochGuard';
import { isMobileDatabaseDriverRegistered } from '../db/sqliteDriver';
import {
  getRetryBlockedOutboxIds,
  listPendingOutboxBatch,
  markOutboxEventDeadLetter,
  markOutboxEventsRetryDetailed,
  markOutboxEventsSynced,
  saveExpiringBatchesCacheSqlite,
  loadExpiringBatchesCacheSqlite,
  savePoCacheSqlite,
  loadPoCacheSqlite,
  type OutboxEntityType,
  type OutboxEventRecord,
  type MobileExpiringBatchCache,
  type MobilePurchaseOrderCache,
} from '../db';

export type LiveScanResult = {
  ok: boolean;
  found?: boolean;
  productName?: string;
  authCode?: string;
  message: string;
};

export type PushSyncResult = {
  ok: boolean;
  syncedCount: number;
  deadLetterCount?: number;
  authCode?: string;
  error?: string;
};

export type PhoneOcrExtractedLine = {
  name: string;
  quantity?: number;
  unitPrice?: number;
  matchType?: 'alias' | 'exact' | 'fuzzy' | 'new';
};

export type PhoneOcrResult = {
  ok: boolean;
  draftId?: number;
  supplierName?: string;
  productCount?: number;
  productsPreview?: PhoneOcrExtractedLine[];
  duplicateInvoiceWarning?: string;
  itemsSumMismatch?: boolean;
  networkFailure?: boolean;
  permanentClientError?: boolean;
  authCode?: string;
  message: string;
};

export type VerifyConnectionResult = {
  ok: boolean;
  verified: boolean;
  status?: number;
  deviceName?: string;
  serverFingerprint?: string;
  dbEpoch?: string;
  authCode?: string;
  message: string;
};

export type ExchangePairingResult = {
  ok: boolean;
  deviceId?: string;
  deviceName?: string;
  token?: string;
  serverFingerprint?: string;
  dbEpoch?: string;
  code?: string;
  message: string;
};

export const MOBILE_PUSH_BATCH_SIZE = 500;
const NON_COUNT_OUTBOX_ENTITY_TYPES: OutboxEntityType[] = [
  'audit_session',
  'ghost_item',
  'receiving',
  'transfer',
  'product_edit',
];

export type PushSyncOptions = {
  ignoreBackoff?: boolean;
  autoDiscoverLan?: boolean;
};

let activePushPromise: Promise<PushSyncResult> | null = null;
let rerunRequested = false;
let rerunIgnoreBackoff = false;
let rerunDeferredPromise: Promise<PushSyncResult> | null = null;
let rerunDeferredResolve: ((res: PushSyncResult) => void) | null = null;

function isPermanentClientHttpError(status: number): boolean {
  return (
    status >= 400 &&
    status < 500 &&
    status !== 401 &&
    status !== 403 &&
    status !== 408 &&
    status !== 429
  );
}

async function pushOutboxBatchWithPoisonIsolation(params: {
  apiUrl: string;
  apiToken: string;
  deviceId: string;
  events: OutboxEventRecord[];
  initialSynced: number;
  initialDeadLettered: number;
}): Promise<{
  ok: boolean;
  syncedCount: number;
  deadLetterCount: number;
  syncedEventIds: string[];
  syncedGhostIds: string[];
  authCode?: string;
  error?: string;
}> {
  let totalSynced = params.initialSynced;
  let totalDeadLettered = params.initialDeadLettered;
  const syncedEventIds: string[] = [];
  const syncedGhostIds: string[] = [];

  for (let offset = 0; offset < params.events.length; offset += MOBILE_PUSH_BATCH_SIZE) {
    let pendingBatch = params.events.slice(offset, offset + MOBILE_PUSH_BATCH_SIZE);
    let maxIsolations = pendingBatch.length;

    while (pendingBatch.length > 0) {
      let response: Response;
      let body: {
        code?: string;
        error?: string;
        index?: number;
        dbEpoch?: string;
      } | null = null;
      try {
        const res = await fetchJsonWithTimeout<{
          code?: string;
          error?: string;
          index?: number;
          dbEpoch?: string;
        }>(params.apiUrl, {
          method: 'POST',
          headers: buildMobileAuthHeaders({
            apiToken: params.apiToken,
            deviceId: params.deviceId,
          }),
          body: JSON.stringify({
            device_id: params.deviceId,
            events: pendingBatch.map(ev => {
              let parsedPayload: Record<string, unknown> = {};
              try {
                parsedPayload = JSON.parse(ev.payload_json) as Record<string, unknown>;
              } catch {
                parsedPayload = {};
              }
              return {
                event_id: ev.event_id,
                entity_type: ev.entity_type,
                entity_id: ev.entity_id,
                action: ev.action,
                payload: parsedPayload,
                created_at: ev.created_at,
              };
            }),
          }),
        });
        response = res.response;
        body = res.data;
      } catch (netErr) {
        const errMsg =
          netErr instanceof Error ? netErr.message : 'تعذر الاتصال بالخادم أثناء مزامنة المهام المعلقة';
        const retryRes = await markOutboxEventsRetryDetailed(
          pendingBatch.map(ev => ev.event_id),
          errMsg
        ).catch(() => ({ ok: false, deadLetteredIds: [] as string[] }));
        for (const dlId of retryRes.deadLetteredIds) {
          const ghostEv = pendingBatch.find(ev => ev.event_id === dlId && ev.entity_type === 'ghost_item');
          if (ghostEv) {
            useInventoryStore.getState().markGhostItemFailed(dlId, errMsg);
          }
        }
        totalDeadLettered += retryRes.deadLetteredIds.length;
        return {
          ok: false,
          syncedCount: totalSynced,
          deadLetterCount: totalDeadLettered,
          syncedEventIds,
          syncedGhostIds,
          error: errMsg,
        };
      }

      if (!response.ok) {
        const errBody = body;

        if (
          response.status === 400 &&
          errBody?.code === 'INVALID_EVENT_PAYLOAD' &&
          typeof errBody.index === 'number' &&
          Number.isInteger(errBody.index) &&
          errBody.index >= 0 &&
          errBody.index < pendingBatch.length &&
          maxIsolations > 0
        ) {
          const badEv = pendingBatch[errBody.index];
          const reason = errBody.error || 'بيانات الحدث غير صالحة (INVALID_EVENT_PAYLOAD)';
          if (badEv) {
            await markOutboxEventDeadLetter(badEv.event_id, reason).catch(() => {});
            if (badEv.entity_type === 'ghost_item') {
              useInventoryStore.getState().markGhostItemFailed(badEv.event_id, reason);
            }
            totalDeadLettered += 1;
          }
          pendingBatch = pendingBatch.filter((_, idx) => idx !== errBody.index);
          maxIsolations -= 1;
          continue;
        }

        const authFail = handleMobileAuthHttpFailure(response.status, errBody);
        const errMsg = authFail.handled
          ? authFail.message
          : `فشل مزامنة عمليات المستودع والجلسات (HTTP ${response.status})`;
        const retryRes = await markOutboxEventsRetryDetailed(
          pendingBatch.map(ev => ev.event_id),
          errMsg,
          Date.now(),
          { isPermanentClientError: isPermanentClientHttpError(response.status) }
        ).catch(() => ({ ok: false, deadLetteredIds: [] as string[] }));
        for (const dlId of retryRes.deadLetteredIds) {
          const ghostEv = pendingBatch.find(ev => ev.event_id === dlId && ev.entity_type === 'ghost_item');
          if (ghostEv) {
            useInventoryStore.getState().markGhostItemFailed(dlId, errMsg);
          }
        }
        totalDeadLettered += retryRes.deadLetteredIds.length;
        return {
          ok: false,
          syncedCount: totalSynced,
          deadLetterCount: totalDeadLettered,
          syncedEventIds,
          syncedGhostIds,
          ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
          error: errMsg,
        };
      }

      clearMobileAuthFailure();
      const batchIds = pendingBatch.map(ev => ev.event_id);
      await markOutboxEventsSynced(batchIds).catch(() => {});
      syncedEventIds.push(...batchIds);
      for (const ev of pendingBatch) {
        if (ev.entity_type === 'ghost_item') {
          syncedGhostIds.push(ev.event_id);
        }
      }
      totalSynced += pendingBatch.length;
      if (body?.dbEpoch) {
        await reconcileMobileDbEpoch(body.dbEpoch).catch(() => 'ignored');
      }
      break;
    }
  }

  return {
    ok: true,
    syncedCount: totalSynced,
    deadLetterCount: totalDeadLettered,
    syncedEventIds,
    syncedGhostIds,
  };
}

async function executeSinglePushAttempt(options?: {
  ignoreBackoff?: boolean;
}): Promise<PushSyncResult & { networkFailure?: boolean; attemptedUrl?: string; activeDeviceId?: string; apiToken?: string }> {
    const settings = useSettingsStore.getState();
    if (settings.epochMismatch) {
      return {
        ok: false,
        syncedCount: 0,
        authCode: 'EPOCH_MISMATCH_QUARANTINED',
        error:
          'تم تصفير قاعدة بيانات الحاسوب للانطلاق — يرجى تأكيد تطهير بيانات التجربة القديمة من الشريط العلوي أولاً.',
      };
    }

    const serverUrl = settings.serverUrl?.trim();
    const apiToken = settings.apiToken?.trim();
    if (!serverUrl || !apiToken) {
      console.warn('Sync failed: Server URL or API Token is not configured.');
      return {
        ok: false,
        syncedCount: 0,
        error: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.',
      };
    }

    const activeDeviceId = settings.deviceId || settings.ensureUniqueDeviceId();
    const API_URL = serverUrl.replace(/\/+$/, '') + '/api/mobile/push';
    const retryState = isMobileDatabaseDriverRegistered()
      ? await getRetryBlockedOutboxIds(Date.now(), {
          ignoreBackoff: options?.ignoreBackoff,
        }).catch(() => ({ backoffIds: new Set<string>(), deadLetterIds: new Map<string, string>() }))
      : { backoffIds: new Set<string>(), deadLetterIds: new Map<string, string>() };
    const initialSnapshot = useInventoryStore
      .getState()
      .scannedItems.filter(
        item =>
          !item.isSynced &&
          !item.deadLetterReason &&
          !retryState.backoffIds.has(item.id) &&
          !retryState.deadLetterIds.has(item.id)
      )
      .map(item => ({ ...item }));

    let totalSynced = 0;
    let totalDeadLettered = 0;
    let inFlightBatchIds: string[] = [];
    try {
      for (let offset = 0; offset < initialSnapshot.length; offset += MOBILE_PUSH_BATCH_SIZE) {
        let pendingBatch: ScannedItem[] = initialSnapshot.slice(
          offset,
          offset + MOBILE_PUSH_BATCH_SIZE
        );
        let maxIsolations = pendingBatch.length;

        while (pendingBatch.length > 0) {
          inFlightBatchIds = pendingBatch.map(i => i.id);
          const { response, data: resBody } = await fetchJsonWithTimeout<{
            code?: string;
            error?: string;
            index?: number;
            dbEpoch?: string;
          }>(API_URL, {
            method: 'POST',
            headers: buildMobileAuthHeaders({ apiToken, deviceId: activeDeviceId }),
            body: JSON.stringify({
              device_id: activeDeviceId,
              events: pendingBatch.map(item => ({
                event_id: item.id,
                entity_type: 'inventory_count',
                entity_id: item.barcode,
                action: 'INSERT',
                payload: {
                  counted: item.quantity,
                  ...(item.sessionId ? { sessionId: item.sessionId } : {}),
                  ...(item.location ? { location: item.location } : {}),
                  ...(item.supersedesEventId ? { supersedesEventId: item.supersedesEventId } : {}),
                  ...(item.rawBarcode ? { rawBarcode: item.rawBarcode } : {}),
                  ...(item.unitResolved !== undefined ? { unitResolved: item.unitResolved } : {}),
                  ...(item.packLabel ? { packLabel: item.packLabel } : {}),
                  ...(item.note ? { note: item.note } : {}),
                },
                created_at:
                  item.timestamp && Number.isFinite(Date.parse(item.timestamp))
                    ? Math.floor(Date.parse(item.timestamp) / 1000)
                    : Math.floor(Date.now() / 1000),
              })),
            }),
          });

          if (!response.ok) {
            const errBody = resBody;

            // Isolate a single poison-pill event rejected with HTTP 400 INVALID_EVENT_PAYLOAD
            // so the remaining healthy events in the batch still sync cleanly.
            if (
              response.status === 400 &&
              errBody?.code === 'INVALID_EVENT_PAYLOAD' &&
              typeof errBody.index === 'number' &&
              Number.isInteger(errBody.index) &&
              errBody.index >= 0 &&
              errBody.index < pendingBatch.length &&
              maxIsolations > 0
            ) {
              const badItem = pendingBatch[errBody.index];
              const reason = errBody.error || 'بيانات الحدث غير صالحة (INVALID_EVENT_PAYLOAD)';
              if (badItem) {
                useInventoryStore.getState().markItemDeadLetter(badItem.id, reason);
                await markOutboxEventDeadLetter(badItem.id, reason).catch(() => {});
                totalDeadLettered += 1;
              }
              pendingBatch = pendingBatch.filter((_, idx) => idx !== errBody.index);
              maxIsolations -= 1;
              continue;
            }

            const authFail = handleMobileAuthHttpFailure(response.status, errBody);
            const errMsg = authFail.handled
              ? authFail.message
              : `فشل الخادم في قبول المزامنة (HTTP ${response.status})`;
            const retryRes = await markOutboxEventsRetryDetailed(
              inFlightBatchIds,
              errMsg,
              Date.now(),
              {
                isPermanentClientError: isPermanentClientHttpError(response.status),
              }
            ).catch(() => ({ ok: false, deadLetteredIds: [] as string[] }));
            for (const dlId of retryRes.deadLetteredIds) {
              useInventoryStore.getState().markItemDeadLetter(dlId, errMsg);
            }
            totalDeadLettered += retryRes.deadLetteredIds.length;
            inFlightBatchIds = [];
            console.error('Sync failed with status:', response.status);
            return {
              ok: false,
              syncedCount: totalSynced,
              ...(totalDeadLettered > 0 ? { deadLetterCount: totalDeadLettered } : {}),
              ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
              error: errMsg,
            };
          }

          clearMobileAuthFailure();
          useInventoryStore
            .getState()
            .markSnapshotSynced(
              pendingBatch.map(item => ({ id: item.id, quantity: item.quantity }))
            );
          await markOutboxEventsSynced(inFlightBatchIds).catch(() => {});
          inFlightBatchIds = [];
          totalSynced += pendingBatch.length;
          if (resBody?.dbEpoch) {
            const epochOutcome = await reconcileMobileDbEpoch(resBody.dbEpoch).catch(
              () => 'ignored'
            );
            if (epochOutcome === 'quarantined') {
              return {
                ok: false,
                syncedCount: totalSynced,
                authCode: 'EPOCH_MISMATCH_QUARANTINED',
                error:
                  'تم اكتشاف تصفير قاعدة بيانات الحاسوب للانطلاق — تم إيقاف الرفع تلقائياً لحماية البيانات.',
              };
            }
          }
          break;
        }
      }

      const pendingImageGhosts = (useInventoryStore.getState().ghostItems ?? []).filter(
        g =>
          g.status === 'pending' &&
          Boolean(g.imageBase64) &&
          !retryState.backoffIds.has(g.id) &&
          !retryState.deadLetterIds.has(g.id)
      );
      const imageGhostIds = new Set(pendingImageGhosts.map(g => g.id));

      const outboxPending = await listPendingOutboxBatch(500, Date.now(), {
        ignoreBackoff: options?.ignoreBackoff,
        entityTypes: NON_COUNT_OUTBOX_ENTITY_TYPES,
      }).catch(() => []);
      const nonCountEvents = outboxPending.filter(ev => {
        if (ev.entity_type === 'ghost_item' && imageGhostIds.has(ev.event_id)) {
          // Image ghosts are sent once to /api/ghost-items below (avoid duplicate push + ghost upload)
          return false;
        }
        return (
          ev.entity_type === 'audit_session' ||
          ev.entity_type === 'ghost_item' ||
          ev.entity_type === 'receiving' ||
          ev.entity_type === 'transfer' ||
          ev.entity_type === 'product_edit'
        );
      });

      if (
        initialSnapshot.length === 0 &&
        nonCountEvents.length === 0 &&
        pendingImageGhosts.length === 0
      ) {
        return { ok: true, syncedCount: 0, deadLetterCount: 0 };
      }

      if (nonCountEvents.length > 0) {
        const outboxRes = await pushOutboxBatchWithPoisonIsolation({
          apiUrl: API_URL,
          apiToken,
          deviceId: activeDeviceId,
          events: nonCountEvents,
          initialSynced: totalSynced,
          initialDeadLettered: totalDeadLettered,
        });
        totalSynced = outboxRes.syncedCount;
        totalDeadLettered = outboxRes.deadLetterCount;
        if (outboxRes.syncedGhostIds.length > 0) {
          useInventoryStore.getState().markGhostItemsSynced(outboxRes.syncedGhostIds);
        }
        if (!outboxRes.ok) {
          return {
            ok: false,
            syncedCount: totalSynced,
            ...(totalDeadLettered > 0 ? { deadLetterCount: totalDeadLettered } : {}),
            ...(outboxRes.authCode ? { authCode: outboxRes.authCode } : {}),
            error: outboxRes.error,
          };
        }
      }

      if (pendingImageGhosts.length > 0) {
        const ghostEndpoint = serverUrl.replace(/\/+$/, '') + '/api/ghost-items';
        const syncedImageGhostIds: string[] = [];
        for (const ghost of pendingImageGhosts) {
          try {
            const resolvedGhostImage = await resolveMediaPayloadBase64(ghost.imageBase64);
            const { response: gRes, data: gErr } = await fetchJsonWithTimeout<{
              code?: string;
              error?: string;
            }>(
              ghostEndpoint,
              {
                method: 'POST',
                headers: {
                  ...buildMobileAuthHeaders({ apiToken, deviceId: activeDeviceId }),
                  'x-idempotency-key': ghost.id,
                },
                body: JSON.stringify({
                  event_id: ghost.id,
                  device_id: activeDeviceId,
                  barcode: ghost.barcode,
                  sessionId: ghost.sessionId ?? null,
                  suggestedName: ghost.suggestedName ?? null,
                  suggestedPriceCents: ghost.suggestedPriceCents ?? null,
                  countedQuantity: ghost.countedQuantity ?? null,
                  imageBase64: resolvedGhostImage ?? ghost.imageBase64,
                  notes: ghost.notes ?? null,
                }),
              },
              15_000
            );
            if (gRes.ok) {
              syncedImageGhostIds.push(ghost.id);
              totalSynced += 1;
            } else {
              handleMobileAuthHttpFailure(gRes.status, gErr);
              const ghostReason = gErr?.error || `HTTP ${gRes.status}`;
              const retryRes = await markOutboxEventsRetryDetailed(
                [ghost.id],
                ghostReason,
                Date.now(),
                { isPermanentClientError: isPermanentClientHttpError(gRes.status) }
              ).catch(() => ({ ok: false, deadLetteredIds: [] as string[] }));
              for (const dlId of retryRes.deadLetteredIds) {
                useInventoryStore.getState().markGhostItemFailed(dlId, ghostReason);
                totalDeadLettered += 1;
              }
            }
          } catch (ghostErr) {
            const ghostMsg =
              ghostErr instanceof Error ? ghostErr.message : 'تعذر رفع صورة الصنف المجهول';
            const retryRes = await markOutboxEventsRetryDetailed([ghost.id], ghostMsg).catch(
              () => ({ ok: false, deadLetteredIds: [] as string[] })
            );
            for (const dlId of retryRes.deadLetteredIds) {
              useInventoryStore.getState().markGhostItemFailed(dlId, ghostMsg);
              totalDeadLettered += 1;
            }
          }
        }
        if (syncedImageGhostIds.length > 0) {
          await markOutboxEventsSynced(syncedImageGhostIds).catch(() => {});
          useInventoryStore.getState().markGhostItemsSynced(syncedImageGhostIds);
        }
      }

      console.log('Synced successfully!');
      return {
        ok: true,
        syncedCount: totalSynced,
        ...(totalDeadLettered > 0 ? { deadLetterCount: totalDeadLettered } : {}),
      };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'تعذر الاتصال بالخادم أثناء المزامنة';
      if (inFlightBatchIds.length > 0) {
        const retryRes = await markOutboxEventsRetryDetailed(inFlightBatchIds, errMsg).catch(
          () => ({ ok: false, deadLetteredIds: [] as string[] })
        );
        for (const dlId of retryRes.deadLetteredIds) {
          useInventoryStore.getState().markItemDeadLetter(dlId, errMsg);
        }
        totalDeadLettered += retryRes.deadLetteredIds.length;
      }
      console.error('Sync failed:', error);
      return {
        ok: false,
        networkFailure: true,
        attemptedUrl: serverUrl,
        activeDeviceId,
        apiToken,
        syncedCount: totalSynced,
        ...(totalDeadLettered > 0 ? { deadLetterCount: totalDeadLettered } : {}),
        error: errMsg,
      };
    }
}

export const pushUnsyncedItems = async (options?: PushSyncOptions): Promise<PushSyncResult> => {
  if (activePushPromise) {
    rerunRequested = true;
    if (options?.ignoreBackoff) {
      rerunIgnoreBackoff = true;
    }
    if (!rerunDeferredPromise) {
      rerunDeferredPromise = new Promise<PushSyncResult>(resolve => {
        rerunDeferredResolve = resolve;
      });
    }
    return rerunDeferredPromise;
  }

  activePushPromise = (async (): Promise<PushSyncResult> => {
    const first = await executeSinglePushAttempt({ ignoreBackoff: options?.ignoreBackoff });
    if (!first.ok && first.networkFailure && options?.autoDiscoverLan && first.attemptedUrl && first.apiToken && first.activeDeviceId) {
      const discovery: LanDiscoveryResult = await discoverMovedLanServer({
        previousServerUrl: first.attemptedUrl,
        apiToken: first.apiToken,
        deviceId: first.activeDeviceId,
      }).catch((): LanDiscoveryResult => ({ found: false, probedCount: 0 }));
      if (discovery.found && discovery.serverUrl) {
        showMobileToast({
          message: `تم اكتشاف عنوان الحاسوب الجديد (${discovery.serverUrl}) تلقائياً — جاري الاستئناف`,
          tone: 'info',
        });
        const retry = await executeSinglePushAttempt({ ignoreBackoff: true });
        return {
          ok: retry.ok,
          syncedCount: retry.syncedCount,
          ...(retry.deadLetterCount ? { deadLetterCount: retry.deadLetterCount } : {}),
          ...(retry.authCode ? { authCode: retry.authCode } : {}),
          ...(retry.error ? { error: retry.error } : {}),
        };
      }
    }
    return {
      ok: first.ok,
      syncedCount: first.syncedCount,
      ...(first.deadLetterCount ? { deadLetterCount: first.deadLetterCount } : {}),
      ...(first.authCode ? { authCode: first.authCode } : {}),
      ...(first.error ? { error: first.error } : {}),
    };
  })();

  try {
    return await activePushPromise;
  } finally {
    activePushPromise = null;
    if (rerunRequested) {
      const followIgnore = rerunIgnoreBackoff;
      const resolveWaiting = rerunDeferredResolve;
      rerunRequested = false;
      rerunIgnoreBackoff = false;
      rerunDeferredPromise = null;
      rerunDeferredResolve = null;
      void pushUnsyncedItems({ ignoreBackoff: followIgnore }).then(
        res => resolveWaiting?.(res),
        err =>
          resolveWaiting?.({
            ok: false,
            syncedCount: 0,
            error: err instanceof Error ? err.message : 'تعذر إعادة تشغيل المزامنة',
          })
      );
    }
  }
};

export const verifyDeviceConnection = async (params?: {
  serverUrl?: string;
  apiToken?: string;
  deviceId?: string;
}): Promise<VerifyConnectionResult> => {
  const settings = useSettingsStore.getState();
  const targetUrl = (params?.serverUrl ?? settings.serverUrl ?? '').trim().replace(/\/+$/, '');
  const targetToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const targetDevId = (params?.deviceId ?? settings.deviceId ?? '').trim();

  if (!targetUrl) {
    return { ok: false, verified: false, message: 'يرجى إدخال رابط الخادم أولاً' };
  }
  if (!/^https?:\/\/.+/i.test(targetUrl)) {
    return {
      ok: false,
      verified: false,
      message: 'رابط الخادم يجب أن يبدأ بـ http:// أو https://',
    };
  }
  if (!targetToken || !targetDevId) {
    return {
      ok: false,
      verified: false,
      message: 'يرجى إدخال معرف الجهاز ورمز المصادقة (Token) لإتمام التحقق.',
    };
  }

  try {
    const { response: res, data: body } = await fetchJsonWithTimeout<{
      verified?: boolean;
      code?: string;
      serverFingerprint?: string;
      dbEpoch?: string;
      device?: { device_name?: string };
      error?: string;
    }>(
      `${targetUrl}/api/mobile/verify`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken: targetToken,
          deviceId: targetDevId,
          includeContentType: false,
        }),
      },
      8_000
    );

    if (res.ok && body?.verified === true) {
      clearMobileAuthFailure();
      const fp =
        typeof body.serverFingerprint === 'string' && body.serverFingerprint.trim()
          ? body.serverFingerprint.trim()
          : undefined;
      if (fp) {
        useSettingsStore.getState().setSettings({ serverFingerprint: fp });
      }
      if (body.dbEpoch) {
        await reconcileMobileDbEpoch(body.dbEpoch).catch(() => 'ignored');
      }
      return {
        ok: true,
        verified: true,
        status: res.status,
        deviceName: body.device?.device_name,
        ...(fp ? { serverFingerprint: fp } : {}),
        ...(body.dbEpoch ? { dbEpoch: body.dbEpoch } : {}),
        message: body.device?.device_name
          ? `✅ نجاح: الاتصال مصادق (${body.device.device_name})`
          : '✅ نجاح: الاتصال بالخادم سليم ومصادق',
      };
    }

    const authFail = handleMobileAuthHttpFailure(res.status, body);
    if (res.status === 401) {
      return {
        ok: false,
        verified: false,
        status: 401,
        authCode: authFail.authCode,
        message: `❌ ${authFail.message}`,
      };
    }
    if (res.status === 403) {
      return {
        ok: false,
        verified: false,
        status: 403,
        authCode: authFail.authCode,
        message: `❌ ${authFail.message}`,
      };
    }

    return {
      ok: false,
      verified: false,
      status: res.status,
      message: `❌ فشل التحقق: الخادم رد بالرمز (${res.status})`,
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.message.includes('Timeout') ? ' (انتهت مهلة الاتصال)' : '';
    return {
      ok: false,
      verified: false,
      message: `❌ خطأ: تعذر الوصول إلى الخادم عبر الشبكة${reason}`,
    };
  }
};

export const pullMobileConfig = async (params?: {
  serverUrl?: string;
  apiToken?: string;
  deviceId?: string;
}): Promise<MobileScaleConfig | null> => {
  const settings = useSettingsStore.getState();
  const targetUrl = (params?.serverUrl ?? settings.serverUrl ?? '').trim().replace(/\/+$/, '');
  const targetToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const targetDevId = (params?.deviceId ?? settings.deviceId ?? '').trim();
  if (!targetUrl || !targetToken || !targetDevId) return null;

  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      dbEpoch?: string;
      config?: MobileScaleConfig & { dbEpoch?: string };
    }>(
      `${targetUrl}/api/mobile/config`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken: targetToken,
          deviceId: targetDevId,
          includeContentType: false,
        }),
      },
      8_000
    );
    if (!res.ok) {
      handleMobileAuthHttpFailure(res.status, data);
      return null;
    }
    clearMobileAuthFailure();
    const serverEpoch = data?.dbEpoch || data?.config?.dbEpoch;
    if (serverEpoch) {
      await reconcileMobileDbEpoch(serverEpoch).catch(() => 'ignored');
    }
    if (data?.success && data.config) {
      useSettingsStore.getState().setScaleConfig(data.config);
      return data.config;
    }
    return null;
  } catch {
    return null;
  }
};

export const sendLiveBarcodeScan = async (
  barcode: string,
  options?: { autoDiscoverLan?: boolean; requireActivePos?: boolean; terminalId?: string }
): Promise<LiveScanResult> => {
  const cleanBarcode = barcode.trim();
  if (!cleanBarcode) {
    return { ok: false, message: 'الباركود فارغ' };
  }

  const settings = useSettingsStore.getState();
  const serverUrl = settings.serverUrl?.trim();
  const apiToken = settings.apiToken?.trim();
  if (!serverUrl || !apiToken) {
    return {
      ok: false,
      message: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.',
    };
  }

  const activeDeviceId = settings.deviceId || settings.ensureUniqueDeviceId();
  const endpoint = serverUrl.replace(/\/+$/, '') + '/api/mobile/live-scan';
  try {
    const { response, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      product?: { name?: string };
      error?: string;
    }>(
      endpoint,
      {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: activeDeviceId }),
        body: JSON.stringify({
          device_id: activeDeviceId,
          barcode: cleanBarcode,
          ...(options?.requireActivePos ? { requireActivePos: true } : {}),
          ...(options?.terminalId ? { terminalId: options.terminalId } : {}),
        }),
      },
      10_000
    );

    if (!response.ok) {
      const authFail = handleMobileAuthHttpFailure(response.status, data);
      return {
        ok: false,
        ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
        message: authFail.handled
          ? authFail.message
          : data?.error || `فشل الإرسال (HTTP ${response.status})`,
      };
    }

    clearMobileAuthFailure();
    if (data?.success && data.product?.name) {
      return {
        ok: true,
        found: true,
        productName: data.product.name,
        message: `تم إرسال "${data.product.name}" إلى شاشة الكاشير بنجاح`,
      };
    }

    return {
      ok: true,
      found: false,
      message: `تم إرسال الباركود (${cleanBarcode}) — الصنف غير مسجل بعد`,
    };
  } catch {
    if (options?.autoDiscoverLan) {
      const discovery: LanDiscoveryResult = await discoverMovedLanServer({
        previousServerUrl: serverUrl,
        apiToken,
        deviceId: activeDeviceId,
      }).catch((): LanDiscoveryResult => ({ found: false, probedCount: 0 }));
      if (discovery.found && discovery.serverUrl) {
        showMobileToast({
          message: `تم تحديث عنوان الحاسوب تلقائياً (${discovery.serverUrl})`,
          tone: 'info',
        });
        return sendLiveBarcodeScan(cleanBarcode, {
          autoDiscoverLan: false,
          ...(options?.requireActivePos ? { requireActivePos: true } : {}),
          ...(options?.terminalId ? { terminalId: options.terminalId } : {}),
        });
      }
    }
    return {
      ok: false,
      message: 'تعذر الوصول إلى الخادم لإرسال المسح المباشر.',
    };
  }
};

export const sendPhoneOcrInvoice = async ({
  text,
  imageBase64,
  images,
  mimeType = 'image/jpeg',
  idempotencyKey,
  autoDiscoverLan = false,
}: {
  text?: string;
  imageBase64?: string;
  images?: Array<{ image: string; mimeType?: string }>;
  mimeType?: string;
  idempotencyKey?: string;
  autoDiscoverLan?: boolean;
}): Promise<PhoneOcrResult> => {
  const cleanText = text?.trim() || '';
  const cleanImage = imageBase64?.trim() || '';
  const cleanImages = Array.isArray(images)
    ? images
        .map(p => ({
          image: String(p?.image || '').trim(),
          mimeType: p?.mimeType || mimeType,
        }))
        .filter(p => p.image.length > 0)
    : [];
  if (!cleanText && !cleanImage && cleanImages.length === 0) {
    return { ok: false, message: 'يرجى التقاط صورة الفاتورة أو إدخال نصها أولاً.' };
  }

  const settings = useSettingsStore.getState();
  const serverUrl = settings.serverUrl?.trim();
  const apiToken = settings.apiToken?.trim();
  if (!serverUrl || !apiToken) {
    return {
      ok: false,
      message: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.',
    };
  }

  const activeDeviceId = settings.deviceId || settings.ensureUniqueDeviceId();
  const endpoint = serverUrl.replace(/\/+$/, '') + '/api/phone/ocr';
  const headers: Record<string, string> = {
    ...buildMobileAuthHeaders({ apiToken, deviceId: activeDeviceId }),
    ...(idempotencyKey ? { 'x-idempotency-key': idempotencyKey } : {}),
  };

  const bodyPayload: Record<string, unknown> = {};
  if (cleanImages.length > 1) {
    bodyPayload.images = cleanImages;
    bodyPayload.imageBase64 = cleanImages[0]!.image;
    bodyPayload.mimeType = cleanImages[0]!.mimeType;
  } else if (cleanImages.length === 1) {
    bodyPayload.imageBase64 = cleanImages[0]!.image;
    bodyPayload.mimeType = cleanImages[0]!.mimeType;
  } else if (cleanImage) {
    bodyPayload.imageBase64 = cleanImage;
    bodyPayload.mimeType = mimeType;
  }
  if (cleanText) {
    bodyPayload.text = cleanText;
  }

  try {
    const { response, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      draftId?: number;
      error?: string;
      items?: {
        meta?: {
          supplierName?: string;
          duplicateInvoiceWarning?: string;
          itemsSumMismatch?: boolean;
          totalMismatch?: boolean;
        };
        products?: Array<Record<string, unknown>>;
      };
    }>(
      endpoint,
      {
        method: 'POST',
        headers,
        body: JSON.stringify(bodyPayload),
      },
      cleanImages.length > 1 ? 80_000 : 60_000
    );

    if (response.status === 413) {
      return {
        ok: false,
        permanentClientError: true,
        message: 'حجم صورة الفاتورة كبير جداً. يرجى إعادة التصوير بإضاءة واضحة.',
      };
    }

    if (!response.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(response.status, data);
      return {
        ok: false,
        networkFailure: response.status >= 500 || response.status === 408 || response.status === 429,
        permanentClientError: isPermanentClientHttpError(response.status),
        ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
        message: authFail.handled
          ? authFail.message
          : data?.error || `فشل تحليل الفاتورة عبر الخادم (HTTP ${response.status})`,
      };
    }

    clearMobileAuthFailure();
    const supplierName = data.items?.meta?.supplierName || '';
    const duplicateInvoiceWarning =
      typeof data.items?.meta?.duplicateInvoiceWarning === 'string' &&
      data.items.meta.duplicateInvoiceWarning.trim()
        ? data.items.meta.duplicateInvoiceWarning.trim()
        : undefined;
    const itemsSumMismatch = Boolean(
      data.items?.meta?.itemsSumMismatch || data.items?.meta?.totalMismatch
    );
    const rawProducts = Array.isArray(data.items?.products) ? data.items.products : [];
    const productCount = rawProducts.length;
    const productsPreview: PhoneOcrExtractedLine[] = rawProducts.slice(0, 6).map(p => {
      const name = String(p?.name || p?.productName || p?.title || 'صنف مستخرج').trim();
      const rawQty = p?.quantity ?? p?.qty;
      const rawPrice = p?.buyPrice ?? p?.unitPrice ?? p?.price;
      const quantity = typeof rawQty === 'number' && Number.isFinite(rawQty) ? rawQty : undefined;
      const unitPrice =
        typeof rawPrice === 'number' && Number.isFinite(rawPrice) ? rawPrice : undefined;
      const rawMatch = p?.matchType;
      const matchType =
        rawMatch === 'alias' || rawMatch === 'exact' || rawMatch === 'fuzzy' || rawMatch === 'new'
          ? rawMatch
          : undefined;
      return {
        name: name || 'صنف مستخرج',
        ...(quantity !== undefined ? { quantity } : {}),
        ...(unitPrice !== undefined ? { unitPrice } : {}),
        ...(matchType ? { matchType } : {}),
      };
    });

    const draftSuffix = data.draftId ? ` • محفوظة برقم #${data.draftId}` : '';
    return {
      ok: true,
      draftId: data.draftId,
      supplierName,
      productCount,
      productsPreview,
      ...(duplicateInvoiceWarning ? { duplicateInvoiceWarning } : {}),
      ...(itemsSumMismatch ? { itemsSumMismatch } : {}),
      message: `تم تحليل وحفظ الفاتورة للحاسوب (${productCount} صنف${supplierName ? ` — ${supplierName}` : ''})${draftSuffix}`,
    };
  } catch (err) {
    if (autoDiscoverLan) {
      const discovery: LanDiscoveryResult = await discoverMovedLanServer({
        previousServerUrl: serverUrl,
        apiToken,
        deviceId: activeDeviceId,
      }).catch((): LanDiscoveryResult => ({ found: false, probedCount: 0 }));
      if (discovery.found && discovery.serverUrl) {
        return sendPhoneOcrInvoice({
          text,
          imageBase64,
          images,
          mimeType,
          idempotencyKey,
          autoDiscoverLan: false,
        });
      }
    }
    return {
      ok: false,
      networkFailure: true,
      message: err instanceof Error ? err.message : 'تعذر الاتصال بالخادم أثناء تحليل الفاتورة.',
    };
  }
};

let activeOcrFlushPromise: Promise<{
  ok: boolean;
  sentCount: number;
  remainingCount: number;
  lastResult?: PhoneOcrResult;
  error?: string;
}> | null = null;

export const flushPendingOcrQueue = async (): Promise<{
  ok: boolean;
  sentCount: number;
  remainingCount: number;
  lastResult?: PhoneOcrResult;
  error?: string;
}> => {
  if (activeOcrFlushPromise) {
    return activeOcrFlushPromise;
  }

  activeOcrFlushPromise = (async () => {
    if (useSettingsStore.getState().epochMismatch) {
      return {
        ok: false,
        sentCount: 0,
        remainingCount: useOcrQueueStore.getState().pendingDrafts.length,
        error: 'تم إيقاف رفع الفواتير مؤقتاً حتى تأكيد تطهير بيانات التجربة.',
      };
    }

    const queueStore = useOcrQueueStore.getState();
    const snapshot = queueStore.pendingDrafts.filter(d => !d.permanentFailed);
    if (snapshot.length === 0) {
      return {
        ok: true,
        sentCount: 0,
        remainingCount: queueStore.pendingDrafts.length,
      };
    }

    let sentCount = 0;
    let lastResult: PhoneOcrResult | undefined;
    let lastError: string | undefined;

    for (const draft of snapshot) {
      let multiImages: Array<{ image: string; mimeType: string }> | undefined;
      let resolvedDraftImage: string | null = null;
      if (draft.mode === 'image') {
        const mime = draft.mimeType || 'image/jpeg';
        if (draft.imagesBase64 && draft.imagesBase64.length > 1) {
          const resolvedPages = await Promise.all(
            draft.imagesBase64.map(p => resolveMediaPayloadBase64(p))
          );
          multiImages = resolvedPages
            .filter((p): p is string => Boolean(p))
            .map(img => ({ image: img, mimeType: mime }));
        } else {
          resolvedDraftImage = await resolveMediaPayloadBase64(draft.imageBase64);
          if (resolvedDraftImage?.startsWith('[')) {
            try {
              const arr = JSON.parse(resolvedDraftImage) as string[];
              if (Array.isArray(arr) && arr.length > 1) {
                multiImages = arr.map(img => ({ image: img, mimeType: mime }));
              }
            } catch {
              // treat as single raw base64
            }
          }
        }
      }
      const res = await sendPhoneOcrInvoice({
        ...(draft.mode === 'image'
          ? multiImages && multiImages.length > 1
            ? { images: multiImages, mimeType: draft.mimeType || 'image/jpeg' }
            : {
                imageBase64: resolvedDraftImage ?? draft.imageBase64,
                mimeType: draft.mimeType || 'image/jpeg',
              }
          : { text: draft.text }),
        idempotencyKey: draft.idempotencyKey,
        autoDiscoverLan: true,
      });

      if (res.ok) {
        useOcrQueueStore.getState().removeOcrDraft(draft.id);
        sentCount += 1;
        lastResult = res;
      } else {
        useOcrQueueStore.getState().setOcrDraftError(draft.id, res.message, {
          permanentClientError: Boolean(res.permanentClientError),
        });
        lastError = res.message;
        if (res.networkFailure || res.authCode) {
          break;
        }
      }
    }

    const remainingCount = useOcrQueueStore.getState().pendingDrafts.length;
    return {
      ok: remainingCount === 0 || sentCount > 0,
      sentCount,
      remainingCount,
      ...(lastResult ? { lastResult } : {}),
      ...(lastError ? { error: lastError } : {}),
    };
  })().finally(() => {
    activeOcrFlushPromise = null;
  });

  return activeOcrFlushPromise;
};

export const exchangePairingCode = async (params: {
  serverUrl: string;
  pairingCode: string;
  deviceId?: string;
  deviceName?: string;
}): Promise<ExchangePairingResult> => {
  const cleanUrl = params.serverUrl.trim().replace(/\/+$/, '');
  const cleanCode = params.pairingCode.trim();
  if (!cleanUrl || !cleanCode) {
    return {
      ok: false,
      message: 'يرجى توفير رابط الخادم ورمز الاقتران المؤقت.',
    };
  }

  const targetDevId = resolveOrGenerateDeviceId(params.deviceId);
  const endpoint = `${cleanUrl}/api/mobile/pair/exchange`;
  try {
    const { response, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      device_id?: string;
      device_name?: string;
      token?: string;
      serverFingerprint?: string;
      dbEpoch?: string;
      error?: string;
    }>(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: cleanCode,
          device_id: targetDevId,
          ...(params.deviceName ? { device_name: params.deviceName } : {}),
        }),
      },
      10_000
    );

    if (!response.ok || !data?.success || !data.token) {
      const errCode = data?.code || '';
      const message =
        errCode === 'PAIRING_CODE_EXPIRED'
          ? 'انتهت صلاحية رمز الاقتران المؤقت (5 دقائق). أنشئ رمزاً جديداً من الحاسوب.'
          : errCode === 'PAIRING_CODE_ALREADY_USED'
            ? 'تم استخدام رمز الاقتران هذا مسبقاً؛ أنشئ رمزاً جديداً من الحاسوب.'
            : data?.error || `فشل استبدال رمز الاقتران (HTTP ${response.status})`;
      return {
        ok: false,
        code: errCode || undefined,
        message,
      };
    }

    const finalDevId = data.device_id || targetDevId;
    const fp =
      typeof data.serverFingerprint === 'string' && data.serverFingerprint.trim()
        ? data.serverFingerprint.trim()
        : undefined;
    useSettingsStore.getState().setSettings({
      serverUrl: cleanUrl,
      deviceId: finalDevId,
      apiToken: data.token,
      ...(fp ? { serverFingerprint: fp } : {}),
    });
    if (data.dbEpoch) {
      await reconcileMobileDbEpoch(data.dbEpoch).catch(() => 'ignored');
    }
    return {
      ok: true,
      deviceId: finalDevId,
      deviceName: data.device_name,
      token: data.token,
      ...(fp ? { serverFingerprint: fp } : {}),
      ...(data.dbEpoch ? { dbEpoch: data.dbEpoch } : {}),
      message: data.device_name
        ? `تم ربط الجهاز "${data.device_name}" بأمان.`
        : 'تم ربط الجهاز بالخادم بنجاح.',
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'تعذر الوصول للخادم أثناء الاقتران.',
    };
  }
};

export const fetchMobilePurchaseOrders = async (): Promise<{
  ok: boolean;
  fromCache: boolean;
  purchaseOrders: MobilePurchaseOrderCache[];
  error?: string;
}> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    const cached = await loadPoCacheSqlite().catch(() => []);
    return { ok: false, fromCache: true, purchaseOrders: cached, error: 'الخادم غير مضبوط' };
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      purchaseOrders?: MobilePurchaseOrderCache[];
    }>(
      `${baseUrl}/api/mobile/purchase-orders`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      12_000
    );
    if (!res.ok || !data?.success || !Array.isArray(data.purchaseOrders)) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      const cached = await loadPoCacheSqlite().catch(() => []);
      return {
        ok: false,
        fromCache: true,
        purchaseOrders: cached,
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    await savePoCacheSqlite(data.purchaseOrders).catch(() => false);
    return { ok: true, fromCache: false, purchaseOrders: data.purchaseOrders };
  } catch {
    const cached = await loadPoCacheSqlite().catch(() => []);
    return {
      ok: false,
      fromCache: true,
      purchaseOrders: cached,
      error: 'تعذر جلب أوامر الشراء — عرض النسخة المخزنة محلياً',
    };
  }
};

export interface MobileSubmissionCountRow {
  id: number;
  event_id: string | null;
  barcode: string;
  counted_quantity: number;
  location: 'shop' | 'warehouse';
  status: 'pending' | 'approved' | 'rejected';
  created_at: number;
  processed_at: number | null;
}

export interface MobileSubmissionGhostRow {
  id: number;
  event_id: string | null;
  barcode: string;
  suggested_name: string | null;
  status: 'pending' | 'resolved' | 'dismissed';
  createdAt: string;
  resolved_at: number | null;
}

export interface MobileSubmissionReceiptRow {
  id: number;
  event_id: string;
  po_id: string | null;
  location: 'shop' | 'warehouse';
  status: 'pending' | 'approved' | 'rejected';
  notes: string | null;
  resulting_document_id: string | null;
  created_at: number;
  processed_at: number | null;
  processed_by: string | null;
}

export interface MobileSubmissionTransferRow {
  id: number;
  event_id: string;
  barcode: string;
  from_location: 'shop' | 'warehouse';
  to_location: 'shop' | 'warehouse';
  requested_quantity: number;
  status: 'pending' | 'approved' | 'rejected';
  notes: string | null;
  resulting_ledger_ref: string | null;
  created_at: number;
  processed_at: number | null;
  processed_by: string | null;
}

export interface MobileSubmissionProductEditRow {
  id: number;
  event_id: string;
  barcode: string;
  proposed_sell_price_cents: number | null;
  proposed_additional_barcode: string | null;
  status: 'pending' | 'approved' | 'rejected';
  notes: string | null;
  created_at: number;
  processed_at: number | null;
  processed_by: string | null;
}

export interface MobileSubmissionOcrDraftRow {
  id: number;
  supplier_name: string | null;
  product_count: number;
  status: 'pending' | 'imported' | 'dismissed';
  created_at: number;
  processed_at: number | null;
}

export interface MobileSubmissionsResult {
  ok: boolean;
  counts: MobileSubmissionCountRow[];
  ghosts: MobileSubmissionGhostRow[];
  receipts: MobileSubmissionReceiptRow[];
  transfers: MobileSubmissionTransferRow[];
  productEdits: MobileSubmissionProductEditRow[];
  ocrDrafts: MobileSubmissionOcrDraftRow[];
  error?: string;
}

export const fetchMobileSubmissions = async (
  limit = 40
): Promise<MobileSubmissionsResult> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  const empty: MobileSubmissionsResult = {
    ok: false,
    counts: [],
    ghosts: [],
    receipts: [],
    transfers: [],
    productEdits: [],
    ocrDrafts: [],
  };
  if (!baseUrl || !apiToken) {
    return { ...empty, error: 'الخادم غير مضبوط' };
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<
      Partial<MobileSubmissionsResult> & {
        success?: boolean;
        code?: string;
        error?: string;
      }
    >(
      `${baseUrl}/api/mobile/my-submissions?limit=${encodeURIComponent(String(limit))}`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      10_000
    );
    if (!res.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      return {
        ...empty,
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    return {
      ok: true,
      counts: Array.isArray(data.counts) ? data.counts : [],
      ghosts: Array.isArray(data.ghosts) ? data.ghosts : [],
      receipts: Array.isArray(data.receipts) ? data.receipts : [],
      transfers: Array.isArray(data.transfers) ? data.transfers : [],
      productEdits: Array.isArray(data.productEdits) ? data.productEdits : [],
      ocrDrafts: Array.isArray(data.ocrDrafts) ? data.ocrDrafts : [],
    };
  } catch {
    return { ...empty, error: 'تعذر جلب حالة العمليات من المكتب' };
  }
};

export interface ActivePosTerminalInfo {
  terminalId: string;
  username?: string;
  ready: boolean;
  modalBlocking: boolean;
}

export const fetchActivePosTerminals = async (): Promise<{
  ok: boolean;
  terminals: ActivePosTerminalInfo[];
  error?: string;
}> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    return { ok: false, terminals: [], error: 'الخادم غير مضبوط' };
  }
  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      terminals?: ActivePosTerminalInfo[];
    }>(
      `${baseUrl}/api/mobile/pos-terminals`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      5_000
    );
    if (!res.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      return {
        ok: false,
        terminals: [],
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    return {
      ok: true,
      terminals: Array.isArray(data.terminals) ? data.terminals : [],
    };
  } catch {
    return { ok: false, terminals: [], error: 'تعذر فحص حالة شاشة الكاشير على الحاسوب' };
  }
};

export const fetchMobileExpiringBatches = async (params?: {
  days?: number;
  location?: 'all' | 'shop' | 'warehouse';
}): Promise<{
  ok: boolean;
  fromCache: boolean;
  batches: MobileExpiringBatchCache[];
  error?: string;
}> => {
  const settings = useSettingsStore.getState();
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    const cached = await loadExpiringBatchesCacheSqlite().catch(() => []);
    return { ok: false, fromCache: true, batches: cached, error: 'الخادم غير مضبوط' };
  }
  const days = params?.days ?? 90;
  const location = params?.location ?? 'all';
  try {
    const qs = new URLSearchParams({ days: String(days), location });
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      code?: string;
      error?: string;
      batches?: MobileExpiringBatchCache[];
    }>(
      `${baseUrl}/api/mobile/batches/expiring?${qs.toString()}`,
      {
        method: 'GET',
        headers: buildMobileAuthHeaders({
          apiToken,
          deviceId: activeDevId,
          includeContentType: false,
        }),
      },
      12_000
    );
    if (!res.ok || !data?.success || !Array.isArray(data.batches)) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      const cached = await loadExpiringBatchesCacheSqlite().catch(() => []);
      return {
        ok: false,
        fromCache: true,
        batches: cached,
        error: authFail.handled ? authFail.message : data?.error || `HTTP ${res.status}`,
      };
    }
    clearMobileAuthFailure();
    if (days >= 90 && location === 'all') {
      await saveExpiringBatchesCacheSqlite(data.batches).catch(() => false);
    }
    return { ok: true, fromCache: false, batches: data.batches };
  } catch {
    const cached = await loadExpiringBatchesCacheSqlite().catch(() => []);
    return {
      ok: false,
      fromCache: true,
      batches: cached,
      error: 'تعذر تحديث رادار الصلاحية — عرض النسخة المخزنة محلياً',
    };
  }
};

export interface UploadMobileProductPhotoResult {
  ok: boolean;
  imageUrl?: string;
  authCode?: string;
  message: string;
}

export const uploadMobileProductPhoto = async (params: {
  productId: number | string;
  imageBase64: string;
  mimeType?: string;
}): Promise<UploadMobileProductPhotoResult> => {
  const settings = useSettingsStore.getState();
  if (settings.epochMismatch) {
    return {
      ok: false,
      authCode: 'EPOCH_MISMATCH_QUARANTINED',
      message: 'تم تصفير قاعدة بيانات الحاسوب للانطلاق — يرجى تأكيد التطهير أولاً.',
    };
  }
  const baseUrl = settings.serverUrl?.trim().replace(/\/+$/, '');
  const apiToken = settings.apiToken?.trim();
  const activeDevId = settings.deviceId || settings.ensureUniqueDeviceId();
  if (!baseUrl || !apiToken) {
    return { ok: false, message: 'يرجى ضبط رابط الخادم ورمز المصادقة في الإعدادات أولاً.' };
  }
  const cleanPayload = (params.imageBase64 || '').trim();
  if (!cleanPayload) {
    return { ok: false, message: 'لم يتم التقاط صورة صالحة.' };
  }

  try {
    const { response: res, data } = await fetchJsonWithTimeout<{
      success?: boolean;
      imageUrl?: string;
      dbEpoch?: string;
      code?: string;
      error?: string;
    }>(
      `${baseUrl}/api/mobile/products/${encodeURIComponent(String(params.productId))}/photo`,
      {
        method: 'POST',
        headers: buildMobileAuthHeaders({ apiToken, deviceId: activeDevId }),
        body: JSON.stringify({
          imageBase64: cleanPayload,
          mimeType: params.mimeType || 'image/jpeg',
        }),
      },
      20_000
    );

    if (!res.ok || !data?.success) {
      const authFail = handleMobileAuthHttpFailure(res.status, data);
      return {
        ok: false,
        ...(authFail.authCode ? { authCode: authFail.authCode } : {}),
        message: authFail.handled
          ? authFail.message
          : data?.error || `تعذر رفع صورة المنتج (HTTP ${res.status})`,
      };
    }

    clearMobileAuthFailure();
    if (data.dbEpoch) {
      await reconcileMobileDbEpoch(data.dbEpoch).catch(() => 'ignored');
    }
    return {
      ok: true,
      imageUrl: data.imageUrl,
      message: 'تم تحديث صورة المنتج على الحاسوب بنجاح',
    };
  } catch (err) {
    const reason =
      err instanceof Error && err.message.includes('Timeout') ? ' (انتهت مهلة الاتصال)' : '';
    return {
      ok: false,
      message: `تعذر إرسال صورة المنتج إلى الحاسوب عبر الشبكة${reason}`,
    };
  }
};
