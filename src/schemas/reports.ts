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

export const MovementsSchema = z.object({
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
});

export const TopProductsSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().catch('—'),
        qty: int,
        revenue: cents,
        profit: cents,
      })
    )
    .catch([]),
});

export type ReportSummary = z.infer<typeof ReportSummarySchema>;
export type Valuation = z.infer<typeof ValuationSchema>;
export type Movements = z.infer<typeof MovementsSchema>;
export type TopProducts = z.infer<typeof TopProductsSchema>;
