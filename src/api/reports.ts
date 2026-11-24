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

export const fetchSummary = async (f: ReportFilters) =>
  ReportSummarySchema.parse(await apiFetch(`/api/reports/summary${qs(f)}`));

export const fetchValuation = async (f: ReportFilters) =>
  ValuationSchema.parse(await apiFetch(`/api/reports/valuation${qs(f)}`));

export const fetchMovements = async (f: ReportFilters) =>
  MovementsSchema.parse(await apiFetch(`/api/reports/movements${qs(f)}`));

export const fetchTopProducts = async (f: ReportFilters) =>
  TopProductsSchema.parse(await apiFetch(`/api/reports/top-products${qs(f)}`));

export const fetchLowStock = async () =>
  LowStockResponseSchema.parse(await apiFetch('/api/reports/low-stock'));

export const fetchErpDocuments = async (f?: ReportFilters): Promise<ErpDocument[]> => {
  const params = new URLSearchParams({ excludeCarts: '1', limit: '5000' });
  if (f?.from) params.set('from', f.from);
  if (f?.to) params.set('to', f.to);
  const serverDocs = await apiFetch<ErpDocument[]>(`/api/documents?${params.toString()}`).catch(
    () => []
  );
  let localDocs: ErpDocument[] = [];
  try {
    localDocs = await db.documents.toArray();
  } catch {
    localDocs = [];
  }
  const map = new Map<string, ErpDocument>();
  for (const d of serverDocs) map.set(d.id, d);
  for (const d of localDocs) if (!map.has(d.id)) map.set(d.id, d);
  return Array.from(map.values());
};
