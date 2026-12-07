import React, { useState } from 'react';
import { useStore } from '../store/useStore';
import { useBackupStatus } from '../hooks/useBackupStatus';
import { translations } from '../data/translations';
import { BackupStatus } from '../api/client';

export function getBackupBannerState(status: BackupStatus | null): {
  level: 'none' | 'red' | 'amber' | 'info';
  code:
    'LOCAL_STALE' | 'OFFSITE_ERROR' | 'CLOUD_ERROR' | 'OFFSITE_STALE' | 'OFFSITE_MISSING' | null;
  hours?: number;
  days?: number;
  reason?: 'NOT_FOUND' | 'INVALID' | 'CORRUPTED' | 'OTHER';
} {
  if (!status) return { level: 'none', code: null };

  if (status.localStale) {
    return {
      level: 'red',
      code: 'LOCAL_STALE',
      hours: status.localAgeHours !== null ? Math.floor(status.localAgeHours) : undefined,
    };
  }

  if (
    status.offsiteConfigured &&
    status.lastOffsiteError &&
    (status.lastOffsiteCopyAt === null ||
      (status.lastOffsiteErrorAt !== null && status.lastOffsiteErrorAt > status.lastOffsiteCopyAt))
  ) {
    let reason: 'NOT_FOUND' | 'INVALID' | 'CORRUPTED' | 'OTHER' = 'OTHER';
    if (status.lastOffsiteError.startsWith('OFFSITE_DIR_NOT_FOUND')) reason = 'NOT_FOUND';
    else if (status.lastOffsiteError.startsWith('OFFSITE_DIR_INVALID')) reason = 'INVALID';
    else if (status.lastOffsiteError.startsWith('OFFSITE_CORRUPTED')) reason = 'CORRUPTED';

    return {
      level: 'amber',
      code: 'OFFSITE_ERROR',
      reason,
    };
  }

  if (
    status.cloudConfigured &&
    status.lastCloudError &&
    (!status.lastCloudSyncAt ||
      (status.lastCloudErrorAt != null && status.lastCloudErrorAt > status.lastCloudSyncAt))
  ) {
    return {
      level: 'amber',
      code: 'CLOUD_ERROR',
    };
  }

  if (status.offsiteConfigured && status.offsiteStale) {
    return {
      level: 'amber',
      code: 'OFFSITE_STALE',
      days: status.offsiteAgeHours !== null ? Math.floor(status.offsiteAgeHours / 24) : undefined,
    };
  }

  if (status.offsiteMissing) {
    return {
      level: 'info',
      code: 'OFFSITE_MISSING',
    };
  }

  return { level: 'none', code: null };
}

export function BackupStatusBanner({ lang }: { lang: 'ar' | 'fr' }) {
  const role = useStore(state => state.currentUser?.role?.name);
  const enabled = role === 'admin' || role === 'manager';
  const { status } = useBackupStatus(enabled);
  const [dismissed, setDismissed] = useState(() => {
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage.getItem('backupBannerInfoDismissed') === 'true';
    }
    return false;
  });

  const state = getBackupBannerState(status);

  if (state.level === 'none') return null;
  if (state.level === 'info' && dismissed) return null;

  const t = translations[lang].backupBanner;
  let text = '';

  if (state.code === 'LOCAL_STALE') {
    text =
      state.hours !== undefined
        ? t.localStaleWithHours.replace('{hours}', String(state.hours))
        : t.localStaleNoHours;
  } else if (state.code === 'OFFSITE_ERROR') {
    if (state.reason === 'NOT_FOUND') text = t.offsiteErrorNotFound;
    else if (state.reason === 'INVALID') text = t.offsiteErrorInvalid;
    else if (state.reason === 'CORRUPTED') text = t.offsiteErrorCorrupted;
    else text = t.offsiteErrorOther;
  } else if (state.code === 'CLOUD_ERROR') {
    text = t.cloudError;
  } else if (state.code === 'OFFSITE_STALE') {
    text =
      state.days !== undefined
        ? t.offsiteStaleWithDays.replace('{days}', String(state.days))
        : t.offsiteStaleNever;
  } else if (state.code === 'OFFSITE_MISSING') {
    text = t.offsiteMissing;
  }

  const handleDismiss = () => {
    setDismissed(true);
    sessionStorage.setItem('backupBannerInfoDismissed', 'true');
  };

  const isRtl = translations[lang].dir === 'rtl';

  let bgClass = '';
  let textClass = '';
  let borderClass = '';
  let roleAttr: 'alert' | 'status' = 'status';

  if (state.level === 'red') {
    bgClass = 'bg-red-600';
    textClass = 'text-white';
    roleAttr = 'alert';
  } else if (state.level === 'amber') {
    bgClass = 'bg-amber-100 dark:bg-amber-950/80';
    textClass = 'text-amber-900 dark:text-amber-200';
    borderClass = 'border-b border-amber-300 dark:border-amber-800';
  } else {
    bgClass = 'bg-slate-200 dark:bg-slate-700';
    textClass = 'text-slate-800 dark:text-slate-200';
  }

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className={`shrink-0 px-4 py-1.5 text-sm flex items-center justify-between font-medium ${bgClass} ${textClass} ${borderClass}`.trim()}
      role={roleAttr}
    >
      <span>{text}</span>
      {state.level === 'info' && (
        <button
          onClick={handleDismiss}
          className={`${isRtl ? 'mr-4' : 'ml-4'} hover:opacity-75 focus:outline-none underline`}
          aria-label={t.dismiss}
        >
          {t.dismiss}
        </button>
      )}
    </div>
  );
}
