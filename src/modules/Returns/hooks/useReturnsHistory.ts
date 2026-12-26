import { useState, useEffect, useCallback, useMemo } from 'react';
import { DocumentsAPI } from '../../../api/client';
import type { ErpDocument } from '../../../shared/types';
import { parseSaleTimestampUtc, resolveReturnWindowHours } from './useReturn';
import { useStore, type AppState } from '../../../store/useStore';
import type {
  ReturnHistoryItem,
  ReturnsHistoryFilter,
  ReturnsSummaryStats,
  EligibleSaleSummary,
  RefundMethod,
  RestockDisposition,
} from '../types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * HOUR_MS;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const THIRTY_DAYS_MS = 30 * ONE_DAY_MS;

export function useReturnsHistory(enabled = true) {
  const rawWindowHours = useStore(
    (state: AppState) => (state.settings as Record<string, unknown> | undefined)?.returnWindowHours
  );
  const returnWindowHours = resolveReturnWindowHours(rawWindowHours);
  const [history, setHistory] = useState<ReturnHistoryItem[]>([]);
  const [eligibleSales, setEligibleSales] = useState<EligibleSaleSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(enabled);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchedAt, setLastFetchedAt] = useState<number>(0);
  const [todayIsoDate, setTodayIsoDate] = useState<string>('');
  const [filter, setFilter] = useState<ReturnsHistoryFilter>({
    dateRange: 'today',
    search: '',
  });
  const [refreshToken, setRefreshToken] = useState<number>(0);

  const refresh = useCallback(() => {
    setRefreshToken(r => r + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    let isCancelled = false;

    // Run fetch in a microtask to avoid calling setState synchronously in the effect body
    void Promise.resolve().then(async () => {
      if (isCancelled) return;
      setLoading(true);
      setError(null);

      try {
        const [rawReturns, rawSales] = await Promise.all([
          DocumentsAPI.getAll({ type: 'return', limit: 300 }),
          DocumentsAPI.getAll({ type: 'sale', limit: 300 }),
        ]);
        if (isCancelled) return;

        const dedupeById = (docs: ErpDocument[]) => {
          const seen = new Set<string>();
          return docs.filter(d => {
            if (!d?.id || seen.has(d.id)) return false;
            seen.add(d.id);
            return true;
          });
        };

        const now = Date.now();
        setLastFetchedAt(now);
        const algiersToday = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Africa/Algiers',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date(now));
        setTodayIsoDate(algiersToday);

        // 1) Parse active customer returns (exclude cancelled returns and supplier returns)
        const parsedReturns: ReturnHistoryItem[] = [];
        const returnDocs = dedupeById(Array.isArray(rawReturns) ? rawReturns : []).filter(
          d => d.type === 'return' && d.status !== 'cancelled' && d.status !== 'ملغاة'
        );

        for (const d of returnDocs) {
          let detailsObj: Record<string, unknown> = {};
          if (typeof d.details === 'string') {
            try {
              const parsed = JSON.parse(d.details) as unknown;
              detailsObj = isRecord(parsed) ? parsed : {};
            } catch {
              /* ignore */
            }
          } else if (isRecord(d.details)) {
            detailsObj = d.details;
          }

          let metaObj: Record<string, unknown> = {};
          if (typeof d.metadata === 'string') {
            try {
              const parsed = JSON.parse(d.metadata) as unknown;
              metaObj = isRecord(parsed) ? parsed : {};
            } catch {
              /* ignore */
            }
          } else if (isRecord(d.metadata)) {
            metaObj = d.metadata;
          }

          if (
            metaObj.supplierId != null ||
            detailsObj.supplierId != null ||
            detailsObj.source === 'Supplier Return'
          ) {
            continue;
          }

          const itemsRaw = Array.isArray(detailsObj.items) ? detailsObj.items : [];
          const items = itemsRaw.map((it: unknown) => {
            const rec = isRecord(it) ? it : {};
            return {
              productId:
                typeof rec.productId === 'string' || typeof rec.productId === 'number'
                  ? rec.productId
                  : undefined,
              name: String(rec.name || 'منتج غير معروف'),
              returnQty: Number(rec.returnQty || 0),
              refundPrice: Number(rec.refundPrice || 0),
              lineRefund: Number(rec.lineRefund || 0),
            };
          });

          const totalItemsCount = items.reduce((acc, it) => acc + (it.returnQty || 0), 0);

          parsedReturns.push({
            id: d.id,
            originalDocId: String(detailsObj.originalDocId || ''),
            date: d.date,
            amount: Number(d.amount || 0),
            customerName:
              typeof metaObj.customerName === 'string' ? metaObj.customerName : undefined,
            customerId:
              typeof metaObj.customerId === 'string' || typeof metaObj.customerId === 'number'
                ? String(metaObj.customerId)
                : undefined,
            refundMethod: (metaObj.refundMethod as RefundMethod) || 'cash',
            restockDisposition:
              detailsObj.restockDisposition === 'damaged' ||
              metaObj.restockDisposition === 'damaged'
                ? ('damaged' as RestockDisposition)
                : ('restock' as RestockDisposition),
            reason: typeof detailsObj.reason === 'string' ? detailsObj.reason : undefined,
            itemsCount: totalItemsCount,
            items,
          });
        }

        parsedReturns.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setHistory(parsedReturns);

        // 2) Parse eligible sales (within configured return window, not cancelled)
        const windowMs = returnWindowHours * HOUR_MS;
        const visibilityMs = Math.max(48 * HOUR_MS, windowMs);
        const salesDocs = dedupeById(Array.isArray(rawSales) ? rawSales : []).filter(
          d => d.type === 'sale' && d.status !== 'cancelled' && d.status !== 'ملغاة'
        );
        const eligible: EligibleSaleSummary[] = [];

        for (const s of salesDocs) {
          const saleTime = parseSaleTimestampUtc(s.date);
          const diff = now - saleTime;
          const isExpired = isNaN(saleTime) || saleTime <= 0 || diff > windowMs;
          const hoursRemaining = Math.max(0, Math.round((windowMs - diff) / HOUR_MS));

          let detailsObj: Record<string, unknown> = {};
          if (typeof s.details === 'string') {
            try {
              const parsed = JSON.parse(s.details) as unknown;
              detailsObj = isRecord(parsed) ? parsed : {};
            } catch {
              /* ignore */
            }
          } else if (isRecord(s.details)) {
            detailsObj = s.details;
          }

          let metaObj: Record<string, unknown> = {};
          if (typeof s.metadata === 'string') {
            try {
              const parsed = JSON.parse(s.metadata) as unknown;
              metaObj = isRecord(parsed) ? parsed : {};
            } catch {
              /* ignore */
            }
          } else if (isRecord(s.metadata)) {
            metaObj = s.metadata;
          }

          const cart = Array.isArray(detailsObj.cart) ? detailsObj.cart : [];

          // Only include if sale has items and is within the visibility window
          if (cart.length > 0 && diff <= visibilityMs) {
            eligible.push({
              id: s.id,
              date: s.date,
              customerName:
                typeof metaObj.customerName === 'string'
                  ? metaObj.customerName
                  : typeof detailsObj.customerName === 'string'
                    ? detailsObj.customerName
                    : undefined,
              customerId:
                typeof metaObj.customerId === 'string' || typeof metaObj.customerId === 'number'
                  ? String(metaObj.customerId)
                  : undefined,
              totalAmount: Number(s.amount || 0),
              itemsCount: cart.length,
              isExpired,
              hoursRemaining,
            });
          }
        }

        eligible.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setEligibleSales(eligible);
      } catch (e) {
        if (!isCancelled) {
          setError(e instanceof Error ? e.message : 'فشل في تحميل سجل المرتجعات');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [enabled, refreshToken, returnWindowHours]);

  // Statistics
  const summaryStats: ReturnsSummaryStats = useMemo(() => {
    let totalAmount = 0;
    let totalCount = 0;
    let todayCount = 0;
    let todayAmount = 0;
    let totalItemsCount = 0;

    for (const item of history) {
      totalAmount += item.amount;
      totalCount += 1;
      totalItemsCount += item.itemsCount;

      const itemDateStr = item.date
        ? new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Africa/Algiers',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date(parseSaleTimestampUtc(item.date)))
        : '';
      if (todayIsoDate && itemDateStr === todayIsoDate) {
        todayCount += 1;
        todayAmount += item.amount;
      }
    }

    return {
      totalAmount,
      totalCount,
      todayCount,
      todayAmount,
      totalItemsCount,
    };
  }, [history, todayIsoDate]);

  // Filtered list
  const filteredHistory = useMemo(() => {
    const referenceTimestamp = lastFetchedAt || 0;
    const query = filter.search.trim().toLowerCase();
    const algiersFmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Algiers',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });

    return history.filter(item => {
      // Date filter
      if (filter.dateRange !== 'all') {
        const itemTime = item.date ? parseSaleTimestampUtc(item.date) : 0;
        const diff = referenceTimestamp > 0 ? referenceTimestamp - itemTime : 0;

        if (filter.dateRange === 'today') {
          const itemDay = item.date ? algiersFmt.format(new Date(itemTime)) : '';
          if (todayIsoDate && itemDay !== todayIsoDate) return false;
        } else if (filter.dateRange === 'week' && diff > SEVEN_DAYS_MS) {
          return false;
        } else if (filter.dateRange === 'month' && diff > THIRTY_DAYS_MS) {
          return false;
        }
      }

      // Search filter
      if (query) {
        const matchesId = item.id.toLowerCase().includes(query);
        const matchesOrig = item.originalDocId.toLowerCase().includes(query);
        const matchesCustomer = item.customerName?.toLowerCase().includes(query) ?? false;
        const matchesReason = item.reason?.toLowerCase().includes(query) ?? false;
        if (!matchesId && !matchesOrig && !matchesCustomer && !matchesReason) {
          return false;
        }
      }

      return true;
    });
  }, [history, filter, lastFetchedAt, todayIsoDate]);

  return {
    history,
    filteredHistory,
    eligibleSales,
    loading,
    error,
    filter,
    setFilter,
    summaryStats,
    refresh,
  };
}
