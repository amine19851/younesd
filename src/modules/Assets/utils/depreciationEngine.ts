import type { FixedAsset } from '../../../shared/types/treasury';
import { toCents } from '../../../core/financial/money';

export interface AssetDepreciationCalcResult {
  assetId: string;
  assetName: string;
  monthsPassed: number;
  depreciationForPeriod: number;
  depreciationForPeriodCents: number;
  newAccumulated: number;
  newAccumulatedCents: number;
  newStatus: 'active' | 'disposed';
}

export interface BatchDepreciationPlan {
  today: string;
  items: AssetDepreciationCalcResult[];
  totalDepreciationAmount: number;
  totalDepreciationAmountCents: number;
  updatedAssets: FixedAsset[];
}

/**
 * Parses a YYYY-MM-DD (or ISO timestamp) date string into an integer month index (year * 12 + monthIndex0).
 * Reads year and month directly when YYYY-MM-DD prefix is present to avoid timezone off-by-one shifts.
 */
export function parseYearMonth(dateInput: Date | string | undefined | null): number | null {
  if (!dateInput) return null;
  if (dateInput instanceof Date) {
    if (Number.isNaN(dateInput.getTime())) return null;
    return dateInput.getFullYear() * 12 + dateInput.getMonth();
  }
  const str = String(dateInput).trim();
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(str);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    if (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12) {
      return year * 12 + (month - 1);
    }
  }
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getFullYear() * 12 + parsed.getMonth();
}

/**
 * Formats a Date into YYYY-MM-DD in Africa/Algiers local date.
 */
export function formatDateYmd(date: Date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Algiers',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().split('T')[0] ?? '';
  }
}

/**
 * Computes period depreciation for a single fixed asset.
 * - Uses full calendar months (year * 12 + month).
 * - Never exceeds remaining depreciable book value (purchaseValue - salvageValue - accumulatedDepreciation).
 * - On final month reaching usefulLifeMonths, closes out remaining dinars to eliminate rounding residuals.
 */
export function computeAssetDepreciation(
  asset: FixedAsset,
  referenceDate: Date | string = new Date()
): {
  depreciationForPeriod: number;
  newAccumulated: number;
  newStatus: 'active' | 'disposed';
  monthsPassed: number;
} {
  if (asset.status !== 'active') {
    return {
      depreciationForPeriod: 0,
      newAccumulated: asset.accumulatedDepreciation,
      newStatus: asset.status,
      monthsPassed: 0,
    };
  }

  const lastYM = parseYearMonth(asset.lastDepreciationDate || asset.purchaseDate);
  const nowYM = parseYearMonth(referenceDate);
  if (lastYM === null || nowYM === null) {
    return {
      depreciationForPeriod: 0,
      newAccumulated: asset.accumulatedDepreciation,
      newStatus: asset.status,
      monthsPassed: 0,
    };
  }

  const monthsPassed = nowYM - lastYM;
  if (
    monthsPassed <= 0 ||
    asset.usefulLifeMonths <= 0 ||
    asset.purchaseValue <= asset.salvageValue
  ) {
    return {
      depreciationForPeriod: 0,
      newAccumulated: asset.accumulatedDepreciation,
      newStatus: asset.status,
      monthsPassed: Math.max(0, monthsPassed),
    };
  }

  const depreciableAmount = asset.purchaseValue - asset.salvageValue;
  const remainingDepreciable = Math.max(0, depreciableAmount - asset.accumulatedDepreciation);
  if (remainingDepreciable <= 0) {
    return {
      depreciationForPeriod: 0,
      newAccumulated: asset.accumulatedDepreciation,
      newStatus: 'disposed',
      monthsPassed,
    };
  }

  const purchaseYM = parseYearMonth(asset.purchaseDate);
  const totalElapsedFromPurchase = purchaseYM !== null ? nowYM - purchaseYM : monthsPassed;

  // If the full useful life has elapsed, close out exact remaining depreciable amount to avoid rounding dust
  let depreciationForPeriod: number;
  if (totalElapsedFromPurchase >= asset.usefulLifeMonths) {
    depreciationForPeriod = remainingDepreciable;
  } else {
    const monthlyDepreciation = depreciableAmount / asset.usefulLifeMonths;
    const rawPeriodDepreciation = Math.round(monthlyDepreciation * monthsPassed);
    depreciationForPeriod = Math.min(rawPeriodDepreciation, remainingDepreciable);
  }

  const newAccumulated = asset.accumulatedDepreciation + depreciationForPeriod;
  const newStatus: 'active' | 'disposed' =
    newAccumulated >= depreciableAmount ? 'disposed' : 'active';

  return {
    depreciationForPeriod,
    newAccumulated,
    newStatus,
    monthsPassed,
  };
}

/**
 * Estimates monthly straight-line depreciation in DZD (rounded for display).
 */
export function estimateMonthlyDepreciation(asset: FixedAsset): number {
  if (asset.usefulLifeMonths <= 0 || asset.purchaseValue <= asset.salvageValue) return 0;
  return Math.round((asset.purchaseValue - asset.salvageValue) / asset.usefulLifeMonths);
}

/**
 * Builds the full atomic batch plan across all active fixed assets.
 */
export function buildBatchDepreciationPlan(
  assets: FixedAsset[],
  referenceDate: Date | string = new Date()
): BatchDepreciationPlan {
  const today =
    typeof referenceDate === 'string' ? referenceDate.slice(0, 10) : formatDateYmd(referenceDate);

  const items: AssetDepreciationCalcResult[] = [];
  let totalDepreciationAmount = 0;

  const updatedAssets = assets.map((asset: FixedAsset) => {
    const calc = computeAssetDepreciation(asset, referenceDate);
    if (calc.depreciationForPeriod > 0) {
      totalDepreciationAmount += calc.depreciationForPeriod;
      items.push({
        assetId: asset.id,
        assetName: asset.name,
        monthsPassed: calc.monthsPassed,
        depreciationForPeriod: calc.depreciationForPeriod,
        depreciationForPeriodCents: toCents(calc.depreciationForPeriod),
        newAccumulated: calc.newAccumulated,
        newAccumulatedCents: toCents(calc.newAccumulated),
        newStatus: calc.newStatus,
      });
      return {
        ...asset,
        accumulatedDepreciation: calc.newAccumulated,
        accumulatedDepreciationCents: toCents(calc.newAccumulated),
        lastDepreciationDate: today,
        status: calc.newStatus,
      };
    }
    return asset;
  });

  return {
    today,
    items,
    totalDepreciationAmount,
    totalDepreciationAmountCents: toCents(totalDepreciationAmount),
    updatedAssets,
  };
}
