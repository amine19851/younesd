import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  clearOcrQueueSqlite,
  deleteOcrQueueItemSqlite,
  loadOcrQueueFromSqlite,
  migrateLegacyAsyncOcrQueueToSqlite,
  updateOcrQueueErrorSqlite,
  upsertOcrQueueItemSqlite,
} from '../db';

export const MAX_OCR_QUEUE_ITEMS = 10;
export const MAX_OCR_PERMANENT_RETRIES = 3;
export const OCR_QUEUE_STORAGE_KEY = 'younespos-ocr-queue-storage';

export interface PendingOcrQueueItem {
  id: string;
  idempotencyKey: string;
  mode: 'image' | 'text';
  imageBase64?: string;
  imagesBase64?: string[];
  mimeType?: string;
  text?: string;
  createdAt: number;
  lastError?: string | null;
  retryCount?: number;
  permanentFailed?: boolean;
}

interface OcrQueueState {
  pendingDrafts: PendingOcrQueueItem[];
  enqueueOcrDraft: (input: {
    mode: 'image' | 'text';
    imageBase64?: string;
    imagesBase64?: string[];
    mimeType?: string;
    text?: string;
    idempotencyKey?: string;
  }) => { ok: boolean; item?: PendingOcrQueueItem; error?: string };
  removeOcrDraft: (id: string) => void;
  setOcrDraftError: (
    id: string,
    error: string | null,
    options?: { permanentClientError?: boolean }
  ) => void;
  resetOcrDraftForRetry: (id: string) => void;
  clearOcrQueue: () => void;
  hydrateFromSqlite: () => Promise<void>;
}

