import React from 'react';
import { WifiOff, RefreshCw } from 'lucide-react';
import { useUnsentCount } from '../db/outbox';
import { useServerConnection } from '../hooks/useServerConnection';

export interface UnsentSalesBadgeProps {
  lang?: 'ar' | 'fr';
  count?: number; // Optional override for testing or manual control
  isOnline?: boolean; // Optional override for testing or manual control
  className?: string;
  onClick?: () => void;
}

export function UnsentSalesBadge({
  lang = 'ar',
  count,
  isOnline: isOnlineProp,
  className = '',
  onClick,
}: UnsentSalesBadgeProps) {
  const liveCount = useUnsentCount();
  const serverConn = useServerConnection();

  const unsentCount = count !== undefined ? count : liveCount;
  const isOnline = isOnlineProp !== undefined ? isOnlineProp : serverConn.isOnline;

  // Hidden when unsentCount is 0 or negative
  if (unsentCount <= 0) {
    return null;
  }

  const isServerUnreachable = !isOnline;

  const text =
    lang === 'ar'
      ? `⚠️ ${unsentCount} مبيعات بانتظار الإرسال`
      : `⚠️ ${unsentCount} vente(s) en attente d'envoi`;

  return (
    <div
      role="status"
      aria-live="polite"
      onClick={onClick}
      data-testid="unsent-sales-badge"
      className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-black shadow-sm transition-all border whitespace-nowrap shrink-0 ${
        isServerUnreachable
          ? 'bg-rose-600 text-white border-rose-700 animate-pulse'
          : 'bg-amber-100 dark:bg-amber-950/70 text-amber-900 dark:text-amber-200 border-amber-300 dark:border-amber-700'
      } ${onClick ? 'cursor-pointer hover:opacity-90' : ''} ${className}`}
      title={
        isServerUnreachable
          ? lang === 'ar'
            ? 'الخادم غير متصل — المبيعات محفوظة محلياً في الصندوق الصادر'
            : 'Serveur inaccessible — ventes en attente localement'
          : lang === 'ar'
            ? 'المبيعات في قائمة الانتظار للمزامنة مع الخادم'
            : 'Ventes en attente de synchronisation'
      }
    >
      {isServerUnreachable ? (
        <WifiOff size={14} className="shrink-0 text-white" />
      ) : (
        <RefreshCw size={14} className="shrink-0 text-amber-700 dark:text-amber-300 animate-spin" />
      )}
      <span>{text}</span>
    </div>
  );
}
