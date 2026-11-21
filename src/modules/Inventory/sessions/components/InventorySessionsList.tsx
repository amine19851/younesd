import React from 'react';
import { formatDZD } from '../../../../shared/utils/format';
import type { InventorySession } from '../types';
import { Badge } from '../../../../shared/components/ui/Badge';
import { CardBody } from '../../../../shared/components/ui/Card';
import { Clock, User } from 'lucide-react';

interface Props {
  sessions: InventorySession[];
  onViewDetail: (sessionId: string) => void;
}

export const InventorySessionsList = ({ sessions, onViewDetail }: Props) => {
  if (sessions.length === 0) {
    return (
      <div className="py-12 text-center bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800">
        <p className="text-slate-500 dark:text-slate-400 font-medium">
          لا توجد جلسات جرد مسجلة بعد.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {sessions.map((session: InventorySession) => (
        <div
          key={session.sessionId}
          className="bg-white dark:bg-slate-900 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-800 overflow-hidden cursor-pointer hover:border-indigo-300 dark:hover:border-indigo-600 transition-colors"
          onClick={() => onViewDetail(session.sessionId)}
        >
          <CardBody className="p-5">
            <div className="flex justify-between items-start mb-4">
              <div>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 mb-1">
                  {session.sessionId}
                </p>
                <div className="flex items-center gap-2 text-sm font-bold text-slate-700 dark:text-slate-300">
                  <User size={14} className="text-slate-400 dark:text-slate-500" />
                  {session.created_by}
                </div>
              </div>
              <Badge
                variant={
                  session.totalValueDiff < 0
                    ? 'danger'
                    : session.totalValueDiff > 0
                      ? 'success'
                      : 'neutral'
                }
              >
                {session.totalValueDiff === 0 ? 'مطابق' : 'فروقات'}
              </Badge>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-4">
              <Clock size={14} />
              {new Date(session.started_at).toLocaleString('ar-DZ')}
            </div>

            <div className="flex justify-between items-end pt-4 border-t border-slate-100 dark:border-slate-800">
              <div>
                <p className="text-xs text-slate-500 dark:text-slate-400">العناصر المجردة</p>
                <p className="font-black text-slate-800 dark:text-slate-100">{session.itemCount}</p>
              </div>
              <div className="text-left">
                <p className="text-xs text-slate-500 dark:text-slate-400">فرق القيمة</p>
                <p
                  className={`font-black ${session.totalValueDiff < 0 ? 'text-rose-600 dark:text-rose-400' : session.totalValueDiff > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-800 dark:text-slate-100'}`}
                >
                  {formatDZD(session.totalValueDiff)}
                </p>
              </div>
            </div>
          </CardBody>
        </div>
      ))}
    </div>
  );
};
