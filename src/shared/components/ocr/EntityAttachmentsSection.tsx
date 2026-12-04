import React, { useEffect, useState } from 'react';
import { FileText, Paperclip, Eye, Trash2 } from 'lucide-react';
import { AiAPI, getApiBase, getApiToken } from '../../../api/client';
import { notify } from '../../notify';

export interface AttachmentRow {
  id: string;
  entity_type: string;
  entity_id: string;
  file_path: string;
  file_hash: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

export interface AttachmentQueryTarget {
  entityType: string;
  entityId: string | number;
}

interface EntityAttachmentsSectionProps {
  targets: AttachmentQueryTarget[];
  isActive?: boolean;
  hideWhenEmpty?: boolean;
  title?: string;
}

export const EntityAttachmentsSection: React.FC<EntityAttachmentsSectionProps> = ({
  targets,
  isActive = true,
  hideWhenEmpty = true,
  title = 'المرفقات الرقمية المؤرشفة',
}) => {
  const [attachments, setAttachments] = useState<AttachmentRow[]>([]);
  const [loadedKey, setLoadedKey] = useState<string>('');

  const targetsKey = targets.map(t => `${t.entityType}:${String(t.entityId)}`).join('|');
  const isLoading =
    !hideWhenEmpty &&
    isActive &&
    targets.length > 0 &&
    typeof AiAPI?.getAttachments === 'function' &&
    loadedKey !== targetsKey;

  useEffect(() => {
    if (!isActive || targets.length === 0 || typeof AiAPI?.getAttachments !== 'function') {
      return;
    }

    let cancelled = false;
    const queries = targets.map(t => AiAPI.getAttachments(t.entityType, t.entityId));
    void Promise.allSettled(queries).then(results => {
      if (cancelled) return;
      const merged = new Map<string, AttachmentRow>();
      for (const res of results) {
        if (
          res.status === 'fulfilled' &&
          res.value?.success &&
          Array.isArray(res.value.attachments)
        ) {
          for (const att of res.value.attachments as AttachmentRow[]) {
            if (att?.id) merged.set(att.id, att);
          }
        }
      }
      const list = Array.from(merged.values());
      setAttachments(prev => (list.length === 0 && prev.length === 0 ? prev : list));
      if (!hideWhenEmpty) {
        setLoadedKey(targetsKey);
      }
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActive, targetsKey, hideWhenEmpty]);

  const handleViewAttachment = async (att: AttachmentRow) => {
    try {
      const token = getApiToken();
      const url = `${getApiBase()}/api/ocr/attachments/${encodeURIComponent(att.id)}/file`;
      const res = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      window.open(objectUrl, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
    } catch {
      notify.error('تعذر فتح المرفق الرقمي.');
    }
  };

  const handleDeleteAttachment = async (attId: string) => {
    if (typeof AiAPI?.deleteAttachment !== 'function') return;
    try {
      const res = await AiAPI.deleteAttachment(attId);
      if (res?.success) {
        setAttachments(prev => prev.filter(a => a.id !== attId));
        notify.success('تم حذف المرفق بنجاح.');
      } else {
        notify.error(res?.error || 'تعذر حذف المرفق.');
      }
    } catch {
      notify.error('تعذر حذف المرفق.');
    }
  };

  if (attachments.length === 0) {
    if (hideWhenEmpty) return null;
    return (
      <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 text-center text-xs text-slate-500 dark:text-slate-400">
        {isLoading ? 'جاري جلب المرفقات الرقمية...' : 'لا توجد مرفقات رقمية مرتبطة بهذا السجل.'}
      </div>
    );
  }

  return (
    <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 space-y-2.5">
      <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-200">
        <Paperclip size={14} className="text-indigo-600 dark:text-indigo-400" />
        <span>
          {title} ({attachments.length})
        </span>
      </div>
      <div className="space-y-2">
        {attachments.map(att => (
          <div
            key={att.id}
            className="flex items-center justify-between bg-white dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-xl px-3 py-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <FileText size={14} className="text-slate-400 shrink-0" />
              <span className="font-mono text-slate-700 dark:text-slate-200 truncate">
                {att.mime_type} ({Math.max(1, Math.round((att.file_size || 0) / 1024))} KB)
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleViewAttachment(att)}
                className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold hover:bg-indigo-100 flex items-center gap-1"
              >
                <Eye size={12} />
                عرض
              </button>
              <button
                type="button"
                onClick={() => handleDeleteAttachment(att.id)}
                className="p-1 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                title="حذف المرفق"
                aria-label="حذف المرفق"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
