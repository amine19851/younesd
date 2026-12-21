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
import {
  deleteOffloadedMediaFile,
  isExternalMediaFileRef,
  offloadBase64ToMediaFile,
} from '../utils/mediaFileStore';

export const MAX_OCR_QUEUE_ITEMS = 10;
export const OCR_QUEUE_STORAGE_KEY = 'younespos-ocr-queue-storage';

export interface PendingOcrQueueItem {
  id: string;
  idempotencyKey: string;
  mode: 'image' | 'text';
  imageBase64?: string;
  mimeType?: string;
  text?: string;
  createdAt: number;
  lastError?: string | null;
}

interface OcrQueueState {
  pendingDrafts: PendingOcrQueueItem[];
  enqueueOcrDraft: (input: {
    mode: 'image' | 'text';
    imageBase64?: string;
    mimeType?: string;
    text?: string;
    idempotencyKey?: string;
  }) => { ok: boolean; item?: PendingOcrQueueItem; error?: string };
  removeOcrDraft: (id: string) => void;
  setOcrDraftError: (id: string, error: string | null) => void;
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
          ...(input.mimeType ? { mimeType: input.mimeType } : {}),
          ...(input.text ? { text: input.text } : {}),
          createdAt: Date.now(),
          lastError: null,
        };
        set({ pendingDrafts: [...current, item] });
        void upsertOcrQueueItemSqlite(item).catch(() => false);
        if (item.imageBase64 && !isExternalMediaFileRef(item.imageBase64)) {
          void offloadBase64ToMediaFile(item.imageBase64, item.id).then(fileRef => {
            if (fileRef && fileRef !== item.imageBase64) {
              set(state => ({
                pendingDrafts: state.pendingDrafts.map(d =>
                  d.id === item.id ? { ...d, imageBase64: fileRef } : d
                ),
              }));
              void upsertOcrQueueItemSqlite({ ...item, imageBase64: fileRef }).catch(() => false);
            }
          });
        }
        return { ok: true, item };
      },

      removeOcrDraft: id => {
        const target = get().pendingDrafts.find(d => d.id === id);
        if (target?.imageBase64) {
          void deleteOffloadedMediaFile(target.imageBase64);
        }
        set(state => ({
          pendingDrafts: state.pendingDrafts.filter(d => d.id !== id),
        }));
        void deleteOcrQueueItemSqlite(id).catch(() => false);
      },

      setOcrDraftError: (id, error) => {
        set(state => ({
          pendingDrafts: state.pendingDrafts.map(d =>
            d.id === id ? { ...d, lastError: error } : d
          ),
        }));
        void updateOcrQueueErrorSqlite(id, error).catch(() => false);
      },

      clearOcrQueue: () => {
        for (const d of get().pendingDrafts) {
          if (d.imageBase64) {
            void deleteOffloadedMediaFile(d.imageBase64);
          }
        }
        set({ pendingDrafts: [] });
        void clearOcrQueueSqlite().catch(() => false);
      },

      hydrateFromSqlite: async () => {
        await migrateLegacyAsyncOcrQueueToSqlite(OCR_QUEUE_STORAGE_KEY).catch(() => 0);
        const rows = await loadOcrQueueFromSqlite().catch(() => null);
        if (!rows || rows.length === 0) return;

        const current = get().pendingDrafts;
        const sqlById = new Map(rows.map(r => [r.id, r]));
        const seen = new Set<string>();
        const merged: PendingOcrQueueItem[] = current.map(existing => {
          seen.add(existing.id);
          const sqlRow = sqlById.get(existing.id);
          if (!sqlRow) return existing;
          return {
            ...existing,
            ...(sqlRow.image_base64 && !existing.imageBase64
              ? { imageBase64: sqlRow.image_base64 }
              : {}),
            ...(sqlRow.mime_type && !existing.mimeType ? { mimeType: sqlRow.mime_type } : {}),
            ...(sqlRow.invoice_text && !existing.text ? { text: sqlRow.invoice_text } : {}),
          };
        });

        for (const r of rows) {
          if (seen.has(r.id)) continue;
          merged.push({
            id: r.id,
            idempotencyKey: r.idempotency_key,
            mode: r.mode === 'text' ? 'text' : 'image',
            ...(r.image_base64 ? { imageBase64: r.image_base64 } : {}),
            ...(r.mime_type ? { mimeType: r.mime_type } : {}),
            ...(r.invoice_text ? { text: r.invoice_text } : {}),
            createdAt: Number(r.created_at) || Date.now(),
            lastError: r.last_error ?? null,
          });
        }

        set({ pendingDrafts: merged });
      },
    }),
    {
      name: OCR_QUEUE_STORAGE_KEY,
      storage: createJSONStorage(() => AsyncStorage),
      // NEVER persist multi-MB imageBase64 inside AsyncStorage (Android 2MB CursorWindow / 6MB RKStorage limit).
      // Full image drafts live safely in SQLite `ocr_queue_local`; only tiny text drafts remain as fallback.
      partialize: state => ({
        pendingDrafts: state.pendingDrafts
          .filter(d => d.mode === 'text')
          .map(({ imageBase64: _stripped, ...rest }) => rest),
      }),
    }
  )
);
