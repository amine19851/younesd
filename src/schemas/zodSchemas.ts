import { z } from 'zod';

export const ProductSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    name: z.string().optional().catch(''),
    price: z.coerce.number().finite().nonnegative().catch(0),
    buyPrice: z.coerce.number().finite().nonnegative().catch(0),
    sellPrice: z.coerce.number().finite().nonnegative().catch(0),
  })
  .passthrough();

export const CartLineSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    name: z.string().optional().catch(''),
    price: z.coerce.number().finite().nonnegative().catch(0),
    buyPrice: z.coerce.number().finite().nonnegative().catch(0),
    qty: z.coerce.number().finite().catch(0), // Changed int to finite for decimal weights, allowed negative for returns
  })
  .passthrough();
