export interface AdjustmentInput {
  oldShop: number;
  oldWarehouse: number;
  countedShop: number;
  countedWarehouse: number;
  unitCost: number;
}

export interface AdjustmentResult {
  diffShop: number;
  diffWarehouse: number;
  valueDiff: number;
}

export function computeAdjustment({
  oldShop,
  oldWarehouse,
  countedShop,
  countedWarehouse,
  unitCost,
}: AdjustmentInput): AdjustmentResult {
  const diffShop = Number((countedShop - oldShop).toFixed(3));
  const diffWarehouse = Number((countedWarehouse - oldWarehouse).toFixed(3));
  const totalDiff = Number((diffShop + diffWarehouse).toFixed(3));
  const valueDiff = Math.round(totalDiff * unitCost);

  return {
    diffShop,
    diffWarehouse,
    valueDiff,
  };
}

export interface BulkReconciliationItemInput {
  systemShop: number;
  systemWarehouse: number;
  countedShop: number;
  countedWarehouse: number;
  buyPrice: number;
}

export interface BulkReconciliationSummaryResult {
  totalItems: number;
  changedItemsCount: number;
  totalSurplusQty: number;
  totalDeficitQty: number;
  netVarianceValue: number;
}

export function computeBulkReconciliationSummary(
  items: BulkReconciliationItemInput[]
): BulkReconciliationSummaryResult {
  let totalSurplusQty = 0;
  let totalDeficitQty = 0;
  let netVarianceValue = 0;
  let changedItemsCount = 0;

  items.forEach(item => {
    const diffShop = Number(item.countedShop || 0) - Number(item.systemShop || 0);
    const diffWarehouse = Number(item.countedWarehouse || 0) - Number(item.systemWarehouse || 0);
    const diff = diffShop + diffWarehouse;
    if (diffShop !== 0 || diffWarehouse !== 0) {
      changedItemsCount++;
    }
    if (diff !== 0) {
      if (diff > 0) {
        totalSurplusQty += diff;
      } else {
        totalDeficitQty += Math.abs(diff);
      }
      netVarianceValue += diff * Number(item.buyPrice || 0);
    }
  });

  return {
    totalItems: items.length,
    changedItemsCount,
    totalSurplusQty,
    totalDeficitQty,
    netVarianceValue,
  };
}
