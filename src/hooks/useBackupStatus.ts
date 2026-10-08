import { useState, useEffect } from 'react';
import { SystemAPI, BackupStatus } from '../api/client';

export function useBackupStatus(enabled: boolean) {
  const [status, setStatus] = useState<BackupStatus | null>(null);

  useEffect(() => {
    if (!enabled) return;

    let mounted = true;

    async function fetchStatus() {
      try {
        const data = await SystemAPI.getBackupStatus();
        if (mounted) {
          setStatus(data);
        }
      } catch {
        // on ANY error, keep the last good status and never throw/toast
        // Just silently fail the poll
      }
    }

    fetchStatus();

    const intervalId = setInterval(
      () => {
        fetchStatus();
      },
      10 * 60 * 1000
    ); // 10 minutes

    return () => {
      mounted = false;
      clearInterval(intervalId);
    };
  }, [enabled]);

  return { status: enabled ? status : null };
}
