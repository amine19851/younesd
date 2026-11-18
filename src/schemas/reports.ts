import { z } from 'zod';

const cents = z.coerce.number().finite().catch(0);
const int = z.coerce.number().int().catch(0);

export const ReportSummarySchema = z
  .object({
    revenue: cents,
    cogs: cents,
    profit: cents,
    grossProfit: cents.optional(),
    netProfit: cents.optional(),
    expenses: cents.optional(),
    margin: z.coerce.number().catch(0),
    marginPercent: z.coerce.number().optional(),
    salesCount: int,
    returnsTotal: cents,
    returnsCount: int.optional(),
    linesWithoutCost: int.optional(),
    hasMissingCost: z.boolean().optional(),
    creditSalesCount: int.optional(),
    creditSalesAmount: cents.optional(),
  })
  .passthrough();

export const ValuationSchema = z.object({
  totalValue: cents,
  totalQty: int,
  categoryCount: int,
  byCategory: z.record(z.string(), z.object({ qty: int, value: cents })).catch({}),
});

export const MovementsSchema = z
  .object({
    totalIn: int,
    totalOut: int,
    count: int,
    movements: z
      .array(
        z.object({
          id: int,
          product_id: z.string().catch(''),
          productName: z.string().catch('—'),
          qty_change: int,
          posting_date: z.string(),
        })
      )
      .catch([]),
    aggregatedProducts: z
      .array(
        z.object({
          product_id: z.string().catch(''),
          productName: z.string().catch('—'),
          qty_change: int,
          total_movement: int.optional(),
        })
      )
      .optional(),
  })
  .passthrough();

export const TopProductsSchema = z.object({
  items: z
    .array(
      z.object({
        id: z
          .union([z.string(), z.number()])
          .transform(v => String(v))
          .optional(),
        name: z.string().catch('—'),
        qty: z.coerce.number().catch(0),
        revenue: cents,
        profit: cents,
      })
    )
    .catch([]),
});

export const LowStockItemSchema = z.object({
  id: z.union([z.string(), z.number()]),
  name: z.string().catch('—'),
  barcode: z.string().optional(),
  category: z.string().optional(),
  shopStock: z.coerce.number().catch(0),
  warehouseStock: z.coerce.number().catch(0),
  minStock: z.coerce.number().catch(10),
  totalStock: z.coerce.number().catch(0),
  buyPrice: z.coerce.number().catch(0),
  sellPrice: z.coerce.number().catch(0),
});

export const LowStockResponseSchema = z.object({
  count: z.number().int().catch(0),
  items: z.array(LowStockItemSchema).catch([]),
});

export type ReportSummary = z.infer<typeof ReportSummarySchema>;
export type Valuation = z.infer<typeof ValuationSchema>;
export type Movements = z.infer<typeof MovementsSchema>;
export type TopProducts = z.infer<typeof TopProductsSchema>;
export type LowStockItem = z.infer<typeof LowStockItemSchema>;
export type LowStockResponse = z.infer<typeof LowStockResponseSchema>;
