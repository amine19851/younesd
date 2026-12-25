import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isMobileDatabaseDriverRegistered } from '../db/sqliteDriver';
import {
  deleteInventoryCountSqlite,
  deletePendingOutboxEvents,
  enqueueOutboxEvent,
  loadAuditSessionsFromSqlite,
  loadGhostItemsFromSqlite,
  loadInventoryCountsFromSqlite,
  markGhostItemsSyncedSqlite,
  markOutboxEventDeadLetter,
  migrateLegacyAsyncInventoryToSqlite,
  retryDeadLetterOutboxEvent,
  saveAuditSessionsToSqlite,
  saveGhostItemsToSqlite,
  syncInventoryCountsToSqlite,
  upsertGhostItemSqlite,
  upsertInventoryCountSqlite,
} from '../db/outboxRepository';

export type ScanInputMode = 'accumulate' | 'prompt_qty';

export interface ScannedItem {
  id: string; // UUID-like event_id
  barcode: string;
  quantity: number;
  timestamp: string;
  isSynced: boolean;
  deadLetterReason?: string;
  supersedesEventId?: string;
  sessionId?: string | null;
  location?: 'shop' | 'warehouse';
  rawBarcode?: string;
  unitResolved?: boolean;
  packLabel?: string;
  note?: string;
}

export interface AuditSessionRecord {
  id: string;
  name: string;
  zone?: string;
  location: 'shop' | 'warehouse';
  countMode: 'blind' | 'assisted';
  status: 'open' | 'submitted' | 'closed' | 'cancelled';
  startedAt: number;
  submittedAt?: number | null;
  closedAt?: number | null;
  notes?: string;
}

export interface GhostItemRecord {
  id: string;
  barcode: string;
  sessionId?: string | null;
  suggestedName?: string;
  suggestedPriceCents?: number;
  countedQuantity?: number;
  imageBase64?: string;
  notes?: string;
  status: 'pending' | 'synced' | 'resolved' | 'failed';
  deadLetterReason?: string;
  createdAt: number;
}

export interface UndoScanSnapshot {
  itemId: string;
  previousItem: ScannedItem | null;
}

export interface AddScannedItemOptions {
  sessionId?: string | null;
  location?: 'shop' | 'warehouse';
  rawBarcode?: string;
  unitResolved?: boolean;
  packLabel?: string;
  note?: string;
  overwrite?: boolean;
}

export function createInventoryEventId(prefix = 'scan'): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return `${prefix}_${g.crypto.randomUUID()}`;
  }
  const partA = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  const partB = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  return `${prefix}_${Date.now().toString(36)}_${partA}${partB}`;
}

