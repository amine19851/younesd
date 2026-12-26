/**
 * server/middleware/validate.js — Robust request body validation guards.
 *
 * Each guard validates the shape and types of critical POST payloads BEFORE
 * they reach route handlers. This prevents malformed data from ever touching
 * the database layer.
 */
const { z } = require('zod');

function reject(res, error) {
  const msg = error.issues
    ? `${error.issues[0].path.join('.')}: ${error.issues[0].message}`
    : error.message;
  return res.status(400).json({ code: 'VALIDATION_ERROR', error: msg });
}

/** POST /api/checkout body guard */
const CheckoutSchema = z
  .object({
    idempotencyKey: z.string().min(1, 'must be a non-empty string ID'),
    cart: z
      .array(
        z
          .object({
            id: z.union([z.number(), z.string()]).optional(),
            qty: z.number().min(0, 'must be a non-negative number'),
          })
          .passthrough()
      )
      .optional(),
  })
  .passthrough();

function validateCheckout(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = CheckoutSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/products body guard */
const ProductSchema = z
  .object({
    name: z.string({ required_error: 'Missing required field: name' }).min(1, 'must be a string'),
    buyPrice: z.number().min(0, 'must be a non-negative number').optional(),
    sellPrice: z.number().min(0, 'must be a non-negative number').optional(),
  })
  .passthrough();

function validateProduct(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = ProductSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/customers body guard */
const CustomerSchema = z
  .object({
    name: z.string({ required_error: 'Missing required field: name' }).min(1, 'must be a string'),
    creditLimit: z.number().min(0, 'must be a non-negative number').nullable().optional(),
    creditLimitCents: z
      .number()
      .int()
      .min(0, 'must be a non-negative integer')
      .nullable()
      .optional(),
    debt: z.number().min(0, 'must be a non-negative number').nullable().optional(),
    currentDebtCents: z
      .number()
      .int()
      .min(0, 'must be a non-negative integer')
      .nullable()
      .optional(),
    loyaltyPoints: z.number().min(0, 'must be a non-negative number').nullable().optional(),
  })
  .passthrough();

function validateCustomer(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = CustomerSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** PUT /api/customers/:id body guard */
const CustomerUpdateSchema = z
  .object({
    name: z.string().min(1, 'must be a non-empty string').optional(),
    creditLimit: z.number().min(0, 'must be a non-negative number').nullable().optional(),
    creditLimitCents: z
      .number()
      .int()
      .min(0, 'must be a non-negative integer')
      .nullable()
      .optional(),
    debt: z.number().min(0, 'must be a non-negative number').nullable().optional(),
    currentDebtCents: z
      .number()
      .int()
      .min(0, 'must be a non-negative integer')
      .nullable()
      .optional(),
    loyaltyPoints: z.number().min(0, 'must be a non-negative number').nullable().optional(),
  })
  .passthrough();

function validateCustomerUpdate(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = CustomerUpdateSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/expenses body guard */
const ExpenseSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    amount: z
      .number({ required_error: 'Missing required field: amount' })
      .min(0, 'must be a non-negative number'),
    paymentSource: z.enum(['cash', 'safe', 'bank']).optional(),
    recipient: z.string().nullable().optional(),
    amountCents: z.number().int().min(0).optional(),
  })
  .passthrough();

function validateExpense(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = ExpenseSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/loans body guard */
const LoanSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    employeeName: z
      .string({ required_error: 'Missing required field: employeeName' })
      .trim()
      .min(1, 'must be a non-empty string'),
    totalAmount: z
      .number({ required_error: 'Missing required field: totalAmount' })
      .min(0, 'must be a non-negative number'),
    paidAmount: z.number().min(0, 'must be a non-negative number').optional(),
    paymentSource: z.enum(['cash', 'safe', 'bank']).optional(),
  })
  .passthrough()
  .refine(data => data.paidAmount === undefined || data.paidAmount <= data.totalAmount, {
    message: 'paidAmount cannot exceed totalAmount',
    path: ['paidAmount'],
  });

function validateLoan(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = LoanSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/assets body guard */
const AssetSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    name: z
      .string({ required_error: 'Missing required field: name' })
      .trim()
      .min(1, 'must be a non-empty string'),
    purchaseValue: z
      .number({ required_error: 'Missing required field: purchaseValue' })
      .min(0, 'must be a non-negative number'),
    salvageValue: z.number().min(0, 'must be a non-negative number').optional(),
    accumulatedDepreciation: z.number().min(0, 'must be a non-negative number').optional(),
    usefulLifeMonths: z.number().int().min(1, 'must be at least 1 month').optional(),
    paymentSource: z.enum(['cash', 'safe', 'bank']).optional(),
  })
  .passthrough()
  .refine(data => data.salvageValue === undefined || data.salvageValue <= data.purchaseValue, {
    message: 'salvageValue cannot exceed purchaseValue',
    path: ['salvageValue'],
  });

function validateAsset(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = AssetSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/assets/depreciation/batch body guard */
const DepreciationBatchSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    date: z
      .string({ required_error: 'Missing required field: date' })
      .min(1, 'must be a valid date string'),
    totalDepreciationAmount: z
      .number({ required_error: 'Missing required field: totalDepreciationAmount' })
      .positive('must be a positive number'),
    items: z
      .array(
        z.object({
          assetId: z.string().min(1, 'assetId required'),
          depreciationForPeriod: z.number().positive('must be positive'),
          newAccumulated: z.number().min(0, 'must be non-negative'),
          newStatus: z.enum(['active', 'disposed']),
        })
      )
      .min(1, 'at least one depreciation item required'),
  })
  .passthrough();

