import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export const MAX_OCR_QUEUE_ITEMS = 10;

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
        return { ok: true, item };
      },

      removeOcrDraft: id =>
        set(state => ({
          pendingDrafts: state.pendingDrafts.filter(d => d.id !== id),
        })),

      setOcrDraftError: (id, error) =>
        set(state => ({
          pendingDrafts: state.pendingDrafts.map(d =>
            d.id === id ? { ...d, lastError: error } : d
          ),
        })),

      clearOcrQueue: () => set({ pendingDrafts: [] }),
    }),
    {
      name: 'younespos-ocr-queue-storage',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: state => ({ pendingDrafts: state.pendingDrafts }),
    }
  )
);
