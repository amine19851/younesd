import React, { useEffect, useState } from 'react';
import { Play, Save } from 'lucide-react';
import { useNewSessionStore, type NewSessionState } from '../store/useNewSessionStore';
import { useStore } from '../../../../store/useStore';
import type { CountRow } from '../types';

interface Props {
  onSessionComplete: () => void;
}

export const NewSessionHeader = ({ onSessionComplete }: Props) => {
  const draft = useNewSessionStore((state: NewSessionState) => state.draft);
  const initDraft = useNewSessionStore((state: NewSessionState) => state.initDraft);
  const setReason = useNewSessionStore((state: NewSessionState) => state.setReason);
  const submitSession = useNewSessionStore((state: NewSessionState) => state.submitSession);
  const user = useStore(state => state.currentUser);

  const [inputReason, setInputReason] = useState('');

  // Auto-init session draft if none in memory (restores active unfinished draft or starts fresh)
  useEffect(() => {
    if (!draft) {
      initDraft(user?.fullName || 'unknown', 'جرد دوري');
    } else {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInputReason(draft.reason);
    }
  }, [draft, initDraft, user]);

  const handleReasonBlur = () => {
    if (inputReason !== draft?.reason) {
      setReason(inputReason);
    }
  };

  if (!draft) return null;

  const validRows = draft.rows.filter((r: CountRow) => r.diffShop !== 0 || r.diffWarehouse !== 0);
  const isSubmitting = draft.status === 'submitting';
  const canSubmit = validRows.length > 0 && !isSubmitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;

    // Sync reason one last time before submit
    setReason(inputReason);

    const success = await submitSession();
    if (success) {
      onSessionComplete();
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col md:flex-row items-center justify-between gap-4">
      <div className="flex items-center gap-4 w-full md:w-auto">
        <div className="w-12 h-12 bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 rounded-xl flex items-center justify-center shrink-0">
          <Play size={24} />
        </div>
        <div className="flex-1">
          <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">جلسة جرد جديدة</h2>
          <div className="text-sm text-slate-500 dark:text-slate-400 font-mono mt-1">
            ID: {draft.sessionId}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-4 w-full md:w-auto flex-col sm:flex-row">
        <div className="w-full sm:w-64">
          <label className="block text-xs font-bold text-slate-500 dark:text-slate-400 mb-1">
            سبب الجرد / ملاحظات
          </label>
          <input
            type="text"
            value={inputReason}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setInputReason(e.target.value)}
            onBlur={handleReasonBlur}
            disabled={isSubmitting}
            placeholder="مثال: جرد نهاية الشهر..."
            className="w-full px-4 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 disabled:opacity-50"
          />
        </div>

        <button
          onClick={handleSubmit}
          disabled={!canSubmit}
          className="w-full sm:w-auto px-6 py-3 bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:cursor-not-allowed text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 mt-4 sm:mt-0"
        >
          {isSubmitting ? (
            <>
              <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              <span>جاري الإرسال...</span>
            </>
          ) : (
            <>
              <Save size={20} />
              <span>إرسال ({validRows.length}) منتجات معدّلة</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