function validateDepreciationBatch(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = DepreciationBatchSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/assets/:id/dispose body guard */
const AssetDisposeSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'Missing required field: idempotencyKey' })
      .min(1, 'must be a non-empty string ID'),
    date: z.string().min(1, 'date is required').optional(),
    reason: z.string().optional(),
    writeOffAmount: z.number().min(0).optional(),
  })
  .passthrough();

function validateAssetDispose(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = AssetDisposeSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
  next();
}

/** POST /api/returns body guard */
const ReturnSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'idempotencyKey required' })
      .trim()
      .min(1, 'idempotencyKey required'),
    originalDocId: z.union([
      z.string().trim().min(1, 'originalDocId required'),
      z.number().finite('originalDocId required'),
    ]),
    items: z
      .array(
        z
          .object({
            productId: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
            returnQty: z.number().finite().optional(),
          })
          .passthrough()
      )
      .min(1, 'items array required'),
    refundMethod: z.string().nullable().optional(),
    paymentMethod: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
    restockDisposition: z.enum(['restock', 'damaged']).nullable().optional(),
    supervisorPin: z.string().nullable().optional(),
  })
  .passthrough();

const PRESERVED_RETURN_MESSAGES = new Set([
  'idempotencyKey required',
  'originalDocId required',
  'items array required',
  'cart items array required',
  'returnCart items array required',
  'saleCart items array required',
]);

function rejectReturnValidation(res, parsedError) {
  const issue = parsedError?.issues?.[0];
  let msg = 'Validation failed';
  if (issue) {
    if (PRESERVED_RETURN_MESSAGES.has(issue.message)) {
      msg = issue.message;
    } else if (issue.path?.length && issue.message !== 'Required') {
      msg = `${issue.path.join('.')}: ${issue.message}`;
    } else {
      msg = issue.message || 'Validation failed';
    }
  }
  return res.status(400).json({ success: false, code: 'VALIDATION_ERROR', error: msg });
}

function validateReturn(req, res, next) {
  if (!req.body) {
    return res
      .status(400)
      .json({ success: false, code: 'VALIDATION_ERROR', error: 'Request body is required' });
  }
  const parsed = ReturnSchema.safeParse(req.body);
  if (!parsed.success) {
    return rejectReturnValidation(res, parsed.error);
  }
  next();
}

/** POST /api/returns/quick body guard */
const QuickReturnSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'idempotencyKey required' })
      .trim()
      .min(1, 'idempotencyKey required'),
    cart: z
      .array(
        z
          .object({
            id: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
            productId: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
            barcode: z.string().trim().min(1).optional(),
            qty: z.number().finite().optional(),
            quantity: z.number().finite().optional(),
            price: z.number().finite().positive().optional(),
            priceCents: z.number().int().positive().optional(),
          })
          .passthrough()
      )
      .min(1, 'cart items array required'),
    customerId: z
      .union([z.string().trim().min(1), z.number().finite()])
      .nullable()
      .optional(),
    refundMethod: z.string().nullable().optional(),
    paymentMethod: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
    originalDocId: z.string().trim().min(1).nullable().optional(),
    globalDiscount: z.number().finite().min(0).optional(),
    globalDiscountCents: z.number().int().min(0).optional(),
  })
  .passthrough();

function validateQuickReturn(req, res, next) {
  if (!req.body) {
    return res
      .status(400)
      .json({ success: false, code: 'VALIDATION_ERROR', error: 'Request body is required' });
  }
  const parsed = QuickReturnSchema.safeParse(req.body);
  if (!parsed.success) {
    return rejectReturnValidation(res, parsed.error);
  }
  next();
}

const ExchangeLineSchema = z
  .object({
    id: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
    productId: z.union([z.string().trim().min(1), z.number().finite()]).optional(),
    barcode: z.string().trim().min(1).optional(),
    qty: z.number().finite().optional(),
    quantity: z.number().finite().optional(),
    price: z.number().finite().positive().optional(),
    priceCents: z.number().int().positive().optional(),
  })
  .passthrough();

/** POST /api/pos/exchange body guard */
const PosExchangeSchema = z
  .object({
    idempotencyKey: z
      .string({ required_error: 'idempotencyKey required' })
      .trim()
      .min(1, 'idempotencyKey required'),
    returnCart: z.array(ExchangeLineSchema).min(1, 'returnCart items array required'),
    saleCart: z.array(ExchangeLineSchema).min(1, 'saleCart items array required'),
    originalDocId: z.string().trim().min(1).nullable().optional(),
    customerId: z
      .union([z.string().trim().min(1), z.number().finite()])
      .nullable()
      .optional(),
    paymentMethod: z.string().nullable().optional(),
    refundMethod: z.string().nullable().optional(),
    amountPaid: z.number().finite().min(0).optional(),
    amountPaidCents: z.number().int().min(0).optional(),
    cardPaid: z.number().finite().min(0).optional(),
    cardPaidCents: z.number().int().min(0).optional(),
    globalDiscount: z.number().finite().min(0).optional(),
    globalDiscountCents: z.number().int().min(0).optional(),
    reason: z.string().nullable().optional(),
  })
  .passthrough();

function validatePosExchange(req, res, next) {
  if (!req.body) {
    return res
      .status(400)
      .json({ success: false, code: 'VALIDATION_ERROR', error: 'Request body is required' });
  }
  const parsed = PosExchangeSchema.safeParse(req.body);
  if (!parsed.success) {
    return rejectReturnValidation(res, parsed.error);
  }
  next();
}

module.exports = {
  validateCheckout,
  validateProduct,
  validateCustomer,
  validateCustomerUpdate,
  validateExpense,
  validateLoan,
  validateAsset,
  validateDepreciationBatch,
  validateAssetDispose,
  validateReturn,
  validateQuickReturn,
  validatePosExchange,
};
