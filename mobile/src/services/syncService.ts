import { useInventoryStore, type ScannedItem } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import { showMobileToast } from '../store/outboxUiStore';
import { fetchJsonWithTimeout } from '../utils/fetchWithTimeout';
import { resolveMediaPayloadBase64 } from '../utils/mediaFileStore';
import { buildMobileAuthHeaders } from './mobileAuthHeaders';
import { discoverMovedLanServer, type LanDiscoveryResult } from './lanDiscovery';
import { clearMobileAuthFailure, handleMobileAuthHttpFailure } from './mobileAuthGuard';
import { reconcileMobileDbEpoch } from './mobileEpochGuard';
import { isMobileDatabaseDriverRegistered } from '../db/sqliteDriver';
import {
  getRetryBlockedOutboxIds,
  listPendingOutboxBatch,
  markOutboxEventDeadLetter,
  markOutboxEventsRetryDetailed,
  markOutboxEventsSynced,
  type OutboxEntityType,
  type OutboxEventRecord,
} from '../db';
import { isPermanentClientHttpError } from './syncPairingService';

export {
  verifyDeviceConnection,
  pullMobileConfig,
  exchangePairingCode,
  type VerifyConnectionResult,
  type ExchangePairingResult,
} from './syncPairingService';

export {
  sendLiveBarcodeScan,
  sendPhoneOcrInvoice,
  flushPendingOcrQueue,
  fetchMobilePurchaseOrders,
  fetchMobileSubmissions,
  fetchActivePosTerminals,
  fetchMobileExpiringBatches,
  uploadMobileProductPhoto,
  type LiveScanResult,
  type PhoneOcrExtractedLine,
  type PhoneOcrResult,
  type MobileSubmissionCountRow,
  type MobileSubmissionGhostRow,
  type MobileSubmissionReceiptRow,
  type MobileSubmissionTransferRow,
  type MobileSubmissionProductEditRow,
  type MobileSubmissionOcrDraftRow,
  type MobileSubmissionsResult,
  type ActivePosTerminalInfo,
  type UploadMobileProductPhotoResult,
} from './syncOperationsService';

export type PushSyncResult = {
  ok: boolean;
  syncedCount: number;
  deadLetterCount?: number;
  authCode?: string;
  error?: string;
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
          netErr instanceof Error
            ? netErr.message
            : 'تعذر الاتصال بالخادم أثناء مزامنة المهام المعلقة';
        const retryRes = await markOutboxEventsRetryDetailed(
          pendingBatch.map(ev => ev.event_id),
          errMsg
        ).catch(() => ({ ok: false, deadLetteredIds: [] as string[] }));
        for (const dlId of retryRes.deadLetteredIds) {
          const ghostEv = pendingBatch.find(
            ev => ev.event_id === dlId && ev.entity_type === 'ghost_item'
          );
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
          const ghostEv = pendingBatch.find(
            ev => ev.event_id === dlId && ev.entity_type === 'ghost_item'
          );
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

async function executeSinglePushAttempt(options?: { ignoreBackoff?: boolean }): Promise<
  PushSyncResult & {
    networkFailure?: boolean;
    attemptedUrl?: string;
    activeDeviceId?: string;
    apiToken?: string;
  }
> {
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
          const epochOutcome = await reconcileMobileDbEpoch(resBody.dbEpoch).catch(() => 'ignored');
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
          const retryRes = await markOutboxEventsRetryDetailed([ghost.id], ghostMsg).catch(() => ({
            ok: false,
            deadLetteredIds: [] as string[],
          }));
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
      const retryRes = await markOutboxEventsRetryDetailed(inFlightBatchIds, errMsg).catch(() => ({
        ok: false,
        deadLetteredIds: [] as string[],
      }));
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
    if (
      !first.ok &&
      first.networkFailure &&
      options?.autoDiscoverLan &&
      first.attemptedUrl &&
      first.apiToken &&
      first.activeDeviceId
    ) {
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