function generateOcrId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now()}-${rand}`;
}

export const useOcrQueueStore = create<OcrQueueState>()(
  persist(
    (set, get) => ({
      pendingDrafts: [],

      enqueueOcrDraft: input => {
        const current = get().pendingDrafts;
        if (current.length >= MAX_OCR_QUEUE_ITEMS) {
          return {
            ok: false,
            error: `طابور الفواتير المعلقة ممتلئ (${MAX_OCR_QUEUE_ITEMS} فواتير). أرسل الفواتير الحالية أولاً.`,
          };
        }
        const item: PendingOcrQueueItem = {
          id: generateOcrId('ocr'),
          idempotencyKey: input.idempotencyKey || generateOcrId('idem-ocr'),
          mode: input.mode,
          ...(input.imageBase64 ? { imageBase64: input.imageBase64 } : {}),
          ...(input.imagesBase64 && input.imagesBase64.length > 0
            ? { imagesBase64: input.imagesBase64 }
            : {}),
          ...(input.mimeType ? { mimeType: input.mimeType } : {}),
          ...(input.text ? { text: input.text } : {}),
          createdAt: Date.now(),
          lastError: null,
        };
        set({ pendingDrafts: [...current, item] });
        void upsertOcrQueueItemSqlite({
          ...item,
          ...(item.imagesBase64 && item.imagesBase64.length > 0
            ? { imagesBase64: item.imagesBase64 }
            : {}),
        }).catch(() => false);
        return { ok: true, item };
      },

      removeOcrDraft: id => {
        set(state => ({
          pendingDrafts: state.pendingDrafts.filter(d => d.id !== id),
        }));
        void deleteOcrQueueItemSqlite(id).catch(() => false);
      },

      setOcrDraftError: (id, error, options) => {
        let nextRetriesForDb = 0;
        let permanentFailedForDb = false;
        set(state => ({
          pendingDrafts: state.pendingDrafts.map(d => {
            if (d.id !== id) return d;
            const nextRetries = options?.permanentClientError
              ? (d.retryCount ?? 0) + 1
              : (d.retryCount ?? 0);
            const permanentFailed =
              Boolean(d.permanentFailed) ||
              (Boolean(options?.permanentClientError) && nextRetries >= MAX_OCR_PERMANENT_RETRIES);
            nextRetriesForDb = nextRetries;
            permanentFailedForDb = permanentFailed;
            return {
              ...d,
              lastError: error,
              retryCount: nextRetries,
              permanentFailed,
            };
          }),
        }));
        void updateOcrQueueErrorSqlite(id, error, {
          retryCount: nextRetriesForDb,
          permanentFailed: permanentFailedForDb,
        }).catch(() => false);
      },

      resetOcrDraftForRetry: id => {
        set(state => ({
          pendingDrafts: state.pendingDrafts.map(d =>
            d.id === id ? { ...d, lastError: null, retryCount: 0, permanentFailed: false } : d
          ),
        }));
        void updateOcrQueueErrorSqlite(id, null, {
          retryCount: 0,
          permanentFailed: false,
        }).catch(() => false);
      },

      clearOcrQueue: () => {
        set({ pendingDrafts: [] });
        void clearOcrQueueSqlite().catch(() => false);
      },

      hydrateFromSqlite: async () => {
        await migrateLegacyAsyncOcrQueueToSqlite(OCR_QUEUE_STORAGE_KEY).catch(() => 0);
        const rows = await loadOcrQueueFromSqlite().catch(() => null);
        if (!rows || rows.length === 0) return;

        const parseImagesJson = (raw?: string | null): string[] | undefined => {
          if (!raw) return undefined;
          try {
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) {
              const list = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
              return list.length > 0 ? list : undefined;
            }
          } catch {
            // ignore malformed images_json
          }
          return undefined;
        };

        const current = get().pendingDrafts;
        const sqlById = new Map(rows.map(r => [r.id, r]));
        const seen = new Set<string>();
        const merged: PendingOcrQueueItem[] = current.map(existing => {
          seen.add(existing.id);
          const sqlRow = sqlById.get(existing.id);
          if (!sqlRow) return existing;
          const sqlImages = parseImagesJson(sqlRow.images_json);
          return {
            ...existing,
            ...(sqlRow.image_base64 && !existing.imageBase64
              ? { imageBase64: sqlRow.image_base64 }
              : {}),
            ...(sqlImages && (!existing.imagesBase64 || existing.imagesBase64.length === 0)
              ? { imagesBase64: sqlImages }
              : {}),
            ...(sqlRow.mime_type && !existing.mimeType ? { mimeType: sqlRow.mime_type } : {}),
            ...(sqlRow.invoice_text && !existing.text ? { text: sqlRow.invoice_text } : {}),
            retryCount: existing.retryCount ?? (Number(sqlRow.retry_count) || 0),
            permanentFailed: existing.permanentFailed ?? Boolean(sqlRow.permanent_failed),
          };
        });

        for (const r of rows) {
          if (seen.has(r.id)) continue;
          const sqlImages = parseImagesJson(r.images_json);
          merged.push({
            id: r.id,
            idempotencyKey: r.idempotency_key,
            mode: r.mode === 'text' ? 'text' : 'image',
            ...(r.image_base64 ? { imageBase64: r.image_base64 } : {}),
            ...(sqlImages ? { imagesBase64: sqlImages } : {}),
            ...(r.mime_type ? { mimeType: r.mime_type } : {}),
            ...(r.invoice_text ? { text: r.invoice_text } : {}),
            createdAt: Number(r.created_at) || Date.now(),
            lastError: r.last_error ?? null,
            retryCount: Number(r.retry_count) || 0,
            permanentFailed: Boolean(r.permanent_failed),
          });
        }

        set({ pendingDrafts: merged });
      },
    }),
    {
      name: OCR_QUEUE_STORAGE_KEY,
      storage: createJSONStorage(() => AsyncStorage),
      // NEVER persist multi-MB imageBase64/imagesBase64 inside AsyncStorage (Android 2MB CursorWindow / 6MB RKStorage limit).
      // Full image drafts live safely in SQLite `ocr_queue_local` as compact `file-ref://` pointers; only tiny text drafts remain as fallback.
      partialize: state => ({
        pendingDrafts: state.pendingDrafts
          .filter(d => d.mode === 'text')
          .map(({ imageBase64: _stripped, imagesBase64: _strippedPages, ...rest }) => rest),
      }),
    }
  )
);
