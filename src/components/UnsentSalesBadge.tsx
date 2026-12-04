import React from 'react';
import { WifiOff, RefreshCw, ShieldAlert } from 'lucide-react';
import { useUnsentCount } from '../db/outbox';
import { useOutboxDeadletterCount } from '../hooks/useOutboxDeadletterCount';
import { useServerConnection } from '../hooks/useServerConnection';

export interface UnsentSalesBadgeProps {
  lang?: 'ar' | 'fr';
  count?: number; // Optional override for testing or manual control
  deadletterCount?: number; // Optional override for testing quarantined failures
  isOnline?: boolean; // Optional override for testing or manual control
  className?: string;
  onClick?: () => void;
}

export function UnsentSalesBadge({
  lang = 'ar',
  count,
  deadletterCount: deadletterProp,
  isOnline: isOnlineProp,
  className = '',
  onClick,
}: UnsentSalesBadgeProps) {
  const liveCount = useUnsentCount();
  const liveDeadletterCount = useOutboxDeadletterCount();
  const serverConn = useServerConnection();

  const unsentCount = count !== undefined ? count : liveCount;
  const deadletterCount = deadletterProp !== undefined ? deadletterProp : liveDeadletterCount;
  const isOnline = isOnlineProp !== undefined ? isOnlineProp : serverConn.isOnline;

  // Hidden when unsentCount is 0 or negative and no deadletter items
  if (unsentCount <= 0 && deadletterCount <= 0) {
    return null;
  }

  const hasDeadletter = deadletterCount > 0;
  const isServerUnreachable = !isOnline;

  const text = hasDeadletter
    ? lang === 'ar'
      ? `🚨 ${deadletterCount} فشل مزامنة محجور${unsentCount > deadletterCount ? ` (إجمالي ${unsentCount})` : ''}`
      : `🚨 ${deadletterCount} échec(s) bloqué(s)${unsentCount > deadletterCount ? ` (${unsentCount} en file)` : ''}`
    : lang === 'ar'
      ? `⚠️ ${unsentCount} مبيعات بانتظار الإرسال`
      : `⚠️ ${unsentCount} vente(s) en attente d'envoi`;

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={onClick}
      data-testid="unsent-sales-badge"
      data-deadletter-count={deadletterCount}
      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-black shadow-sm transition-all border whitespace-nowrap shrink-0 ${
        hasDeadletter
          ? 'bg-rose-700 text-white border-rose-900 animate-pulse'
          : isServerUnreachable
            ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
            : 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
      } ${onClick ? 'cursor-pointer hover:opacity-90' : ''} ${className}`}
      title={
        hasDeadletter
          ? lang === 'ar'
            ? 'توجد عمليات رفضها الخادم وتم حجرها في الصندوق الصادر — انقر للمراجعة'
            : 'Opérations rejetées par le serveur en quarantaine — cliquez pour vérifier'
          : isServerUnreachable
            ? lang === 'ar'
              ? 'الخادم غير متصل — المبيعات محفوظة محلياً في الصندوق الصادر'
              : 'Serveur inaccessible — ventes en attente localement'
            : lang === 'ar'
              ? 'المبيعات في قائمة الانتظار للمزامنة مع الخادم'
              : 'Ventes en attente de synchronisation'
      }
    >
      {hasDeadletter ? (
        <ShieldAlert size={14} className="shrink-0 text-white" />
      ) : isServerUnreachable ? (
        <WifiOff size={14} className="shrink-0 text-white" />
      ) : (
        <RefreshCw size={14} className="shrink-0 text-amber-700 dark:text-amber-300 animate-spin" />
      )}
      <span>{text}</span>
    </div>
  );
}
