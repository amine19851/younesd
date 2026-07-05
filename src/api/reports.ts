import { apiFetch } from './client';
import {
  ReportSummarySchema,
  ValuationSchema,
  MovementsSchema,
  TopProductsSchema,
} from '../schemas/reports';

export type ReportFilters = { from: string; to: string };

const qs = (f: ReportFilters) => {
  const p = new URLSearchParams();
  if (f.from) p.set('from', f.from);
  if (f.to) p.set('to', f.to);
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
