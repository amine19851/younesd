const crypto = require('crypto');
const AppError = require('../errors/AppError');
const { toCents, fromCents, addCents, mulCents, subCents, requireCents } = require('../money');
const { allocateDiscountCents } = require('../discountAllocation');
const {
  settleTotalCents,
  allocateWholeDinarLineTotals,
  ceilToDinarCents,
} = require('../settlementRounding');
const checkoutLogic = require('../checkoutLogic');
const { assertValidQty, evaluateLineStock, InsufficientStockError } = require('../checkoutGuards');
const {
  findNonWholeDinarField,
  ledgerAmountFields,
  validateFinancials,
} = require('../routes/treasuryRoutes');
const { logAudit } = require('../services/auditService');
const { appendFromActor } = require('./auditLog.service');
const {
  emitDocumentsDelta,
  emitLedgerDelta,
  emitCustomersDelta,
} = require('../services/realtimeDelta');
const dbModule = require('../db');
const { getNowAlgiersStamp } = require('../utils/time');
const { getTodayAlgiers } = require('../services/profitService');
const { ShiftsRepository } = require('../repositories/shifts.repository');
const { deductBatchFEFO } = require('../services/fefoService');
const {
  getNegativeStockPolicy,
  evaluateNegativeStockPermission,
} = require('./negativeStockPolicyService');
const {
  getLoyaltyPolicy,
  calculateEarnedPoints,
  calculateRedemptionDiscountCents,
  recordLoyaltyLedgerEntry,
  reverseLoyaltyOnReturn,
  evaluatePromotions,
} = require('../services/loyaltyAndPromoService');
const {
  getTaxPolicy,
  resolveLineTaxRatePct,
  calculateExclusiveOrderTaxCents,
  finalizeOrderTaxCents,
} = require('../services/taxService');

/**
 * Batch-preloads products referenced by cart/return items (by ID, merge redirect, or barcode)
 * so transactional loops resolve products in O(1) without per-line SQLite round-trips.
 */
