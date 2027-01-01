import { apiFetch } from './client';
import { db } from '../db/database';
import type { ErpDocument } from '../shared/types';
import {
  ReportSummarySchema,
  ValuationSchema,
  MovementsSchema,
  TopProductsSchema,
  LowStockResponseSchema,
} from '../schemas/reports';

export type ReportFilters = {
  from: string;
  to: string;
  sortBy?: 'profit' | 'revenue' | 'qty';
};

const qs = (f: ReportFilters) => {
  const p = new URLSearchParams();
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
  if (f.sortBy) p.set('sortBy', f.sortBy);
  const s = p.toString();
  return s ? `?${s}` : '';
};

const REPORT_FETCH_OPTIONS = { timeoutMs: 35000, retries: 0 } as const;

export const fetchSummary = async (f: ReportFilters) =>
  ReportSummarySchema.parse(await apiFetch(`/api/reports/summary${qs(f)}`, REPORT_FETCH_OPTIONS));

export const fetchValuation = async (f: ReportFilters) =>
  ValuationSchema.parse(await apiFetch(`/api/reports/valuation${qs(f)}`, REPORT_FETCH_OPTIONS));

export const fetchMovements = async (f: ReportFilters) =>
  MovementsSchema.parse(await apiFetch(`/api/reports/movements${qs(f)}`, REPORT_FETCH_OPTIONS));

export const fetchTopProducts = async (f: ReportFilters) =>
  TopProductsSchema.parse(
    await apiFetch(`/api/reports/top-products${qs(f)}`, REPORT_FETCH_OPTIONS)
  );

export const fetchLowStock = async () =>
  LowStockResponseSchema.parse(await apiFetch('/api/reports/low-stock', REPORT_FETCH_OPTIONS));

interface PaginatedDocumentsResponse {
  items?: ErpDocument[];
  hasMore?: boolean;
  nextCursor?: { before?: string; lastId?: string } | null;
}

export interface ErpDocumentsDetailedResult {
  documents: ErpDocument[];
  offlineIds: Set<string>;
  serverUnavailable: boolean;
}

export const fetchErpDocumentsDetailed = async (
  f?: ReportFilters
): Promise<ErpDocumentsDetailedResult> => {
  const serverMap = new Map<string, ErpDocument>();
  let serverFailed = false;
  let lastError: unknown = null;

  try {
    let cursor: { before?: string; lastId?: string } | null = null;
    for (let page = 0; page < 20; page++) {
      const params = new URLSearchParams({ excludeCarts: '1', paginated: '1', limit: '500' });
      if (f?.from) params.set('from', f.from);
      if (f?.to) params.set('to', f.to);
      if (cursor?.before) params.set('before', cursor.before);
      if (cursor?.lastId) params.set('last_id', cursor.lastId);

      const resp = await apiFetch<ErpDocument[] | PaginatedDocumentsResponse>(
        `/api/documents?${params.toString()}`,
        REPORT_FETCH_OPTIONS
      );

      if (Array.isArray(resp)) {
        for (const d of resp) serverMap.set(d.id, d);
        break;
      }

      const items = Array.isArray(resp?.items) ? resp.items : [];
      for (const d of items) serverMap.set(d.id, d);
      if (!resp?.hasMore || !resp?.nextCursor) break;
      cursor = resp.nextCursor;
    }
  } catch (err) {
    serverFailed = true;
    lastError = err;
  }

  let localDocs: ErpDocument[] = [];
  try {
    localDocs = await db.documents.toArray();
  } catch {
    localDocs = [];
  }

  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (serverFailed && localDocs.length === 0 && !isBrowserOffline) {
    throw lastError instanceof Error ? lastError : new Error('تعذر جلب الفواتير من الخادم');
  }

  const offlineIds = new Set<string>();
  const merged = new Map<string, ErpDocument>(serverMap);
  for (const d of localDocs) {
    if (!serverMap.has(d.id)) {
      offlineIds.add(d.id);
    }
    if (!merged.has(d.id)) {
      merged.set(d.id, d);
    }
  }

  return {
    documents: Array.from(merged.values()),
    offlineIds,
    serverUnavailable: serverFailed,
  };
};

export const fetchErpDocuments = async (f?: ReportFilters): Promise<ErpDocument[]> => {
  const { documents } = await fetchErpDocumentsDetailed(f);
  return documents;
};
