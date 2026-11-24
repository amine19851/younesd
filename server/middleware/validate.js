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
      .min(1, 'must be a string'),
    totalAmount: z
      .number({ required_error: 'Missing required field: totalAmount' })
      .min(0, 'must be a non-negative number'),
  })
  .passthrough();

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
      .min(1, 'must be a non-empty string'),
    purchaseValue: z
      .number({ required_error: 'Missing required field: purchaseValue' })
      .min(0, 'must be a non-negative number'),
    salvageValue: z.number().min(0, 'must be non-negative').optional(),
    usefulLifeMonths: z.number().int().min(1, 'must be at least 1 month').optional(),
    paymentSource: z.enum(['cash', 'safe', 'bank']).optional(),
  })
  .passthrough();

function validateAsset(req, res, next) {
  if (!req.body) return reject(res, { message: 'Request body is required' });
  const parsed = AssetSchema.safeParse(req.body);
  if (!parsed.success) return reject(res, parsed.error);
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
};