function preloadCartProducts(db, items) {
  const byId = new Map();
  const byBarcode = new Map();
  if (!db || !Array.isArray(items) || items.length === 0) {
    return {
      getProductForItem: () => null,
    };
  }

  const requestedIds = new Set();
  const requestedBarcodes = new Set();
  for (const item of items) {
    if (item && item.id !== undefined && item.id !== null && item.id !== '') {
      requestedIds.add(item.id);
    }
    if (item && typeof item.barcode === 'string' && item.barcode.trim()) {
      requestedBarcodes.add(item.barcode.trim());
    }
  }

  const indexRow = row => {
    if (!row) return;
    byId.set(String(row.id), row);
    if (row.barcode) byBarcode.set(String(row.barcode), row);
  };

  if (requestedIds.size > 0) {
    const idList = Array.from(requestedIds);
    const ph = idList.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM products WHERE id IN (${ph})`).all(...idList);
    rows.forEach(indexRow);

    const missingIds = idList.filter(id => !byId.has(String(id)));
    if (missingIds.length > 0) {
      try {
        const mph = missingIds.map(() => '?').join(',');
        const redirects = db
          .prepare(
            `SELECT source_id, target_id FROM product_merge_redirects WHERE source_id IN (${mph})`
          )
          .all(...missingIds);
        const targetIds = redirects
          .map(r => r.target_id)
          .filter(tid => tid !== undefined && tid !== null && !byId.has(String(tid)));
        if (targetIds.length > 0) {
          const tph = targetIds.map(() => '?').join(',');
          const tRows = db.prepare(`SELECT * FROM products WHERE id IN (${tph})`).all(...targetIds);
          tRows.forEach(indexRow);
        }
        for (const r of redirects) {
          const target = byId.get(String(r.target_id));
          if (target) byId.set(String(r.source_id), target);
        }
      } catch {
        /* ignore redirect lookup error on minimal test schemas */
      }
    }
  }

  if (requestedBarcodes.size > 0) {
    const missingBarcodes = Array.from(requestedBarcodes).filter(bc => !byBarcode.has(bc));
    if (missingBarcodes.length > 0) {
      const bph = missingBarcodes.map(() => '?').join(',');
      const bRows = db
        .prepare(`SELECT * FROM products WHERE barcode IN (${bph})`)
        .all(...missingBarcodes);
      bRows.forEach(row => {
        if (row.barcode && !byBarcode.has(String(row.barcode))) {
          byBarcode.set(String(row.barcode), row);
        }
        if (!byId.has(String(row.id))) byId.set(String(row.id), row);
      });
    }
  }

  return {
    getProductForItem(item) {
      if (!item) return null;
      if (item.id !== undefined && item.id !== null && byId.has(String(item.id))) {
        return byId.get(String(item.id));
      }
      if (typeof item.barcode === 'string' && item.barcode.trim()) {
        return byBarcode.get(item.barcode.trim()) || null;
      }
      return null;
    },
  };
}

function createSale(payload, ctx) {
  const {
    db,
    req,
    io,
    broadcastLiveTicker,
    negativeStockAuth = {
      supervisorPinSupplied: false,
      supervisorVerified: false,
      supervisor: null,
    },
  } = ctx;

  const {
    cart,
    customerId,
    paymentMethod,
    amountPaid,
    amountPaidCents,
    cardPaid,
    cardPaidCents,
    addChangeToCredit,
    idempotencyKey,
    clientTotal,
    clientTotalCents,
    globalDiscount, // M2: order-level discount in currency units (default 0)
    globalDiscountCents,
    redeemPoints = 0,
    applyPromotions = true,
    creditMarkupPct: _creditMarkupPct = 0, // Server is authoritative; client value ignored (Rule 6)
    clientDocId,
    newDoc,
    entries,
  } = payload;
  if (!idempotencyKey) throw new AppError('idempotencyKey required', 400);

  // Phase 4.0: Cents transition support
  const resolvedAmountPaidCents =
    amountPaidCents !== undefined
      ? amountPaidCents
      : amountPaid !== undefined && amountPaid !== null
        ? toCents(amountPaid)
        : undefined;
  const resolvedCardPaidCents =
    cardPaidCents !== undefined
      ? cardPaidCents
      : cardPaid !== undefined && cardPaid !== null
        ? toCents(cardPaid)
        : 0;
  const resolvedGlobalDiscountCents =
    globalDiscountCents !== undefined ? globalDiscountCents : toCents(globalDiscount || 0);
  const resolvedClientTotalCents =
    clientTotalCents !== undefined
      ? clientTotalCents
      : clientTotal !== undefined && clientTotal !== null
        ? toCents(clientTotal)
        : undefined;

  const getDuplicate = documentId => {
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(documentId);
    if (doc && typeof doc.details === 'string') {
      try {
        doc.details = JSON.parse(doc.details);
      } catch (e) {
        void e;
        /* ignore */
      }
    }
    if (doc && typeof doc.metadata === 'string') {
      try {
        doc.metadata = JSON.parse(doc.metadata);
      } catch (e) {
        void e;
        /* ignore */
      }
    }
    return doc;
  };
  const existingDoc = db
    .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
    .get(idempotencyKey);
  if (existingDoc) {
    const dupIdMap =
      clientDocId && typeof clientDocId === 'string' && clientDocId !== existingDoc.id
        ? { [clientDocId]: existingDoc.id }
        : undefined;
    return {
      success: true,
      duplicate: true,
      document: getDuplicate(existingDoc.id),
      ...(dupIdMap ? { idMap: dupIdMap } : {}),
    };
  }

  const bad1 = findNonWholeDinarField(ledgerAmountFields(newDoc, entries));
  if (bad1) {
    const err = new AppError(
      'Amount must be a whole number of dinars: ' + bad1.field,
      400,
      'NON_WHOLE_DINARS',
      bad1.field
    );
    err.value = bad1.value;
    throw err;
  }

  const bad2 = findNonWholeDinarField({
    amountPaid:
      resolvedAmountPaidCents !== undefined ? fromCents(resolvedAmountPaidCents) : undefined,
    cardPaid: resolvedCardPaidCents !== undefined ? fromCents(resolvedCardPaidCents) : undefined,
    globalDiscount: fromCents(resolvedGlobalDiscountCents),
  });
  if (bad2) {
    const err = new AppError(
      'Amount must be a whole number of dinars: ' + bad2.field,
      400,
      'NON_WHOLE_DINARS',
      bad2.field
    );
    err.value = bad2.value;
    throw err;
  }

  // CASHFLOW INTERCEPT
  if (cart && cart.length === 0 && newDoc && entries) {
    const actorRole = typeof req?.user?.role === 'string' ? req.user.role : req?.user?.role?.name;
    const isAllowedCashierCashflowAccount = account => {
      const clean = String(account || '')
        .trim()
        .toLowerCase();
      if (!clean) return false;
      if (
        [
          'cash',
          'safe',
          'bank',
          'equity',
          'owner equity',
          'revenue',
          'expense',
          'expenses',
        ].includes(clean)
      ) {
        return true;
      }
      return clean.endsWith('_expense') || clean.endsWith(' expense');
    };
    if (actorRole === 'cashier') {
      if (newDoc.type !== 'cashflow') {
        throw new AppError('Cashiers may only submit cashflow records via this path', 403);
      }
      if (!Array.isArray(entries) || entries.length === 0) {
        throw new AppError('Cashflow ledger entries are required', 400);
      }
      if (entries.some(e => !isAllowedCashierCashflowAccount(e?.account))) {
        throw new AppError('Unauthorized ledger account for cashier cashflow', 403);
      }
    }

    const val = validateFinancials(newDoc.amount, newDoc, entries, {
      allowZeroAmountEntries: true,
      allowUniformNegativeAmount: true,
      enforceTreasuryAccounts: false,
    });
    if (!val.valid) throw new AppError(val.error, 400);
    try {
      const candidateActorId = req?.user?.id ?? req?.user?.uid ?? null;
      const actorId =
        candidateActorId !== null &&
        candidateActorId !== undefined &&
        db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateActorId)
          ? candidateActorId
          : null;
      let openShiftForCashflow = null;
      if (newDoc.type === 'cashflow') {
        let meta = {};
        if (newDoc.metadata) {
          try {
            meta =
              typeof newDoc.metadata === 'string' ? JSON.parse(newDoc.metadata) : newDoc.metadata;
          } catch {
            /* ignore */
          }
        }
        if (!meta || typeof meta !== 'object' || Array.isArray(meta)) meta = {};
        delete meta.shiftId;
        const shift = actorId
          ? new (require('../repositories/shifts.repository').ShiftsRepository)(
              db
            ).findOpenShiftForCashier(actorId)
          : undefined;
        if (shift) {
          meta.shiftId = shift.id;
          openShiftForCashflow = shift;
        }
        newDoc.metadata = meta;
      }
      const docAmountCents =
        typeof newDoc.amountCents === 'number'
          ? newDoc.amountCents
          : toCents(Number(newDoc.amount) || 0);
      db.transaction(() => {
        if (newDoc.type === 'cashflow' && openShiftForCashflow) {
          const requestedCashOutCents = entries.reduce((sum, e) => {
            if (
              String(e?.account || '')
                .trim()
                .toLowerCase() !== 'cash'
            )
              return sum;
            const dCents =
              typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
            const cCents =
              typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
            return sum + Math.max(0, cCents - dCents);
          }, 0);
          if (requestedCashOutCents > 0) {
            const recon = new (require('../repositories/shifts.repository').ShiftsRepository)(
              db
            ).getShiftReconciliation(openShiftForCashflow.id);
            const availableCashCents = Math.max(0, Number(recon?.expectedCashCents || 0));
            if (requestedCashOutCents > availableCashCents) {
              throw new AppError(
                `الرصيد النقدي المتاح في درج الوردية (${fromCents(availableCashCents)} دج) لا يكفي لصرف مبلغ ${fromCents(requestedCashOutCents)} دج`,
                409,
                'INSUFFICIENT_CASH_FLOAT',
                undefined,
                {
                  availableCashCents,
                  requestedCents: requestedCashOutCents,
                  availableCash: fromCents(availableCashCents),
                  requested: fromCents(requestedCashOutCents),
                }
              );
            }
          }
        }
        db.prepare(
          'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          newDoc.id,
          newDoc.type,
          newDoc.date,
          newDoc.amount,
          docAmountCents,
          newDoc.status,
          JSON.stringify(
            typeof newDoc.details === 'string' ? { note: newDoc.details } : newDoc.details || {}
          ),
          newDoc.metadata ? JSON.stringify(newDoc.metadata) : '{}',
          idempotencyKey,
          actorId
        );

        const insertLedger = db.prepare(
          'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        );
        entries.forEach(e => {
          const dCents =
            typeof e.debitCents === 'number' ? e.debitCents : toCents(Number(e.debit) || 0);
          const cCents =
            typeof e.creditCents === 'number' ? e.creditCents : toCents(Number(e.credit) || 0);
          insertLedger.run(
            e.id,
            newDoc.date,
            e.account,
            fromCents(dCents),
            fromCents(cCents),
            dCents,
            cCents,
            e.description,
            newDoc.id
          );
        });

        // Cash pull or deposit — always sealed inside the same transaction
        if (newDoc.type === 'cashflow') {
          logAudit(
            req?.user ? req.user.username || req.user.fullName : 'system',
            'CASH_FLOW',
            'document',
            newDoc.id,
            {
              amount: newDoc.amount,
              details: newDoc.details,
            },
            req?.ip || null
          );
        }
        appendFromActor(db, {
          actor: req?.user ? req.user.username || req.user.fullName : 'system',
          actorId,
          actorRole: actorRole || null,
          action: 'POS_CASHFLOW_CREATED',
          entityType: 'document',
          entityId: newDoc.id,
          ip: req?.ip || null,
          details: {
            type: newDoc.type,
            amountCents: docAmountCents,
            entryCount: entries.length,
            idempotencyKey,
          },
        });
      })();

      emitDocumentsDelta(io, [newDoc]);
      emitLedgerDelta(io, db, newDoc.id);

      return { success: true, document: newDoc };
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(err.message, 500);
    }
  }

  try {
    let resultDoc;
    let changedProducts = [];

    // Policy: enforce server-authoritative negative stock mode (off | per_product | global).
    db.transaction(() => {
      const negativeStockPolicy = getNegativeStockPolicy(db);
      const oversoldItems = [];
      const throwNegativeStockRejection = (
        evalResult,
        { productId, productName, available, requested }
      ) => {
        if (evalResult.code === 'NEGATIVE_STOCK_FEFO_BLOCKED') {
          const e = new AppError(evalResult.message, 409, 'NEGATIVE_STOCK_FEFO_BLOCKED');
          e.productId = productId;
          e.productName = productName;
          e.available = available;
          e.requested = requested;
          throw e;
        }
        if (evalResult.code === 'NEGATIVE_STOCK_CAP_EXCEEDED') {
          const e = new AppError(evalResult.message, 409, 'NEGATIVE_STOCK_CAP_EXCEEDED');
          e.productId = productId;
          e.productName = productName;
          e.available = available;
          e.requested = requested;
          e.maxCap = evalResult.maxCap;
          e.projectedStock = evalResult.projectedStock;
          throw e;
        }
        throw new InsufficientStockError({
          productId,
          productName,
          available,
          requested,
        });
      };
      const candidateSaleActorId = req?.user?.id ?? req?.user?.uid ?? null;
      const verifiedSaleActorId =
        candidateSaleActorId !== null &&
        candidateSaleActorId !== undefined &&
        db.prepare('SELECT 1 FROM users WHERE id = ?').get(candidateSaleActorId)
          ? candidateSaleActorId
          : null;

      // Optional A4 policy: off by default (selling outside shifts allowed unless admin sets enforceOpenShift = 'true')
      if (Array.isArray(cart) && cart.length > 0 && verifiedSaleActorId !== null) {
        const enforceShiftRow = db
          .prepare("SELECT value FROM settings WHERE key = 'enforceOpenShift'")
          .get();
        const enforceOpenShift =
          enforceShiftRow?.value === 'true' || enforceShiftRow?.value === '1';
        if (enforceOpenShift) {
          const openShift = new ShiftsRepository(db).findOpenShiftForCashier(verifiedSaleActorId);
          if (!openShift) {
            throw new AppError('يجب فتح وردية قبل إتمام عملية البيع', 409, 'SHIFT_REQUIRED');
          }
        }
      }

      let cartTotalCents = 0;
      let totalCOGSCents = 0;
      const getProduct = db.prepare('SELECT * FROM products WHERE id = ?');
      const updateStock = db.prepare('UPDATE products SET shopStock = shopStock - ? WHERE id = ?');
      const upsertDailySales = db.prepare(
        'INSERT INTO product_daily_sales (productId, date, qty) VALUES (?, ?, ?) ON CONFLICT(productId, date) DO UPDATE SET qty = qty + excluded.qty'
      );
      const docId = 'DOC-SAL-' + crypto.randomUUID();
      const nowStr = getNowAlgiersStamp();
      const todayStr = getTodayAlgiers();

      let customerCategory = null;
      let verifiedCustomerRow = null;
      const hasExplicitCustomerId =
        customerId !== null && customerId !== undefined && String(customerId).trim() !== '';
      if (hasExplicitCustomerId) {
        const custRow = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
        if (!custRow) {
          throw new AppError(
            'الزبون المحدد غير موجود في قاعدة البيانات',
            404,
            'CUSTOMER_NOT_FOUND'
          );
        }
        verifiedCustomerRow = custRow;
        customerCategory = custRow.category ?? null;
      }

      const realCart = [];
      const promoCartLines = [];
      const taxPolicy = getTaxPolicy(db);
      const cartProductCache = preloadCartProducts(db, cart);
      const remainingShopStockById = new Map();
      const getLiveShopStock = productRow => {
        const key = String(productRow.id);
        if (!remainingShopStockById.has(key)) {
          remainingShopStockById.set(key, Number(productRow.shopStock) || 0);
        }
        return remainingShopStockById.get(key);
      };
      const reserveShopStock = (productRow, deltaQty) => {
        const key = String(productRow.id);
        const current = getLiveShopStock(productRow);
        const next = current - deltaQty;
        remainingShopStockById.set(key, next);
        return { before: current, after: next };
      };

      cart.forEach(item => {
        let prod = cartProductCache.getProductForItem(item);
        if (!prod) prod = getProduct.get(item.id);
        if (!prod && item.barcode) {
          prod = db.prepare('SELECT * FROM products WHERE barcode = ? LIMIT 1').get(item.barcode);
        }
        if (!prod) throw new Error(`Product ${item.id} not found`);

        const qty = assertValidQty({
          ...item,
          id: prod.id,
          productBarcode: prod.barcode,
          unitType: item.unitType ?? prod.unitType,
          isScaleProd: prod.isScale === 1,
        });

        let meta = {};
        try {
          meta = prod.metadata ? JSON.parse(prod.metadata) : {};
        } catch (e) {
          void e;
          /* ignore */
        }
        const isComposite = meta.isComposite === true && Array.isArray(meta.components);
        const isMiscOpenItem = String(prod.barcode || '').trim() === '999999999';

        let lineBuyCents = requireCents(prod, 'buyPriceCents', `منتج ${prod.name}`);
        const isVirtualMiscNoStock =
          isMiscOpenItem && Number(prod.shopStock || 0) <= 0 && lineBuyCents === 0;
        let compositeComponents = [];
        let lineOversoldMeta = null;

        if (isComposite) {
          lineBuyCents = 0; // Calculate dynamically from components
          meta.components.forEach(comp => {
            let subProd = getProduct.get(comp.productId);
            if (!subProd) {
              try {
                const redirect = db
                  .prepare('SELECT target_id FROM product_merge_redirects WHERE source_id = ?')
                  .get(comp.productId);
                if (redirect) {
                  subProd = getProduct.get(redirect.target_id);
                }
              } catch {
                /* ignore */
              }
            }
            if (!subProd) throw new Error(`Component ${comp.productId} not found`);
            const reqQty = comp.quantity * qty;
            const subBuyCents = requireCents(subProd, 'buyPriceCents', `مكوّن ${subProd.name}`);
            const currentSubStock = getLiveShopStock(subProd);
            const { before, after, isOversold } = evaluateLineStock(
              { shopStock: currentSubStock },
              reqQty
            );
            let compOversoldQty = 0;
            if (isOversold) {
              const evalRes = evaluateNegativeStockPermission(db, {
                product: subProd,
                before,
                after,
                requested: reqQty,
                policy: negativeStockPolicy,
                productDisplayName: `[مكون] ${subProd.name}`,
              });
              if (!evalRes.allowed) {
                throwNegativeStockRejection(evalRes, {
                  productId: subProd.id,
                  productName: `[مكون] ${subProd.name}`,
                  available: before,
                  requested: reqQty,
                });
              }
              compOversoldQty = evalRes.oversoldQty;
              oversoldItems.push({
                productId: subProd.id,
                productName: subProd.name,
                qty: reqQty,
                stockBefore: before,
                stockAfter: Math.round(after * 1e6) / 1e6,
                oversoldQty: evalRes.oversoldQty,
                costCents: subBuyCents,
                hasMissingCost: subBuyCents === 0,
                isComponent: true,
                parentProductId: prod.id,
                parentProductName: prod.name,
              });
            }
            reserveShopStock(subProd, reqQty);
            lineBuyCents += Math.round(subBuyCents * comp.quantity);
            compositeComponents.push({
              subProd,
              reqQty,
              subBuyCents,
              unitQty: Number(comp.quantity),
              isOversold,
              oversoldQty: compOversoldQty,
              stockBefore: before,
              stockAfter: Math.round(after * 1e6) / 1e6,
            });
          });
        } else if (!isMiscOpenItem) {
          const currentProdStock = getLiveShopStock(prod);
          const { before, after, isOversold } = evaluateLineStock(
            { shopStock: currentProdStock },
            qty
          );
          if (isOversold) {
            const evalRes = evaluateNegativeStockPermission(db, {
              product: prod,
              before,
              after,
              requested: qty,
              policy: negativeStockPolicy,
              productDisplayName: prod.name,
            });
            if (!evalRes.allowed) {
              throwNegativeStockRejection(evalRes, {
                productId: prod.id,
                productName: prod.name,
                available: before,
                requested: qty,
              });
            }
            const stockAfterRounded = Math.round(after * 1e6) / 1e6;
            lineOversoldMeta = {
              soldNegative: true,
              oversoldQty: evalRes.oversoldQty,
              stockBefore: before,
              stockAfter: stockAfterRounded,
              ...(lineBuyCents === 0 ? { hasMissingCost: true } : {}),
            };
            oversoldItems.push({
              productId: prod.id,
              productName: prod.name,
              qty,
              stockBefore: before,
              stockAfter: stockAfterRounded,
              oversoldQty: evalRes.oversoldQty,
              costCents: lineBuyCents,
              hasMissingCost: lineBuyCents === 0,
            });
          }
          reserveShopStock(prod, qty);
        }
        let lineSellCents = requireCents(prod, 'sellPriceCents', `منتج ${prod.name}`);

        const normCustCat =
          typeof customerCategory === 'string' ? customerCategory.trim().toLowerCase() : '';
        const isWholesaleCust =
          normCustCat === 'wholesale' || normCustCat === 'تاجر جملة' || normCustCat === 'جملة';
        const isSemiWholesaleCust =
          normCustCat === 'semi_wholesale' ||
          normCustCat === 'semi-wholesale' ||
          normCustCat === 'شبه جملة' ||
          normCustCat === 'نصف جملة';

        const wantsWholesale = Boolean(
          item.isWholesale || (!item.isSemiWholesale && isWholesaleCust)
        );
        const wantsSemiWholesale = Boolean(
          item.isSemiWholesale || (!item.isWholesale && isSemiWholesaleCust)
        );

        if (wantsWholesale) {
          const wsCents = prod.wholesalePriceCents ?? 0;
          if (wsCents > 0) lineSellCents = wsCents;
        } else if (wantsSemiWholesale) {
          const swCents = prod.semiWholesalePriceCents ?? 0;
          const wsCents = prod.wholesalePriceCents ?? 0;
          if (swCents > 0) lineSellCents = swCents;
          else if (wsCents > 0) lineSellCents = wsCents;
        }

        if (item.packBarcode && Array.isArray(meta.packTiers)) {
          const matchedPack = meta.packTiers.find(t => t && t.barcode === item.packBarcode);
          if (matchedPack) {
            const packCents =
              typeof matchedPack.unitPriceCents === 'number' && matchedPack.unitPriceCents > 0
                ? matchedPack.unitPriceCents
                : typeof matchedPack.unitPrice === 'number' && matchedPack.unitPrice > 0
                  ? toCents(matchedPack.unitPrice)
                  : 0;
            if (packCents > 0) lineSellCents = packCents;
          }
        }

        if (
          item.isManualPrice !== false &&
          (item.priceCents !== undefined || item.price !== undefined)
        ) {
          const customCents = item.priceCents !== undefined ? item.priceCents : toCents(item.price);
          if (customCents < lineBuyCents) {
            const e = new AppError(
              `السعر المدخل للمنتج "${prod.name}" (${fromCents(customCents)} دج) يقل عن سعر الشراء (${fromCents(lineBuyCents)} دج)`,
              400,
              'PRICE_BELOW_COST'
            );
            e.productId = prod.id;
            e.productName = prod.name;
            e.customPriceCents = customCents;
            e.buyCostCents = lineBuyCents;
            throw e;
          }
          lineSellCents = customCents;
        }

        cartTotalCents += mulCents(lineSellCents, qty);
        totalCOGSCents += mulCents(lineBuyCents, qty);

        const componentBatchAllocations = [];
        let lineBatchAllocations = [];

        if (isComposite) {
          compositeComponents.forEach(({ subProd, reqQty, subBuyCents }) => {
            updateStock.run(reqQty, subProd.id);
            const subAllocs = deductBatchFEFO(db, subProd.id, reqQty, { location: 'shop' }) || [];
            if (subAllocs.length > 0) {
              componentBatchAllocations.push({ productId: subProd.id, allocations: subAllocs });
            }
            dbModule.recordStockLedgerEntry(db, {
              productId: subProd.id,
              location: 'shop',
              qtyChange: -reqQty,
              valuationRateCents: subBuyCents,
              voucherType: 'Sales Invoice - Composite Component',
              voucherRef: docId,
              createdBy: req?.user?.username || 'system',
            });
            const updatedSub = getProduct.get(subProd.id);
            if (updatedSub) changedProducts.push(updatedSub);
          });
          // Update main composite product history only, zero stock deduction
          upsertDailySales.run(prod.id, todayStr, qty);
        } else if (isVirtualMiscNoStock) {
          upsertDailySales.run(prod.id, todayStr, qty);
        } else {
          updateStock.run(qty, prod.id);
          upsertDailySales.run(prod.id, todayStr, qty);

          // خصم FEFO من الدفعات (product_batches) إذا كانت موجودة
          lineBatchAllocations = deductBatchFEFO(db, prod.id, qty, { location: 'shop' }) || [];
        }

        const updated = getProduct.get(prod.id);
        changedProducts.push(updated);

        promoCartLines.push({
          productId: prod.id,
          barcode: prod.barcode,
          category: prod.category,
          qty,
          unitPriceCents: lineSellCents,
          lineSubtotalCents: mulCents(lineSellCents, qty),
        });

        realCart.push({
          id: prod.id,
          qty,
          price: fromCents(lineSellCents),
          cost: fromCents(lineBuyCents),
          priceCents: lineSellCents,
          costCents: lineBuyCents,
          name: prod.name,
          ...(item.packLabel ? { packLabel: item.packLabel } : {}),
          ...(item.packUnits ? { packUnits: item.packUnits } : {}),
          ...(item.packBarcode ? { packBarcode: item.packBarcode } : {}),
          ...(taxPolicy.tvaEnabled ? { taxRatePct: resolveLineTaxRatePct(meta, taxPolicy) } : {}),
          ...(isComposite
            ? {
                isComposite: true,
                components: compositeComponents.map(({ subProd, unitQty, subBuyCents }) => ({
                  productId: subProd.id,
                  name: subProd.name,
                  quantity: unitQty,
                  costCents: subBuyCents,
                })),
                ...(compositeComponents.some(c => c.isOversold)
                  ? {
                      soldNegative: true,
                      oversoldComponents: compositeComponents
                        .filter(c => c.isOversold)
                        .map(c => ({
                          productId: c.subProd.id,
                          productName: c.subProd.name,
                          oversoldQty: c.oversoldQty,
                          stockBefore: c.stockBefore,
                          stockAfter: c.stockAfter,
                        })),
                    }
                  : {}),
              }
            : {}),
          ...(lineOversoldMeta ? lineOversoldMeta : {}),
          ...(lineBatchAllocations.length > 0 ? { batchAllocations: lineBatchAllocations } : {}),
          ...(componentBatchAllocations.length > 0 ? { componentBatchAllocations } : {}),
        });
        if (!isComposite && !isVirtualMiscNoStock) {
          dbModule.recordStockLedgerEntry(db, {
            productId: prod.id,
            location: 'shop',
            qtyChange: -qty,
            valuationRateCents: lineBuyCents,
            voucherType: 'Sales Invoice',
            voucherRef: docId,
            createdBy: req?.user?.username || 'system',
          });
        }
      });

      if (
        oversoldItems.length > 0 &&
        negativeStockPolicy.requirePin &&
        !negativeStockAuth.supervisorVerified
      ) {
        const pinErrCode = negativeStockAuth.supervisorPinSupplied
          ? 'INVALID_SUPERVISOR_PIN'
          : 'NEGATIVE_STOCK_PIN_REQUIRED';
        const pinErrMsg = negativeStockAuth.supervisorPinSupplied
          ? 'رمز المشرف (PIN) غير صحيح لإتمام البيع بالسالب'
          : 'يتطلب البيع بالسالب إدخال رمز المشرف (PIN) للتأكيد';
        const pinErr = new AppError(pinErrMsg, 403, pinErrCode);
        pinErr.oversoldItems = oversoldItems;
        throw pinErr;
      }

      // === M2 + Wave C: server-authoritative discounts (manual + promotions + loyalty redemption) ===
      const subtotalCents = cartTotalCents;
      const manualDiscountCents = resolvedGlobalDiscountCents;
      if (manualDiscountCents < 0) {
        const err = new Error('discount cannot be negative');
        err.code = 'NEGATIVE_DISCOUNT';
        throw err;
      }
      if (manualDiscountCents > subtotalCents) {
        const err = new Error('discount cannot exceed subtotal');
        err.code = 'DISCOUNT_EXCEEDS_SUBTOTAL';
        throw err; // keeps authoritative total >= 0
      }

      let customerDebtCents = 0;
      let customerCreditBalanceCents = 0;
      let customerRow = verifiedCustomerRow;
      if (hasExplicitCustomerId && !customerRow) {
        customerRow = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
        if (!customerRow) {
          throw new AppError(
            'الزبون المحدد غير موجود في قاعدة البيانات',
            404,
            'CUSTOMER_NOT_FOUND'
          );
        }
      }
      if (customerRow) {
        const c = customerRow;
        customerDebtCents = requireCents(c, 'currentDebtCents', `زبون ${c.name}`);
        customerCreditBalanceCents = requireCents(c, 'creditBalanceCents', `زبون ${c.name}`);
      }

      const loyaltyPolicy = getLoyaltyPolicy(db);
      let promotionDiscountCents = 0;
      let appliedPromotions = [];
      if (subtotalCents > 0 && applyPromotions !== false) {
        const promoEval = evaluatePromotions(db, {
          cartLines: promoCartLines,
          nowDateStr: todayStr,
        });
        const maxPromoCents = Math.max(0, subtotalCents - manualDiscountCents);
        promotionDiscountCents = Math.min(maxPromoCents, promoEval.promotionDiscountCents);
        appliedPromotions = promotionDiscountCents > 0 ? promoEval.appliedPromotions : [];
      }

      const requestedRedeemPoints = Number(redeemPoints || 0);
      if (requestedRedeemPoints > 0 && (!customerId || !customerRow)) {
        throw new AppError(
          'يجب تحديد زبون مسجل لاستبدال نقاط الولاء',
          400,
          'CUSTOMER_REQUIRED_FOR_LOYALTY'
        );
      }
      if (requestedRedeemPoints > 0 && subtotalCents < 0) {
        throw new AppError(
          'لا يمكن استبدال نقاط الولاء في عملية إرجاع',
          400,
          'INVALID_LOYALTY_POINTS'
        );
      }
      const loyaltyRedemption = calculateRedemptionDiscountCents({
        redeemPoints: requestedRedeemPoints,
        availablePoints: customerRow?.loyaltyPoints || 0,
        maxDiscountableCents: Math.max(
          0,
          subtotalCents - manualDiscountCents - promotionDiscountCents
        ),
        policy: loyaltyPolicy,
      });

      const discountCents = addCents(
        manualDiscountCents,
        addCents(promotionDiscountCents, loyaltyRedemption.discountCents)
      );

      // Allocate discount across lines for return/report parity (M4/M6) & exclusive TVA evaluation.
      const lineSubtotalsCents = realCart.map(l => mulCents(l.priceCents, l.qty));
      const lineDiscountsCents = allocateDiscountCents(lineSubtotalsCents, discountCents);
      const discountedLineTotalsCents = lineSubtotalsCents.map((sub, i) =>
        subCents(sub, lineDiscountsCents[i])
      );

      const exclusiveAddedTaxCents =
        taxPolicy.tvaEnabled && taxPolicy.tvaMode === 'exclusive' && subtotalCents > 0
          ? calculateExclusiveOrderTaxCents(
              realCart.map((l, i) => ({
                taxRatePct: l.taxRatePct || 0,
                discountedLineTotalCents: discountedLineTotalsCents[i],
              })),
              taxPolicy
            ).addedTaxCents
          : 0;

      const authoritativeTotalCents = addCents(
        subCents(subtotalCents, discountCents),
        exclusiveAddedTaxCents
      );

      // === PR-F: Algerian settlement rounding (DZD) ===
      // A total that is already a whole number of dinars is left exactly as
      // announced (59 DA stays 59 DA). A total carrying centimes — which can
      // only come from weighed goods — is rounded to the nearest 5 DA,
      // because no till in Algeria can settle 335.65 DA. The signed
      // difference is recorded, never hidden.
      const settlement = settleTotalCents(authoritativeTotalCents);
      const settledTotalCents = settlement.settledTotalCents;
      const roundingAdjustmentCents = settlement.roundingAdjustmentCents;

      const belowCogs = settledTotalCents < totalCOGSCents; // allowed + logged (not blocked)

      const allocatedWholeDinarTotals = allocateWholeDinarLineTotals(
        discountedLineTotalsCents,
        settledTotalCents
      );
      realCart.forEach((l, i) => {
        l.discountAllocCents = lineDiscountsCents[i];
        l.effectiveLineTotalCents = allocatedWholeDinarTotals[i];
        l.roundingAllocCents = l.effectiveLineTotalCents - discountedLineTotalsCents[i];
      });
      const taxAmountCents = finalizeOrderTaxCents({
        realCart,
        discountedLineTotalsCents,
        settledTotalCents,
        exclusiveAddedTaxCents,
        policy: taxPolicy,
      });
      // NOTE: per-line `priceCents`/`price` stay = catalog price (unchanged) so
      // current refund/report reads are not silently altered before M4/M6.

      let amountPaidCents =
        resolvedAmountPaidCents !== undefined && resolvedAmountPaidCents !== null
          ? resolvedAmountPaidCents
          : settledTotalCents;

      if (paymentMethod === 'split' || (settledTotalCents === 0 && resolvedCardPaidCents > 0)) {
        const cashCents =
          resolvedAmountPaidCents !== undefined && resolvedAmountPaidCents !== null
            ? resolvedAmountPaidCents
            : 0;
        if (settledTotalCents > 0 && resolvedCardPaidCents > settledTotalCents) {
          const err = new Error('CARD_PAYMENT_EXCEEDS_TOTAL');
          err.code = 'CARD_PAYMENT_EXCEEDS_TOTAL';
          throw err;
        }
        amountPaidCents = cashCents + resolvedCardPaidCents;
      }

      if (amountPaidCents < 0) {
        const err = new Error('amountPaid cannot be negative');
        err.code = 'NEGATIVE_AMOUNT_PAID';
        throw err;
      }

      if (!customerId && amountPaidCents < settledTotalCents) {
        const err = new Error('UNDERPAID_ANONYMOUS');
        err.shortfall = fromCents(settledTotalCents - amountPaidCents);
        throw err;
      }

      // Authoritative creditMarkupPct strictly from SQLite settings table (Rule 6)
      let authoritativeCreditMarkupPct = 0;
      try {
        const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('creditMarkupPct');
        if (row && row.value !== null && row.value !== undefined) {
          const parsed = Number(row.value);
          if (Number.isFinite(parsed) && parsed > 0) {
            authoritativeCreditMarkupPct = parsed;
          }
        }
      } catch {
        authoritativeCreditMarkupPct = 0;
      }

      const isReturn = settledTotalCents < 0;
      const calcCents = checkoutLogic.calculateCheckout({
        cartTotal: Math.abs(settledTotalCents),
        amountPaid: amountPaidCents,
        hasCustomer: !!customerId,
        paymentMethod,
        creditMarkupPct: authoritativeCreditMarkupPct,
        customerDebt: customerDebtCents,
        customerCreditBalance: customerCreditBalanceCents,
        isReturn: isReturn,
      });

      const effectiveAddChangeToCredit = Boolean(addChangeToCredit && customerId);
      const rawEffectiveTotal = fromCents(calcCents.effectiveTotal);
      const effectiveTotal = isReturn ? -rawEffectiveTotal : rawEffectiveTotal;
      const usedCreditBalance = isReturn ? 0 : fromCents(calcCents.usedCreditBalance);
      const newDebtFromSale = isReturn ? 0 : fromCents(calcCents.newDebtFromSale);
      const cashOverpaymentToCreditCents =
        !isReturn &&
        effectiveAddChangeToCredit &&
        (paymentMethod === 'cash' || paymentMethod === 'split') &&
        amountPaidCents > calcCents.effectiveTotal
          ? subCents(amountPaidCents, calcCents.effectiveTotal)
          : calcCents.surplusToCredit;
      const applyReturnToCustomerAccount =
        isReturn && Boolean(customerRow) && (paymentMethod === 'credit' || customerDebtCents > 0);
      const surplusToCredit = isReturn
        ? applyReturnToCustomerAccount
          ? Math.abs(effectiveTotal)
          : 0
        : fromCents(cashOverpaymentToCreditCents);
      const totalCOGS = fromCents(ceilToDinarCents(totalCOGSCents));

      if (customerId && customerRow && calcCents.newDebtFromSale > 0) {
        if (customerRow.blacklist) {
          throw new AppError(
            'لا يمكن البيع بالدين لزبون مدرج في القائمة السوداء',
            400,
            'CUSTOMER_BLACKLISTED'
          );
        }
        const creditLimitCents =
          customerRow.creditLimitCents != null
            ? customerRow.creditLimitCents
            : customerRow.creditLimit != null
              ? Math.round(customerRow.creditLimit * 100)
              : 0;
        if (creditLimitCents > 0 && calcCents.finalDebt > creditLimitCents) {
          const isManagerOrAdmin =
            req && req.user && ['admin', 'manager'].includes(req.user.role?.name || req.user.role);
          if (!payload.allowOverCreditLimit || !isManagerOrAdmin) {
            const err = new AppError(
              `تجاوز الحد الائتماني المسموح به للزبون (${fromCents(creditLimitCents)} دج). الدين النهائي المتوقع: ${fromCents(calcCents.finalDebt)} دج`,
              400,
              'CREDIT_LIMIT_EXCEEDED'
            );
            err.creditLimit = fromCents(creditLimitCents);
            err.projectedDebt = fromCents(calcCents.finalDebt);
            throw err;
          }
        }
      }

      if (customerId && customerRow) {
        const ltvDeltaCents = isReturn
          ? -Math.abs(calcCents.effectiveTotal)
          : calcCents.effectiveTotal;
        const curLtvCents =
          customerRow.lifetimeValueCents != null
            ? customerRow.lifetimeValueCents
            : toCents(customerRow.lifetimeValue || 0);
        const nextLtvCents = Math.max(0, addCents(curLtvCents, ltvDeltaCents));

        if (newDebtFromSale > 0 || usedCreditBalance > 0 || surplusToCredit > 0) {
          const curCreditCents =
            customerRow.creditBalanceCents != null
              ? customerRow.creditBalanceCents
              : toCents(customerRow.creditBalance || 0);
          const curDebtCents =
            customerRow.currentDebtCents != null
              ? customerRow.currentDebtCents
              : toCents(customerRow.currentDebt || 0);
          const usedCreditCents = isReturn ? 0 : calcCents.usedCreditBalance;
          const surplusCreditCents = isReturn
            ? applyReturnToCustomerAccount
              ? Math.abs(calcCents.effectiveTotal)
              : 0
            : cashOverpaymentToCreditCents;
          const newDebtCents = isReturn ? 0 : calcCents.newDebtFromSale;
          const nextCreditCents = Math.max(
            0,
            curCreditCents - usedCreditCents + Math.max(0, surplusCreditCents - curDebtCents)
          );
          const nextDebtCents = Math.max(0, curDebtCents - surplusCreditCents) + newDebtCents;

          db.prepare(
            `UPDATE customers SET 
            creditBalance = ?,
            creditBalanceCents = ?,
            currentDebt = ?,
            currentDebtCents = ?,
            lifetimeValue = ?,
            lifetimeValueCents = ?
            WHERE id = ?`
          ).run(
            fromCents(nextCreditCents),
            nextCreditCents,
            fromCents(nextDebtCents),
            nextDebtCents,
            fromCents(nextLtvCents),
            nextLtvCents,
            customerId
          );
        } else if (ltvDeltaCents !== 0) {
          db.prepare(
            `UPDATE customers SET lifetimeValue = ?, lifetimeValueCents = ? WHERE id = ?`
          ).run(fromCents(nextLtvCents), nextLtvCents, customerId);
        }
      }

      let loyaltyEarnedPoints = 0;
      if (customerId && customerRow) {
        if (loyaltyRedemption.pointsToRedeem > 0) {
          recordLoyaltyLedgerEntry(db, {
            customerId,
            documentId: docId,
            pointsDelta: -loyaltyRedemption.pointsToRedeem,
            reason: 'sale_redeem',
            idempotencyKey: `redeem:${docId}`,
          });
        }
        if (!isReturn && calcCents.effectiveTotal > 0) {
          loyaltyEarnedPoints = calculateEarnedPoints(calcCents.effectiveTotal, loyaltyPolicy);
          if (loyaltyEarnedPoints > 0) {
            recordLoyaltyLedgerEntry(db, {
              customerId,
              documentId: docId,
              pointsDelta: loyaltyEarnedPoints,
              reason: 'sale_earn',
              idempotencyKey: `earn:${docId}`,
            });
          }
        } else if (isReturn && calcCents.effectiveTotal !== 0) {
          reverseLoyaltyOnReturn(db, {
            customerId,
            returnDocId: docId,
            originalDocId: null,
            refundAmountCents: Math.abs(calcCents.effectiveTotal),
            origTotalCents: Math.abs(calcCents.effectiveTotal),
          });
        }
      }

      const hasNegativeStock = oversoldItems.length > 0;
      const hasZeroCostOversold = oversoldItems.some(o => o.hasMissingCost);

      const details = {
        source: 'Server-Authoritative Checkout',
        cart: realCart,
        subtotalCents,
        discountCents,
        manualDiscountCents,
        promotionDiscountCents,
        appliedPromotions,
        loyaltyDiscountCents: loyaltyRedemption.discountCents,
        loyaltyRedeemedPoints: loyaltyRedemption.pointsToRedeem,
        loyaltyEarnedPoints,
        tvaEnabled: taxPolicy.tvaEnabled,
        ...(taxPolicy.tvaEnabled
          ? {
              tvaMode: taxPolicy.tvaMode,
              taxPercent: taxPolicy.taxPercent,
              taxAmountCents,
              taxAmount: fromCents(taxAmountCents),
            }
          : {}),
        authoritativeTotalCents,
        settledTotalCents,
        roundingAdjustmentCents,
        settlementRounded: settlement.rounded,
        effectiveTotalCents: calcCents.effectiveTotal,
        amountPaidCents,
        cardPaidCents: resolvedCardPaidCents,
        usedCreditBalanceCents: calcCents.usedCreditBalance,
        newDebtCents: calcCents.newDebtFromSale,
        markupAmountCents: calcCents.markupAmount,
        markupPct: authoritativeCreditMarkupPct,
        belowCogs,
        paymentMethod,
        ...(hasNegativeStock
          ? {
              hasNegativeStock: true,
              negativeStockModeUsed: negativeStockPolicy.mode,
              oversoldItems,
              hasZeroCostOversold,
              ...(negativeStockAuth.supervisor
                ? { negativeStockSupervisor: negativeStockAuth.supervisor }
                : {}),
            }
          : {}),
      };

      if (resolvedClientTotalCents !== undefined && resolvedClientTotalCents !== null) {
        const diffCents = Math.abs(resolvedClientTotalCents - calcCents.effectiveTotal);
        if (diffCents > 1) {
          // more than 1 cent diff
          details.auditNote = `clientTotal (${fromCents(resolvedClientTotalCents)}) vs serverTotal (${effectiveTotal})`;
        }
      }

      if (settlement.rounded) {
        details.auditNote =
          (details.auditNote ? details.auditNote + '; ' : '') +
          `ROUNDED_TO_5DA: ${fromCents(authoritativeTotalCents)} -> ${fromCents(settledTotalCents)}`;
      }

      if (belowCogs) {
        details.auditNote =
          (details.auditNote ? details.auditNote + '; ' : '') +
          `BELOW_COGS: total ${fromCents(settledTotalCents)} < COGS ${totalCOGS}`;
      }

      if (hasNegativeStock) {
        details.auditNote =
          (details.auditNote ? details.auditNote + '; ' : '') +
          `NEGATIVE_STOCK_SALE (${negativeStockPolicy.mode}): ${oversoldItems.length} item(s)`;
      }

      const fallbackActorId = req?.user?.id ?? req?.user?.uid ?? null;
      const shiftLookupActorId = verifiedSaleActorId ?? fallbackActorId;
      const shift = shiftLookupActorId
        ? new (require('../repositories/shifts.repository').ShiftsRepository)(
            db
          ).findOpenShiftForCashier(shiftLookupActorId)
        : undefined;
      const metadata = customerId ? { customerId: Number(customerId) } : {};
      if (shift) metadata.shiftId = shift.id;
      if (hasNegativeStock) metadata.hasNegativeStock = true;
      const isDebtSettlementDoc =
        realCart.length === 0 && !isReturn && Boolean(customerId) && amountPaidCents > 0;
      const resolvedDocType = isDebtSettlementDoc ? 'payment' : isReturn ? 'return' : 'sale';
      const docAmountCents = isDebtSettlementDoc
        ? amountPaidCents
        : isReturn
          ? -Math.abs(calcCents.effectiveTotal)
          : calcCents.effectiveTotal;
      const docAmountDisplay = isDebtSettlementDoc ? fromCents(amountPaidCents) : effectiveTotal;

      resultDoc = {
        id: docId,
        type: resolvedDocType,
        date: nowStr,
        amount: docAmountDisplay,
        amountCents: docAmountCents,
        status: 'posted',
        details,
        metadata,
        idempotencyKey,
        ...(clientDocId && typeof clientDocId === 'string' ? { clientDocId } : {}),
      };

      db.prepare(
        'INSERT INTO documents (id, type, date, amount, amountCents, status, details, metadata, idempotencyKey, cashier_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(
        docId,
        resolvedDocType,
        nowStr,
        docAmountDisplay,
        docAmountCents,
        'posted',
        JSON.stringify(details),
        JSON.stringify(metadata),
        idempotencyKey,
        verifiedSaleActorId
      );

      if (realCart.length > 0) {
        const insertDocItem = db.prepare(
          `INSERT INTO document_items (id, document_id, product_id, quantity, unit_price_cents, total_cents, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        const itemCreatedAt = new Date().toISOString();
        realCart.forEach((l, idx) => {
          insertDocItem.run(
            `ITEM-${docId}-${idx + 1}`,
            docId,
            l.id,
            l.qty,
            l.priceCents,
            l.effectiveLineTotalCents ?? mulCents(l.priceCents, l.qty),
            itemCreatedAt
          );
        });
      }

      const entries = checkoutLogic.buildLedgerEntries({
        now: Date.now(),
        newDocId: docId,
        isDebtSettlement: cartTotalCents === 0 && amountPaidCents > 0,
        isNetReturn: isReturn,
        advancePayment: fromCents(
          paymentMethod === 'split' ? resolvedAmountPaidCents || 0 : amountPaidCents
        ),
        cardAmount: fromCents(resolvedCardPaidCents),
        paymentMethod,
        addChangeToCredit: effectiveAddChangeToCredit,
        effectiveTotal: Math.abs(effectiveTotal),
        newDebtFromSale,
        usedCreditBalance,
        surplusToCredit,
        markupAmount: fromCents(calcCents.markupAmount),
        taxAmount: fromCents(taxAmountCents),
      });

      const insertLedger = db.prepare(
        'INSERT INTO ledger (id, date, account, debit, credit, debitCents, creditCents, description, documentRef) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      );
      entries.forEach(e =>
        insertLedger.run(
          e.id,
          nowStr,
          e.account,
          e.debit,
          e.credit,
          e.debitCents ?? toCents(e.debit),
          e.creditCents ?? toCents(e.credit),
          e.description,
          e.documentRef
        )
      );

      const absCOGS = Math.abs(totalCOGS);
      const cogsDebit = isReturn ? 0 : absCOGS;
      const cogsCredit = isReturn ? absCOGS : 0;
      const cogsDebitCents = toCents(cogsDebit);
      const cogsCreditCents = toCents(cogsCredit);

      if (!isDebtSettlementDoc) {
        insertLedger.run(
          `LED-${docId}-COGS`,
          nowStr,
          'COGS',
          cogsDebit,
          cogsCredit,
          cogsDebitCents,
          cogsCreditCents,
          isReturn ? 'Cost of Goods Returned' : 'Cost of Goods Sold',
          docId
        );
        insertLedger.run(
          `LED-${docId}-INV`,
          nowStr,
          'Inventory',
          cogsCredit,
          cogsDebit,
          cogsCreditCents,
          cogsDebitCents,
          isReturn ? 'Inventory increase' : 'Inventory reduction',
          docId
        );
      }

      // idem.record(idempotencyKey, docId);

      if (isReturn) {
        logAudit(
          req.user ? req.user.username : 'system',
          'RETURN',
          'document',
          docId,
          {
            amount: effectiveTotal,
            items: realCart.map(i => ({ id: i.id, qty: i.qty })),
          },
          req.ip
        );
      } else if (discountCents > 0) {
        logAudit(
          req.user ? req.user.username : 'system',
          'DISCOUNT_MANUAL',
          'document',
          docId,
          {
            amount: effectiveTotal,
            discount: fromCents(discountCents),
            items: realCart.map(i => ({ id: i.id, qty: i.qty })),
          },
          req.ip
        );
      }
      if (oversoldItems.length > 0) {
        logAudit(
          req?.user ? req.user.username || req.user.fullName : 'system',
          'NEGATIVE_STOCK_SALE',
          'document',
          docId,
          {
            mode: negativeStockPolicy.mode,
            amount: effectiveTotal,
            hasZeroCostOversold,
            supervisor: negativeStockAuth.supervisor || null,
            oversoldItems,
          },
          req?.ip || null
        );
      }

      // P1-5: every completed sale, return or debt settlement is sealed inside
      // this same transaction. A ledger write failure aborts the sale, so money
      // can never move without a tamper-evident record of who moved it.
      appendFromActor(db, {
        actor: req?.user ? req.user.username || req.user.fullName : 'system',
        action: isReturn ? 'SALE_RETURN' : isDebtSettlementDoc ? 'DEBT_SETTLEMENT' : 'SALE_CREATED',
        entityType: 'document',
        entityId: docId,
        ip: req?.ip || null,
        details: {
          docType: resolvedDocType,
          amount: effectiveTotal,
          discount: fromCents(discountCents),
          paymentMethod: paymentMethod || null,
          hasCustomer: Boolean(customerId),
          oversold: oversoldItems.length > 0,
          idempotencyKey,
          items: realCart.map(i => ({ id: i.id, qty: i.qty })),
        },
      });
    })();

    const uniqueChangedProducts = Array.from(
      changedProducts
        .reduce((map, p) => {
          if (p && p.id != null) map.set(p.id, p);
          return map;
        }, new Map())
        .values()
    );
    io.emit('products_delta', uniqueChangedProducts);
    let updatedCustomerForResponse = null;
    if (customerId) {
      const updatedCustomer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
      if (updatedCustomer) {
        updatedCustomerForResponse = updatedCustomer;
        emitCustomersDelta(io, [updatedCustomer]);
      }
    }
    if (broadcastLiveTicker) broadcastLiveTicker();
    emitDocumentsDelta(io, [resultDoc]);
    emitLedgerDelta(io, db, resultDoc.id);
    const idMap =
      clientDocId && typeof clientDocId === 'string' && clientDocId !== resultDoc.id
        ? { [clientDocId]: resultDoc.id }
        : undefined;
    return {
      success: true,
      document: resultDoc,
      products: uniqueChangedProducts,
      ...(updatedCustomerForResponse ? { customer: updatedCustomerForResponse } : {}),
      ...(idMap ? { idMap } : {}),
    };
  } catch (error) {
    if (error && error.code === 'INSUFFICIENT_STOCK') {
      const e = new AppError(
        `المخزون غير كافٍ للمنتج: ${error.productName} (متوفر ${error.available}, مطلوب ${error.requested})`,
        409,
        'INSUFFICIENT_STOCK'
      );
      e.productId = error.productId;
      e.productName = error.productName;
      e.available = error.available;
      e.requested = error.requested;
      throw e;
    }

    if (error && error.code === 'INVALID_QTY') {
      const e = new AppError('كمية غير صالحة في السلة', 400, 'INVALID_QTY');
      e.productId = error.productId;
      throw e;
    }

    if (error && error.code === 'NEGATIVE_AMOUNT_PAID') {
      throw new AppError('amountPaid cannot be negative', 400, 'NEGATIVE_AMOUNT_PAID');
    }

    if (error && error.code === 'NEGATIVE_CART_TOTAL') {
      throw new AppError('cartTotal cannot be negative', 400, 'NEGATIVE_CART_TOTAL');
    }

    if (error && error.code === 'NEGATIVE_DISCOUNT') {
      throw new AppError('discount cannot be negative', 400, 'NEGATIVE_DISCOUNT');
    }

    if (error && error.code === 'DISCOUNT_EXCEEDS_SUBTOTAL') {
      throw new AppError('discount cannot exceed subtotal', 400, 'DISCOUNT_EXCEEDS_SUBTOTAL');
    }

    if (error && error.code === 'CARD_PAYMENT_EXCEEDS_TOTAL') {
      throw new AppError(
        'مبلغ الدفع بالبطاقة لا يمكن أن يتجاوز إجمالي الفاتورة',
        400,
        'CARD_PAYMENT_EXCEEDS_TOTAL'
      );
    }

    if (error.message === 'UNDERPAID_ANONYMOUS') {
      const e = new AppError('UNDERPAID_ANONYMOUS', 409, 'UNDERPAID_ANONYMOUS');
      e.shortfall = error.shortfall;
      throw e;
    }

    if (
      error.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY'
    ) {
      const again = db
        .prepare('SELECT id FROM documents WHERE idempotencyKey = ?')
        .get(idempotencyKey);
      if (again) return getDuplicate(again.id);
    }

    // Bubble up unexpected errors to central middleware
    throw error;
  }
}

module.exports = { createSale, preloadCartProducts };
