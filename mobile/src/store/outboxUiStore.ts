import { create } from 'zustand';

export type ToastTone = 'info' | 'success' | 'warning' | 'danger';

export interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  durationMs: number;
}

interface OutboxUiState {
  outboxRevision: number;
  bumpOutboxRevision: () => void;
  toast: ToastItem | null;
  showToast: (opts: {
    message: string;
    tone?: ToastTone;
    actionLabel?: string;
    onAction?: () => void;
    durationMs?: number;
  }) => string;
  dismissToast: (id?: string) => void;
}

let toastSeq = 0;

export const useOutboxUiStore = create<OutboxUiState>(set => ({
  outboxRevision: 0,
  bumpOutboxRevision: () => set(state => ({ outboxRevision: state.outboxRevision + 1 })),
  toast: null,
  showToast: ({ message, tone = 'info', actionLabel, onAction, durationMs = 2800 }) => {
    toastSeq += 1;
    const id = `toast-${Date.now()}-${toastSeq}`;
    set({
      toast: {
        id,
        message,
        tone,
        actionLabel,
        onAction,
        durationMs,
      },
    });
    return id;
  },
  dismissToast: id =>
    set(state => {
      if (!state.toast) return state;
      if (id && state.toast.id !== id) return state;
      return { toast: null };
    }),
}));

export function bumpOutboxRevision(): void {
  useOutboxUiStore.getState().bumpOutboxRevision();
}

export function showMobileToast(opts: {
  message: string;
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}): string {
  return useOutboxUiStore.getState().showToast(opts);
}
