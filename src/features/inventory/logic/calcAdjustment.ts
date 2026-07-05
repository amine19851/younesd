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
  const diffShop = countedShop - oldShop;
  const diffWarehouse = countedWarehouse - oldWarehouse;
  const valueDiff = (diffShop + diffWarehouse) * unitCost;

  return {
    diffShop,
    diffWarehouse,
    valueDiff,
  };
}