export function createAuditSessionId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return `MOBSESS-${g.crypto.randomUUID().slice(0, 12).toUpperCase()}`;
  }
  const rand = Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, '0')
    .toUpperCase();
  return `MOBSESS-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function mirrorSingleItemToSqlite(item: ScannedItem): void {
  void upsertInventoryCountSqlite(item).catch(() => {});
}

function deleteSingleItemFromSqliteAndOutbox(id: string): void {
  void deleteInventoryCountSqlite(id).catch(() => {});
  void deletePendingOutboxEvents([id]).catch(() => {});
}

function mirrorSingleGhostToSqlite(ghost: GhostItemRecord): void {
  void upsertGhostItemSqlite(ghost).catch(() => {});
}

function mirrorItemsToSqlite(items: ScannedItem[]): void {
  void syncInventoryCountsToSqlite(items).catch(() => {});
}

function mirrorSessionsToSqlite(sessions: AuditSessionRecord[]): void {
  void saveAuditSessionsToSqlite(sessions).catch(() => {});
}

function mirrorGhostItemsToSqlite(ghosts: GhostItemRecord[]): void {
  void saveGhostItemsToSqlite(ghosts).catch(() => {});
}

function enqueueInventoryCountToOutbox(item: ScannedItem): void {
  const createdAtSec =
    item.timestamp && Number.isFinite(Date.parse(item.timestamp))
      ? Math.floor(Date.parse(item.timestamp) / 1000)
      : Math.floor(Date.now() / 1000);
  void enqueueOutboxEvent({
    eventId: item.id,
    entityType: 'inventory_count',
    entityId: item.barcode,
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
    createdAtSec,
  }).catch(() => {});
}

function enqueueAuditSessionToOutbox(
  session: AuditSessionRecord,
  action: 'OPEN' | 'SUBMIT' | 'CLOSE' | 'CANCEL'
): void {
  void enqueueOutboxEvent({
    eventId: `sess_${session.id}_${action}_${Math.floor(Date.now())}`,
    entityType: 'audit_session',
    entityId: session.id,
    action,
    payload: {
      name: session.name,
      zone: session.zone ?? null,
      location: session.location,
      countMode: session.countMode,
      notes: session.notes ?? null,
    },
    createdAtSec: action === 'SUBMIT' && session.submittedAt ? session.submittedAt : session.startedAt,
  }).catch(() => {});
}

function enqueueGhostItemToOutbox(ghost: GhostItemRecord): void {
  void enqueueOutboxEvent({
    eventId: ghost.id,
    entityType: 'ghost_item',
    entityId: ghost.barcode,
    action: 'INSERT',
    payload: {
      sessionId: ghost.sessionId ?? null,
      suggestedName: ghost.suggestedName ?? null,
      suggestedPriceCents:
        typeof ghost.suggestedPriceCents === 'number' ? Math.round(ghost.suggestedPriceCents) : null,
      countedQuantity:
        typeof ghost.countedQuantity === 'number' ? Number(ghost.countedQuantity.toFixed(3)) : null,
      notes: ghost.notes ?? null,
    },
    createdAtSec: ghost.createdAt,
  }).catch(() => {});
}

interface InventoryState {
  scannedItems: ScannedItem[];
  sessions: AuditSessionRecord[];
  activeSessionId: string | null;
  ghostItems: GhostItemRecord[];
  lastUndoSnapshot: UndoScanSnapshot | null;
  scanInputMode: ScanInputMode;
  addItem: (barcode: string, quantity: number, opts?: AddScannedItemOptions) => void;
  setScanInputMode: (mode: ScanInputMode) => void;
  openAuditSession: (input: {
    name: string;
    zone?: string;
    location?: 'shop' | 'warehouse';
    countMode?: 'blind' | 'assisted';
    notes?: string;
  }) => AuditSessionRecord;
  setActiveSession: (sessionId: string | null) => void;
  submitActiveSession: () => AuditSessionRecord | null;
  adjustItemDelta: (id: string, delta: number) => boolean;
  undoLastScan: () => boolean;
  recordGhostItem: (input: {
    barcode: string;
    sessionId?: string | null;
    suggestedName?: string;
    suggestedPriceCents?: number;
    countedQuantity?: number;
    imageBase64?: string;
    notes?: string;
  }) => GhostItemRecord;
  markGhostItemsSynced: (ids: string[]) => void;
  markGhostItemFailed: (id: string, reason?: string) => void;
  updateQuantity: (id: string, newQuantity: number) => void;
  setQuantityExact: (id: string, newQuantity: number) => void;
  removeItem: (id: string) => void;
  markAsSynced: (ids: string[]) => void;
  markSnapshotSynced: (entries: Array<{ id: string; quantity: number }>) => void;
  markItemDeadLetter: (id: string, reason: string) => void;
  retryDeadLetterItem: (id: string) => void;
  clearSyncedItems: () => void;
  resetAllLocalInventoryState: () => void;
  hydrateFromSqlite: () => Promise<void>;
}

export const useInventoryStore = create<InventoryState>()(
  persist(
    (set, get) => ({
      scannedItems: [],
      sessions: [],
      activeSessionId: null,
      ghostItems: [],
      lastUndoSnapshot: null,
      scanInputMode: 'accumulate',

      setScanInputMode: mode => set({ scanInputMode: mode }),

      openAuditSession: input => {
        const nowSec = Math.floor(Date.now() / 1000);
        const session: AuditSessionRecord = {
          id: createAuditSessionId(),
          name: input.name.trim() || `جلسة جرد ${new Date().toLocaleTimeString('ar-DZ')}`,
          zone: input.zone?.trim() || undefined,
          location: input.location === 'warehouse' ? 'warehouse' : 'shop',
          countMode: input.countMode === 'assisted' ? 'assisted' : 'blind',
          status: 'open',
          startedAt: nowSec,
          notes: input.notes?.trim() || undefined,
        };
        const nextSessions = [session, ...get().sessions];
        mirrorSessionsToSqlite(nextSessions);
        enqueueAuditSessionToOutbox(session, 'OPEN');
        set({
          sessions: nextSessions,
          activeSessionId: session.id,
        });
        return session;
      },

      setActiveSession: sessionId => set({ activeSessionId: sessionId }),

      submitActiveSession: () => {
        const activeId = get().activeSessionId;
        if (!activeId) return null;
        const nowSec = Math.floor(Date.now() / 1000);
        let submittedSession: AuditSessionRecord | null = null;
        const nextSessions = get().sessions.map(sess => {
          if (sess.id !== activeId) return sess;
          submittedSession = {
            ...sess,
            status: 'submitted',
            submittedAt: nowSec,
          };
          return submittedSession;
        });
        if (!submittedSession) return null;
        mirrorSessionsToSqlite(nextSessions);
        enqueueAuditSessionToOutbox(submittedSession, 'SUBMIT');
        const nextOpen = nextSessions.find(s => s.status === 'open')?.id ?? null;
        set({
          sessions: nextSessions,
          activeSessionId: nextOpen,
        });
        return submittedSession;
      },

      addItem: (barcode, quantity, opts) =>
        set(state => {
          const cleanQty = Number.isFinite(quantity) ? Number(quantity.toFixed(3)) : 0;
          if (cleanQty < 0) return state;

          const activeSession = state.activeSessionId
            ? state.sessions.find(s => s.id === state.activeSessionId)
            : undefined;
          const resolvedSessionId =
            opts && opts.sessionId !== undefined ? opts.sessionId : (activeSession?.id ?? null);
          const resolvedLocation: 'shop' | 'warehouse' =
            opts?.location ?? activeSession?.location ?? 'shop';

          const existingIndex = state.scannedItems.findIndex(
            item =>
              !item.isSynced &&
              !item.deadLetterReason &&
              item.barcode === barcode &&
              (item.sessionId ?? null) === (resolvedSessionId ?? null) &&
              (item.location ?? 'shop') === resolvedLocation
          );

          if (existingIndex !== -1) {
            const existing = state.scannedItems[existingIndex]!;
            const snapshot: UndoScanSnapshot = {
              itemId: existing.id,
              previousItem: { ...existing },
            };
            const nextQty =
              opts?.overwrite === true
                ? cleanQty
                : Number((existing.quantity + cleanQty).toFixed(3));
            const updatedItem: ScannedItem = {
              ...existing,
              quantity: nextQty,
              timestamp: new Date().toISOString(),
              ...(opts?.rawBarcode ? { rawBarcode: opts.rawBarcode } : {}),
              ...(opts?.unitResolved !== undefined ? { unitResolved: opts.unitResolved } : {}),
              ...(opts?.packLabel ? { packLabel: opts.packLabel } : {}),
              ...(opts?.note ? { note: opts.note } : {}),
            };
            const nextItems = state.scannedItems.map((item, idx) =>
              idx === existingIndex ? updatedItem : item
            );
            mirrorSingleItemToSqlite(updatedItem);
            enqueueInventoryCountToOutbox(updatedItem);
            return { scannedItems: nextItems, lastUndoSnapshot: snapshot };
          }

          const newItem: ScannedItem = {
            id: createInventoryEventId(),
            barcode,
            quantity: cleanQty,
            timestamp: new Date().toISOString(),
            isSynced: false,
            ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
            location: resolvedLocation,
            ...(opts?.rawBarcode ? { rawBarcode: opts.rawBarcode } : {}),
            ...(opts?.unitResolved !== undefined ? { unitResolved: opts.unitResolved } : {}),
            ...(opts?.packLabel ? { packLabel: opts.packLabel } : {}),
            ...(opts?.note ? { note: opts.note } : {}),
          };
          const nextItems = [...state.scannedItems, newItem];
          mirrorSingleItemToSqlite(newItem);
          enqueueInventoryCountToOutbox(newItem);
          return {
            scannedItems: nextItems,
            lastUndoSnapshot: { itemId: newItem.id, previousItem: null },
          };
        }),

      adjustItemDelta: (id, delta) => {
        const target = get().scannedItems.find(item => item.id === id);
        if (!target || !Number.isFinite(delta)) return false;
        const nextQty = Math.max(0, Number((target.quantity + delta).toFixed(3)));
        const previousCopy: ScannedItem = { ...target };

        let resultingId = target.id;
        let changedItem: ScannedItem | null = null;
        const nextItems = get().scannedItems.map(item => {
          if (item.id !== id) return item;
          if (item.isSynced || item.deadLetterReason) {
            resultingId = createInventoryEventId();
            changedItem = {
              ...item,
              id: resultingId,
              supersedesEventId: item.isSynced ? item.id : item.supersedesEventId,
              quantity: nextQty,
              timestamp: new Date().toISOString(),
              isSynced: false,
              deadLetterReason: undefined,
            };
            return changedItem;
          }
          changedItem = {
            ...item,
            quantity: nextQty,
            timestamp: new Date().toISOString(),
          };
          return changedItem;
        });

        if (changedItem) {
          if (resultingId !== id) {
            deleteSingleItemFromSqliteAndOutbox(id);
          }
          mirrorSingleItemToSqlite(changedItem);
          enqueueInventoryCountToOutbox(changedItem);
        }
        set({
          scannedItems: nextItems,
          lastUndoSnapshot: { itemId: resultingId, previousItem: previousCopy },
        });
        return true;
      },

      undoLastScan: () => {
        const snap = get().lastUndoSnapshot;
        if (!snap) return false;
        const prev = snap.previousItem;

        if (!prev) {
          const nextItems = get().scannedItems.filter(item => item.id !== snap.itemId);
          deleteSingleItemFromSqliteAndOutbox(snap.itemId);
          set({ scannedItems: nextItems, lastUndoSnapshot: null });
          return true;
        }

        const exists = get().scannedItems.some(item => item.id === snap.itemId);
        let nextItems: ScannedItem[];
        if (exists) {
          nextItems = get().scannedItems.map(item => (item.id === snap.itemId ? { ...prev } : item));
        } else {
          nextItems = [...get().scannedItems, { ...prev }];
        }
        if (snap.itemId !== prev.id) {
          deleteSingleItemFromSqliteAndOutbox(snap.itemId);
        }
        mirrorSingleItemToSqlite(prev);
        if (!prev.isSynced && !prev.deadLetterReason) {
          enqueueInventoryCountToOutbox(prev);
        }
        set({ scannedItems: nextItems, lastUndoSnapshot: null });
        return true;
      },

      recordGhostItem: input => {
        const cleanBarcode = input.barcode.trim();
        const nowSec = Math.floor(Date.now() / 1000);
        const activeSessionId =
          input.sessionId !== undefined ? input.sessionId : get().activeSessionId;
        const record: GhostItemRecord = {
          id: createInventoryEventId('ghost'),
          barcode: cleanBarcode,
          sessionId: activeSessionId ?? null,
          suggestedName: input.suggestedName?.trim() || undefined,
          suggestedPriceCents:
            typeof input.suggestedPriceCents === 'number' && Number.isFinite(input.suggestedPriceCents)
              ? Math.max(0, Math.round(input.suggestedPriceCents))
              : undefined,
          countedQuantity:
            typeof input.countedQuantity === 'number' && Number.isFinite(input.countedQuantity)
              ? Math.max(0, Number(input.countedQuantity.toFixed(3)))
              : undefined,
          imageBase64: input.imageBase64?.trim() || undefined,
          notes: input.notes?.trim() || undefined,
          status: 'pending',
          createdAt: nowSec,
        };
        const nextGhosts = [record, ...get().ghostItems];
        mirrorSingleGhostToSqlite(record);
        enqueueGhostItemToOutbox(record);
        set({ ghostItems: nextGhosts });
        return record;
      },

      markGhostItemsSynced: ids =>
        set(state => {
          const idSet = new Set(ids);
          const nextGhosts = state.ghostItems.map(g => {
            if (!idSet.has(g.id)) return g;
            const { imageBase64: _cleared, deadLetterReason: _clearedReason, ...rest } = g;
            return { ...rest, status: 'synced' as const };
          });
          void markGhostItemsSyncedSqlite(ids).catch(() => {});
          return { ghostItems: nextGhosts };
        }),

      markGhostItemFailed: (id, reason) =>
        set(state => {
          const cleanReason = reason?.trim() || 'فشل رفع الصنف المجهول بعد استنفاد المحاولات';
          const nextGhosts = state.ghostItems.map(g =>
            g.id === id ? { ...g, status: 'failed' as const, deadLetterReason: cleanReason } : g
          );
          const updated = nextGhosts.find(g => g.id === id);
          if (updated) mirrorSingleGhostToSqlite(updated);
          void markOutboxEventDeadLetter(id, cleanReason).catch(() => {});
          return { ghostItems: nextGhosts };
        }),

      updateQuantity: (id, newQuantity) =>
        set(state => {
          if (newQuantity <= 0) {
            const nextItems = state.scannedItems.filter(item => item.id !== id);
            deleteSingleItemFromSqliteAndOutbox(id);
            return { scannedItems: nextItems };
          }
          const cleanQty = Number(newQuantity.toFixed(3));
          let changedItem: ScannedItem | null = null;
          let rotatedId = false;
          const nextItems = state.scannedItems.map(item => {
            if (item.id !== id) return item;
            if (item.isSynced || item.deadLetterReason) {
              rotatedId = true;
              changedItem = {
                ...item,
                id: createInventoryEventId(),
                supersedesEventId: item.isSynced ? item.id : item.supersedesEventId,
                quantity: cleanQty,
                timestamp: new Date().toISOString(),
                isSynced: false,
                deadLetterReason: undefined,
              };
              return changedItem;
            }
            changedItem = { ...item, quantity: cleanQty, timestamp: new Date().toISOString() };
            return changedItem;
          });
          if (changedItem) {
            if (rotatedId) deleteSingleItemFromSqliteAndOutbox(id);
            mirrorSingleItemToSqlite(changedItem);
            enqueueInventoryCountToOutbox(changedItem);
          }
          return { scannedItems: nextItems };
        }),

      setQuantityExact: (id, newQuantity) =>
        set(state => {
          if (!Number.isFinite(newQuantity) || newQuantity < 0) return state;
          const cleanQty = Number(newQuantity.toFixed(3));
          let changedItem: ScannedItem | null = null;
          let rotatedId = false;
          const nextItems = state.scannedItems.map(item => {
            if (item.id !== id) return item;
            if (item.isSynced || item.deadLetterReason) {
              rotatedId = true;
              changedItem = {
                ...item,
                id: createInventoryEventId(),
                supersedesEventId: item.isSynced ? item.id : item.supersedesEventId,
                quantity: cleanQty,
                timestamp: new Date().toISOString(),
                isSynced: false,
                deadLetterReason: undefined,
              };
              return changedItem;
            }
            changedItem = { ...item, quantity: cleanQty, timestamp: new Date().toISOString() };
            return changedItem;
          });
          if (changedItem) {
            if (rotatedId) deleteSingleItemFromSqliteAndOutbox(id);
            mirrorSingleItemToSqlite(changedItem);
            enqueueInventoryCountToOutbox(changedItem);
          }
          return { scannedItems: nextItems };
        }),

      removeItem: id =>
        set(state => {
          const nextItems = state.scannedItems.filter(item => item.id !== id);
          deleteSingleItemFromSqliteAndOutbox(id);
          return { scannedItems: nextItems };
        }),

      markAsSynced: ids =>
        set(state => {
          const nextItems = state.scannedItems.map(item =>
            ids.includes(item.id)
              ? { ...item, isSynced: true, deadLetterReason: undefined, supersedesEventId: undefined }
              : item
          );
          mirrorItemsToSqlite(nextItems);
          return { scannedItems: nextItems };
        }),

      markSnapshotSynced: entries =>
        set(state => {
          const snapshotMap = new Map(entries.map(e => [e.id, e.quantity]));
          const rotatedItems: ScannedItem[] = [];
          const nextItems = state.scannedItems.map(item => {
            if (!snapshotMap.has(item.id)) return item;
            const sentQty = snapshotMap.get(item.id)!;
            if (Math.abs(item.quantity - sentQty) > 1e-6) {
              const rotated: ScannedItem = {
                ...item,
                id: createInventoryEventId(),
                supersedesEventId: item.id,
                isSynced: false,
                deadLetterReason: undefined,
                timestamp: new Date().toISOString(),
              };
              rotatedItems.push(rotated);
              return rotated;
            }
            return {
              ...item,
              isSynced: true,
              deadLetterReason: undefined,
              supersedesEventId: undefined,
            };
          });
          mirrorItemsToSqlite(nextItems);
          rotatedItems.forEach(enqueueInventoryCountToOutbox);
          return { scannedItems: nextItems };
        }),

      markItemDeadLetter: (id, reason) =>
        set(state => {
          const cleanReason = reason?.trim() || 'رفض الخادم هذا الحدث (INVALID_EVENT_PAYLOAD)';
          const nextItems = state.scannedItems.map(item =>
            item.id === id ? { ...item, isSynced: false, deadLetterReason: cleanReason } : item
          );
          mirrorItemsToSqlite(nextItems);
          void markOutboxEventDeadLetter(id, cleanReason).catch(() => {});
          return { scannedItems: nextItems };
        }),

      retryDeadLetterItem: id =>
        set(state => {
          const target = state.scannedItems.find(item => item.id === id);
          if (!target) return state;
          const nextEventId = createInventoryEventId();
          const retried: ScannedItem = {
            ...target,
            id: nextEventId,
            isSynced: false,
            deadLetterReason: undefined,
            timestamp: new Date().toISOString(),
          };
          const nextItems = state.scannedItems.map(item => (item.id === id ? retried : item));
          mirrorItemsToSqlite(nextItems);
          void retryDeadLetterOutboxEvent(id, nextEventId)
            .then(moved => {
              if (!moved) enqueueInventoryCountToOutbox(retried);
            })
            .catch(() => {});
          return { scannedItems: nextItems };
        }),

      clearSyncedItems: () =>
        set(state => {
          const nextItems = state.scannedItems.filter(item => !item.isSynced);
          const nextGhosts = state.ghostItems.filter(g => g.status !== 'synced');
          mirrorItemsToSqlite(nextItems);
          mirrorGhostItemsToSqlite(nextGhosts);
          return { scannedItems: nextItems, ghostItems: nextGhosts };
        }),

      resetAllLocalInventoryState: () =>
        set({
          scannedItems: [],
          sessions: [],
          activeSessionId: null,
          ghostItems: [],
          lastUndoSnapshot: null,
        }),

      hydrateFromSqlite: async () => {
        await migrateLegacyAsyncInventoryToSqlite('pos-inventory-storage');
        const [rows, sessionRows, ghostRows] = await Promise.all([
          loadInventoryCountsFromSqlite(),
          loadAuditSessionsFromSqlite(),
          loadGhostItemsFromSqlite(),
        ]);

        const patch: Partial<InventoryState> = {};
        if (rows && rows.length > 0) {
          const mapSqlRowToScannedItem = (
            row: (typeof rows)[number]
          ): ScannedItem => ({
            id: row.id,
            barcode: row.barcode,
            quantity: Number(row.quantity) || 0,
            timestamp: row.timestamp,
            isSynced: row.is_synced === 1,
            ...(row.dead_letter_reason ? { deadLetterReason: row.dead_letter_reason } : {}),
            ...(row.session_id ? { sessionId: row.session_id } : {}),
            ...(row.location === 'warehouse' || row.location === 'shop'
              ? { location: row.location }
              : {}),
            ...(row.raw_barcode ? { rawBarcode: row.raw_barcode } : {}),
            ...(row.unit_resolved === 1 ? { unitResolved: true } : {}),
            ...(row.pack_label ? { packLabel: row.pack_label } : {}),
            ...(row.note ? { note: row.note } : {}),
          });

          const currentItems = get().scannedItems;
          if (currentItems.length === 0) {
            patch.scannedItems = rows.map(mapSqlRowToScannedItem);
          } else {
            // Merge SQLite rows by ID so scans added before hydration completes NEVER drop prior SQLite counts
            const existingIds = new Set(currentItems.map(i => i.id));
            const missingFromMemory = rows
              .filter(r => !existingIds.has(r.id))
              .map(mapSqlRowToScannedItem);
            if (missingFromMemory.length > 0) {
              patch.scannedItems = [...currentItems, ...missingFromMemory];
            }
          }
        }

        if (sessionRows && sessionRows.length > 0) {
          const mapSqlSession = (s: (typeof sessionRows)[number]): AuditSessionRecord => ({
            id: s.id,
            name: s.name,
            ...(s.zone ? { zone: s.zone } : {}),
            location: s.location === 'warehouse' ? 'warehouse' : 'shop',
            countMode: s.count_mode === 'assisted' ? 'assisted' : 'blind',
            status: s.status,
            startedAt: s.started_at,
            submittedAt: s.submitted_at,
            closedAt: s.closed_at,
            ...(s.notes ? { notes: s.notes } : {}),
          });

          const currentSessions = get().sessions;
          if (currentSessions.length === 0) {
            const hydratedSessions = sessionRows.map(mapSqlSession);
            patch.sessions = hydratedSessions;
            patch.activeSessionId = hydratedSessions.find(s => s.status === 'open')?.id ?? null;
          } else {
            const existingIds = new Set(currentSessions.map(s => s.id));
            const missingSessions = sessionRows
              .filter(s => !existingIds.has(s.id))
              .map(mapSqlSession);
            if (missingSessions.length > 0) {
              const mergedSessions = [...currentSessions, ...missingSessions];
              patch.sessions = mergedSessions;
              if (!get().activeSessionId) {
                patch.activeSessionId = mergedSessions.find(s => s.status === 'open')?.id ?? null;
              }
            }
          }
        }

        if (ghostRows && ghostRows.length > 0) {
          const currentGhosts = get().ghostItems;
          if (currentGhosts.length === 0) {
            patch.ghostItems = ghostRows.map(g => ({
              id: g.id,
              barcode: g.barcode,
              sessionId: g.session_id,
              ...(g.suggested_name ? { suggestedName: g.suggested_name } : {}),
              ...(typeof g.suggested_price_cents === 'number'
                ? { suggestedPriceCents: g.suggested_price_cents }
                : {}),
              ...(typeof g.counted_quantity === 'number'
                ? { countedQuantity: g.counted_quantity }
                : {}),
              ...(g.image_base64 ? { imageBase64: g.image_base64 } : {}),
              ...(g.notes ? { notes: g.notes } : {}),
              status: (g.status as GhostItemRecord['status']) || 'pending',
              createdAt: g.created_at,
            }));
          } else {
            const sqlById = new Map(ghostRows.map(g => [g.id, g]));
            const mergedIds = new Set<string>();
            const merged = currentGhosts.map(existing => {
              mergedIds.add(existing.id);
              const sqlRow = sqlById.get(existing.id);
              if (!sqlRow) return existing;
              return {
                ...existing,
                ...(sqlRow.image_base64 && !existing.imageBase64
                  ? { imageBase64: sqlRow.image_base64 }
                  : {}),
              };
            });
            for (const g of ghostRows) {
              if (!mergedIds.has(g.id)) {
                merged.push({
                  id: g.id,
                  barcode: g.barcode,
                  sessionId: g.session_id,
                  ...(g.suggested_name ? { suggestedName: g.suggested_name } : {}),
                  ...(typeof g.suggested_price_cents === 'number'
                    ? { suggestedPriceCents: g.suggested_price_cents }
                    : {}),
                  ...(typeof g.counted_quantity === 'number'
                    ? { countedQuantity: g.counted_quantity }
                    : {}),
                  ...(g.image_base64 ? { imageBase64: g.image_base64 } : {}),
                  ...(g.notes ? { notes: g.notes } : {}),
                  status: (g.status as GhostItemRecord['status']) || 'pending',
                  createdAt: g.created_at,
                });
              }
            }
            patch.ghostItems = merged;
          }
        }

        if (Object.keys(patch).length > 0) {
          set(patch);
        }
      },
    }),
    {
      name: 'pos-inventory-storage',
      storage: createJSONStorage(() => ({
        getItem: async (name: string) => {
          try {
            return await AsyncStorage.getItem(name);
          } catch {
            return null;
          }
        },
        setItem: async (name: string, value: string) => {
          try {
            await AsyncStorage.setItem(name, value);
          } catch {
            // Protect against Android 2MB CursorWindow / quota crashes; SQLite is authoritative
          }
        },
        removeItem: async (name: string) => {
          try {
            await AsyncStorage.removeItem(name);
          } catch {
            // ignore
          }
        },
      })),
      partialize: state => {
        const sqliteActive = isMobileDatabaseDriverRegistered();
        return {
          // When SQLite is active, only mirror a compact safety tail (<= 150 unsynced items)
          // in AsyncStorage so giant shifts (3,000+ scans) never exceed Android's 2MB CursorWindow.
          scannedItems: sqliteActive
            ? (state.scannedItems ?? []).filter(i => !i.isSynced).slice(-150)
            : state.scannedItems,
          sessions: sqliteActive ? (state.sessions ?? []).slice(0, 20) : state.sessions,
          activeSessionId: state.activeSessionId,
          scanInputMode: state.scanInputMode,
          ghostItems: (state.ghostItems ?? []).slice(0, 100).map(g => {
            const { imageBase64: _strippedImg, ...rest } = g;
            return rest;
          }),
        };
      },
    }
  )
);
