import { useCallback, useEffect, useState } from 'react';
import { AppError } from '../api/client';
import type { ReportFilters } from '../api/reports';

export function useReport<T>(fetcher: (f: ReportFilters) => Promise<T>, filters: ReportFilters) {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetcher(filters);
      setData(result);
    } catch (e) {
      setError(e instanceof AppError ? e.message : 'تعذّر تحميل التقرير');
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [fetcher, filters]);

  useEffect(() => {
    const execute = async () => await load();
    execute();
  }, [load]);

  return { data, isLoading, error, refetch: load };
}
