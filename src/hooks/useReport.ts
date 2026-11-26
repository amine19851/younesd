import { useCallback, useEffect, useState } from 'react';
import { AppError } from '../api/client';
import type { ReportFilters } from '../api/reports';
import { useStore, type AppState } from '../store/useStore';

export function useReport<T>(
  fetcher: (f: ReportFilters) => Promise<T>,
  filters: ReportFilters = { from: '', to: '' }
) {
  const lastSyncTimestamp = useStore((state: AppState) => state.lastSyncTimestamp);
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const filterString = JSON.stringify(filters);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetcher(filters);
      setData(result);
    } catch (e) {
      setError(e instanceof AppError ? e.message : 'تعذر تحميل بيانات التقرير');
      setData(null);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher, filterString]);

  useEffect(() => {
    let isMounted = true;
    const execute = async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetcher(filters);
        if (isMounted) setData(result);
      } catch (e) {
        if (isMounted) {
          setError(e instanceof AppError ? e.message : 'تعذر تحميل بيانات التقرير');
          setData(null);
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    execute();
    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher, filterString, lastSyncTimestamp]);

  return { data, isLoading, error, refetch: load };
}
