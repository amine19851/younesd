import { useCallback } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { logger } from '../../../../shared/utils/logger';
import { notify } from '../../../../shared/notify';
import { calculateCustomerBalancesAfterSale } from '../../../../core/financial/customerMath';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';
import { updateInventoryAfterSale } from '../../../../core/financial/inventoryMath';
import { buildLedgerEntries } from '../../../../core/financial/ledgerBuilder';
import { computeCartPayableSummary } from '../../../../core/financial/taxMath';
import { fromCents, toCents } from '../../../../core/financial/money';
import { enqueue } from '../../../../db/outbox';
import { PosAPI } from '../../../../api/client';
import { evaluateCartStockPolicy, resolveNegativeStockPolicy } from '../utils/stockAvailability';
import { uuid } from '../../../../lib/uuid';
import { useStore } from '../../../../store/useStore';
import { printerService, type PrinterConfig } from '../../../../core/hardware/printerService';
import type { ReceiptData, ReceiptItem } from '../../../../core/hardware/escpos';
import type { LoyaltyPolicy, TaxPolicy } from '../../../../api/loyaltyPromoApi';
import type {
  Customer,
  CartItem,
  Product,
  LedgerEntry,
  ErpDocument,
} from '../../../../shared/types';
import type { useCartLogic } from './useCartLogic';

interface UseCheckoutSubmitProps {
  cartLogic: ReturnType<typeof useCartLogic>;
  selectedCustomer: Customer | null;
  products: Product[];
  isTrainingMode: boolean;
  cashierName: string;
  cartSessionId: string;
  isSubmittingRef: React.MutableRefObject<boolean>;
  setIsSubmitting: (val: boolean) => void;
  setDocuments: React.Dispatch<React.SetStateAction<ErpDocument[]>>;
  setLedger: React.Dispatch<React.SetStateAction<LedgerEntry[]>>;
  setCustomers: React.Dispatch<React.SetStateAction<Customer[]>>;
  upsertProduct: (p: Product) => void;
  setSelectedCustomerId: (id: string | number | null) => void;
  setIsCheckoutOpen: (val: boolean) => void;
  setResetSignal: React.Dispatch<React.SetStateAction<number>>;
  setCartSessionId: (id: string) => void;
  setShowSuccessToast: (val: boolean) => void;
  promoDiscountDzd?: number;
  loyaltyPolicy?: LoyaltyPolicy;
  taxPolicy?: TaxPolicy;
  isOnline?: boolean;
  onSupervisorPinError?: (msg: string | null) => void;
}

export function useCheckoutSubmit({
  cartLogic,
  selectedCustomer,
  products,
  isTrainingMode,
  cashierName,
  cartSessionId,
  isSubmittingRef,
  setIsSubmitting,
  setDocuments,
  setLedger,
  setCustomers,
  upsertProduct,
  setSelectedCustomerId,
  setIsCheckoutOpen,
  setResetSignal,
  setCartSessionId,
  setShowSuccessToast,
  promoDiscountDzd = 0,
  loyaltyPolicy,
  taxPolicy,
  isOnline = true,
  onSupervisorPinError,
}: UseCheckoutSubmitProps) {
  return useCallback(
    async ({
      sendWhatsApp,
      addChangeToCredit,
      redeemPoints = 0,
      supervisorPin,
      allowOverCreditLimit = false,
    }: {
      sendWhatsApp: boolean;
      addChangeToCredit: boolean;
      redeemPoints?: number;
      supervisorPin?: string;
      allowOverCreditLimit?: boolean;
    }) => {
      let advancePayment = cartLogic.cashReceived || 0;
      const cardPaid = cartLogic.paymentMethod === 'split' ? cartLogic.cardReceived || 0 : 0;
      const totalPaid =
        cartLogic.paymentMethod === 'split' ? advancePayment + cardPaid : advancePayment;

      const isDebtSettlement =
        cartLogic.total === 0 && (advancePayment > 0 || cardPaid > 0) && !!selectedCustomer;

      if (cartLogic.cart.length === 0 && !isDebtSettlement) {
        posSounds.playError();
        notify.warning('السلة فارغة. يرجى إضافة منتجات قبل إتمام عملية البيع.');
        return;
      }

      const isNetReturn = cartLogic.total < 0;
      const safeRedeemPoints =
        cartLogic.total > 0 && !isDebtSettlement && selectedCustomer
          ? Math.max(0, Math.floor(Number(redeemPoints) || 0))
          : 0;
      const redeemDiscountDzd =
        safeRedeemPoints * Math.max(1, Number(loyaltyPolicy?.redeemDzdPerPoint) || 1);
      const orderSummary = computeCartPayableSummary({
        cart: cartLogic.cart,
        globalDiscount: cartLogic.globalDiscount || 0,
        promoDiscountDzd: cartLogic.total > 0 && !isDebtSettlement ? promoDiscountDzd : 0,
        redeemDiscountDzd,
        taxPolicy,
        isReturnMode: isNetReturn,
      });
      const netSaleTarget =
        cartLogic.total > 0 && !isDebtSettlement
          ? fromCents(orderSummary.settledTotalCents)
          : Math.abs(cartLogic.total);

      if (
        (cartLogic.paymentMethod === 'credit' ||
          (cartLogic.paymentMethod === 'split' && netSaleTarget > totalPaid)) &&
        !selectedCustomer
      ) {
        posSounds.playError();
        notify.warning('البيع الآجل أو المتبقي كدين يتطلب اختيار زبون.');
        return;
      }

      if (
        cartLogic.paymentMethod === 'cash' &&
        advancePayment === 0 &&
        cartLogic.total > 0 &&
        !isDebtSettlement
      ) {
        advancePayment = netSaleTarget;
      }

      const effectivePaid =
        cartLogic.paymentMethod === 'split' ? advancePayment + cardPaid : advancePayment;

      const mathResult = calculateCheckout({
        cartTotal: netSaleTarget,
        amountPaid: effectivePaid,
        hasCustomer: !!selectedCustomer,
        paymentMethod: cartLogic.paymentMethod,
        creditMarkupPct: cartLogic.creditMarkupPct,
        customerDebt: selectedCustomer?.debt || 0,
        customerCreditBalance: selectedCustomer?.creditBalance || 0,
        isReturn: isNetReturn,
      });

      const rawRole = (
        useStore.getState() as unknown as {
          currentUser?: { role?: string | { name?: string } };
        }
      )?.currentUser?.role;
      const currentRole = typeof rawRole === 'string' ? rawRole : rawRole?.name;
      const isManagerOrAdmin = currentRole === 'admin' || currentRole === 'manager';

      // Client-side pre-guard mirroring server blacklist & credit limit rules before Outbox enqueue
      if (
        !isTrainingMode &&
        !isDebtSettlement &&
        !isNetReturn &&
        selectedCustomer &&
        mathResult.newDebtFromSale > 0
      ) {
        if (selectedCustomer.blacklist) {
          posSounds.playError();
          notify.error('لا يمكن البيع بالدين لزبون مدرج في القائمة السوداء.');
          return;
        }
        const creditLimit = Number(selectedCustomer.creditLimit ?? 0);
        if (
          creditLimit > 0 &&
          mathResult.finalDebt > creditLimit &&
          !(allowOverCreditLimit && isManagerOrAdmin)
        ) {
          posSounds.playError();
          notify.error(
            `تجاوز الزبون الحد الائتماني المسموح به (${creditLimit.toLocaleString('fr-DZ')} دج). الدين النهائي المتوقع: ${mathResult.finalDebt.toLocaleString('fr-DZ')} دج.`
          );
          return;
        }
      }

      const storePolicySettings = useStore.getState()?.settings as
        Record<string, unknown> | undefined;
      const requirePinForVoidPolicy =
        storePolicySettings?.requirePinForVoid === true ||
        storePolicySettings?.requirePinForVoid === 'true' ||
        storePolicySettings?.requirePinForVoid === '1';
      const rawQuickReturnMaxCash = Number(storePolicySettings?.quickReturnMaxCashDzd ?? 2000);
      const quickReturnSingleCapDzd =
        rawQuickReturnMaxCash === -1
          ? 50000
          : Number.isFinite(rawQuickReturnMaxCash) && rawQuickReturnMaxCash > 0
            ? rawQuickReturnMaxCash
            : 2000;
      const cashierExceedsQuickReturnCap =
        isNetReturn &&
        !isManagerOrAdmin &&
        cartLogic.paymentMethod !== 'credit' &&
        Math.abs(netSaleTarget) > quickReturnSingleCapDzd;
      const needsReturnSupervisorPin =
        isNetReturn && (requirePinForVoidPolicy || cashierExceedsQuickReturnCap);

      if (needsReturnSupervisorPin && !isTrainingMode) {
        const offlineNow =
          isOnline === false || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (offlineNow) {
          posSounds.playError();
          notify.error(
            'يتطلب تأكيد المرتجع برمز المشرف اتصالاً مباشراً بالخادم ولا يمكن إتمامه أوفلاين'
          );
          return;
        }
        if (!supervisorPin || !supervisorPin.trim()) {
          posSounds.playError();
          const msg = requirePinForVoidPolicy
            ? 'يتطلب تأكيد المرتجع إدخال رمز المشرف (PIN)'
            : `قيمة المرتجع النقدي تتجاوز الحد المسموح للكاشير (${quickReturnSingleCapDzd} دج) وتتطلب رمز المشرف (PIN)`;
          onSupervisorPinError?.(msg);
          setIsCheckoutOpen(true);
          return;
        }
      }

      const negPolicy = resolveNegativeStockPolicy(storePolicySettings);
      let needsOnlineSupervisorPin = false;
      if (!isNetReturn && !isDebtSettlement && negPolicy.requirePin) {
        const stockEval = evaluateCartStockPolicy(cartLogic.cart, products, negPolicy);
        if (stockEval.ok && stockEval.oversoldItems.length > 0) {
          needsOnlineSupervisorPin = true;
        }
      }

      if (needsOnlineSupervisorPin) {
        const offlineNow =
          isOnline === false || (typeof navigator !== 'undefined' && navigator.onLine === false);
        if (offlineNow) {
          posSounds.playError();
          notify.error(
            'يتطلب تأكيد البيع بالسالب برمز المشرف اتصالاً مباشراً بالخادم ولا يمكن إتمامه أوفلاين'
          );
          return;
        }
        if (!supervisorPin || !supervisorPin.trim()) {
          posSounds.playError();
          const msg = 'يتطلب البيع بالسالب إدخال رمز المشرف (PIN) للتأكيد';
          onSupervisorPinError?.(msg);
          setIsCheckoutOpen(true);
          return;
        }
      }

      if (isSubmittingRef.current) return;
      isSubmittingRef.current = true;
      setIsSubmitting(true);

      if (isTrainingMode) {
        notify.success('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
        posSounds.playSuccess();
        cartLogic.clearCart();
        setIsCheckoutOpen(false);
        setSelectedCustomerId(null);
        setResetSignal((s: number) => s + 1);
        setCartSessionId(uuid());
        isSubmittingRef.current = false;
        setIsSubmitting(false);
        return;
      }

      const now = Date.now();
      const newDocId = `DOC-${isNetReturn ? 'RET' : 'SALE'}-${now}-${uuid().slice(0, 6)}`;

      const finalAmount = isNetReturn ? -mathResult.effectiveTotal : mathResult.effectiveTotal;

      const usedCreditBalance = isNetReturn ? 0 : mathResult.usedCreditBalance;
      const newDebtFromSale = isNetReturn ? 0 : mathResult.newDebtFromSale;
      const applyReturnToCustomerAccount =
        isNetReturn &&
        Boolean(selectedCustomer) &&
        (cartLogic.paymentMethod === 'credit' || (selectedCustomer?.debt || 0) > 0);
      const surplusToCredit = isNetReturn
        ? applyReturnToCustomerAccount
          ? Math.abs(finalAmount)
          : 0
        : addChangeToCredit &&
            Boolean(selectedCustomer) &&
            (cartLogic.paymentMethod === 'cash' || cartLogic.paymentMethod === 'split') &&
            effectivePaid > mathResult.effectiveTotal
          ? effectivePaid - mathResult.effectiveTotal
          : mathResult.surplusToCredit;

      const settledDebtPaid = advancePayment + cardPaid;
      const newDoc: ErpDocument & { clientDocId?: string } = {
        id: newDocId,
        clientDocId: newDocId,
        type: isDebtSettlement ? 'payment' : isNetReturn ? 'return' : 'sale',
        date: new Date(now).toISOString(),
        amount: isDebtSettlement ? settledDebtPaid : finalAmount,
        amountCents: toCents(isDebtSettlement ? settledDebtPaid : finalAmount),
        cashier: cashierName,
        pendingSync: true,
        metadata: selectedCustomer ? { customerId: selectedCustomer.id } : {},
        details: isDebtSettlement
          ? []
          : {
              cart: cartLogic.cart.map((item: CartItem) => ({
                id: item.id,
                name: item.name,
                qty: item.qty,
                price: item.price || item.sellPrice || 0,
                cost: item.buyPrice || 0,
              })),
              discountCents: orderSummary.totalDiscountCents,
              ...(orderSummary.totalTaxCents > 0
                ? {
                    taxAmountCents: orderSummary.totalTaxCents,
                    taxAmount: fromCents(orderSummary.totalTaxCents),
                  }
                : {}),
            },
      };

      const entries = buildLedgerEntries({
        now,
        newDocId,
        isDebtSettlement,
        isNetReturn,
        advancePayment,
        cardAmount: cardPaid,
        paymentMethod: cartLogic.paymentMethod,
        addChangeToCredit,
        effectiveTotal: mathResult.effectiveTotal,
        newDebtFromSale,
        usedCreditBalance,
        surplusToCredit,
        markupAmount: mathResult.markupAmount,
        taxAmount: fromCents(orderSummary.totalTaxCents),
      }).map(entry => ({
        ...entry,
        pendingSync: true,
      }));

      const nextProducts = updateInventoryAfterSale(
        products,
        cartLogic.cart,
        isNetReturn
      ) as Product[];
      const origById = new Map(products.map(orig => [String(orig.id), orig]));
      const changedProducts: Product[] = [];
      const productRollbacks: Array<{
        id: string | number;
        previousShopStock: number;
        previousProduct?: Product;
      }> = [];
      nextProducts.forEach(nextProd => {
        const prevProd = origById.get(String(nextProd.id));
        if (!prevProd || nextProd.shopStock !== prevProd.shopStock) {
          changedProducts.push(nextProd);
          if (prevProd) {
            productRollbacks.push({
              id: prevProd.id,
              previousShopStock: Number(prevProd.shopStock ?? 0),
              previousProduct: { ...prevProd },
            });
          }
        }
      });

      const optimisticRollback = {
        type: 'checkout_optimistic' as const,
        clientDocId: newDocId,
        previousCustomer: selectedCustomer ? { ...selectedCustomer } : null,
        productRollbacks,
      };

      let effectiveRefundMethod: 'cash' | 'credit' | 'bank' =
        cartLogic.paymentMethod === 'credit' ? 'credit' : 'cash';
      let authoritativeProducts: Product[] | null = null;

      const isTransientOfflineError = (err: unknown): boolean => {
        if (!err || typeof err !== 'object') return false;
        const rec = err as { status?: unknown; name?: unknown; message?: unknown };
        if (typeof rec.status === 'number' && rec.status === 0) return true;
        if (
          rec.name === 'TypeError' &&
          typeof rec.message === 'string' &&
          /fetch|network|offline/i.test(rec.message)
        ) {
          return true;
        }
        return false;
      };

      try {
        const idempotencyKey = cartSessionId || crypto.randomUUID();
        if (isNetReturn) {
          const quickReturnPayload: Record<string, unknown> = {
            clientDocId: newDocId,
            cart: cartLogic.cart.map((i: CartItem) => ({
              id: i.id,
              qty: Math.abs(Number(i.qty) || 0),
              isScale: i.isScale,
              isWholesale: i.isWholesale,
              isSemiWholesale: i.isSemiWholesale,
              isManualPrice: Boolean(i.isManualPrice),
              unitType: i.unitType,
              ...(i.packBarcode
                ? { packBarcode: i.packBarcode, packLabel: i.packLabel, packUnits: i.packUnits }
                : {}),
              price: i.price,
              priceCents: Math.round((i.price || 0) * 100),
            })),
            refundMethod: cartLogic.paymentMethod === 'credit' ? 'credit' : 'cash',
            paymentMethod: cartLogic.paymentMethod,
            customerId: selectedCustomer?.id ?? null,
            idempotencyKey,
            clientTotal: Math.abs(netSaleTarget),
            clientTotalCents: toCents(Math.abs(netSaleTarget)),
            globalDiscount: cartLogic.globalDiscount || 0,
            globalDiscountCents: toCents(cartLogic.globalDiscount || 0),
            ...(supervisorPin?.trim() ? { supervisorPin: supervisorPin.trim() } : {}),
          };

          const canCallDirectQuickReturn =
            isOnline !== false &&
            (typeof navigator === 'undefined' || navigator.onLine !== false) &&
            typeof PosAPI.quickReturn === 'function';

          if (canCallDirectQuickReturn) {
            try {
              const directRes = await PosAPI.quickReturn(quickReturnPayload);
              onSupervisorPinError?.(null);
              newDoc.pendingSync = false;
              if (directRes?.document) {
                const srvDoc = directRes.document as Partial<ErpDocument> & {
                  metadata?: Record<string, unknown>;
                };
                if (srvDoc.id) newDoc.id = String(srvDoc.id);
                if (srvDoc.details !== undefined) newDoc.details = srvDoc.details;
                if (srvDoc.metadata && typeof srvDoc.metadata === 'object') {
                  newDoc.metadata = srvDoc.metadata;
                  const srvMethod = String(srvDoc.metadata.refundMethod || '').toLowerCase();
                  if (srvMethod === 'credit' || srvMethod === 'bank' || srvMethod === 'cash') {
                    effectiveRefundMethod = srvMethod;
                  }
                  if (srvDoc.metadata.forcedCreditOverride) {
                    notify.info(
                      'تم خصم قيمة المرتجع من دين الزبون القائم تلقائياً بدلاً من الرد النقدي'
                    );
                  }
                }
              }
              if (Array.isArray(directRes?.products) && directRes.products.length > 0) {
                authoritativeProducts = directRes.products as Product[];
              }
              entries.forEach(entry => {
                entry.pendingSync = false;
              });
            } catch (quickErr) {
              if (!needsReturnSupervisorPin && isTransientOfflineError(quickErr)) {
                await enqueue({
                  endpoint: '/api/returns/quick',
                  method: 'POST',
                  payload: quickReturnPayload,
                  idempotencyKey,
                  rollback: optimisticRollback,
                });
              } else {
                throw quickErr;
              }
            }
          } else {
            await enqueue({
              endpoint: '/api/returns/quick',
              method: 'POST',
              payload: quickReturnPayload,
              idempotencyKey,
              rollback: optimisticRollback,
            });
          }
        } else {
          const checkoutPayload: Record<string, unknown> = {
            clientDocId: newDocId,
            cart: cartLogic.cart.map((i: CartItem) => {
              const sendClientPrice = Boolean(
                i.isManualPrice || i.isScale || i.barcode === '999999999' || i.packBarcode
              );
              return {
                id: i.id,
                qty: i.qty,
                barcode: i.barcode,
                isScale: Boolean(i.isScale),
                isWholesale: Boolean(i.isWholesale),
                isSemiWholesale: Boolean(i.isSemiWholesale),
                isManualPrice: Boolean(i.isManualPrice),
                unitType: i.unitType,
                ...(sendClientPrice
                  ? {
                      price: i.price,
                      priceCents: Math.round((i.price || 0) * 100),
                    }
                  : {}),
                ...(i.packBarcode ? { packBarcode: i.packBarcode } : {}),
                ...(i.packLabel ? { packLabel: i.packLabel, packUnits: i.packUnits } : {}),
              };
            }),
            paymentMethod: cartLogic.paymentMethod,
            customerId: selectedCustomer?.id ?? null,
            amountPaid: advancePayment,
            amountPaidCents: Math.round((advancePayment || 0) * 100),
            cardPaid,
            cardPaidCents: Math.round((cardPaid || 0) * 100),
            addChangeToCredit: Boolean(addChangeToCredit && selectedCustomer),
            idempotencyKey,
            clientTotal: netSaleTarget,
            clientTotalCents: toCents(netSaleTarget),
            globalDiscount: cartLogic.globalDiscount || 0,
            globalDiscountCents: Math.round((cartLogic.globalDiscount || 0) * 100),
            ...(safeRedeemPoints > 0 ? { redeemPoints: safeRedeemPoints } : {}),
            ...(allowOverCreditLimit && isManagerOrAdmin ? { allowOverCreditLimit: true } : {}),
            creditMarkupPct: cartLogic.creditMarkupPct,
          };

          if (needsOnlineSupervisorPin && supervisorPin?.trim()) {
            const directRes = (await PosAPI.checkout({
              ...checkoutPayload,
              supervisorPin: supervisorPin.trim(),
            })) as { document?: Partial<ErpDocument> } | null;
            onSupervisorPinError?.(null);
            newDoc.pendingSync = false;
            if (directRes?.document?.id) {
              newDoc.id = directRes.document.id;
            }
            if (directRes?.document?.details !== undefined) {
              newDoc.details = directRes.document.details;
            }
            entries.forEach(entry => {
              entry.pendingSync = false;
            });
          } else {
            await enqueue({
              endpoint: '/api/checkout',
              method: 'POST',
              payload: checkoutPayload,
              idempotencyKey,
              rollback: optimisticRollback,
            });
          }
        }

        setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);
        setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);

        (authoritativeProducts || changedProducts).forEach(nextProd => {
          upsertProduct(nextProd);
        });

        if (selectedCustomer) {
          const updatedCustomer = calculateCustomerBalancesAfterSale(
            selectedCustomer,
            finalAmount,
            cartLogic.isReturnMode,
            newDebtFromSale,
            usedCreditBalance,
            surplusToCredit,
            {
              redeemPoints: safeRedeemPoints,
              earnDzdPerPoint: loyaltyPolicy?.earnDzdPerPoint ?? 100,
              loyaltyEnabled: loyaltyPolicy?.loyaltyEnabled ?? true,
            }
          );
          setCustomers((prev: Customer[]) =>
            prev.map(c => (c.id === selectedCustomer.id ? updatedCustomer : c))
          );
        }

        posSounds.playSuccess();
        logger.debug('✅ Sale confirmed and saved locally.', { newDocId, total: cartLogic.total });

        if (sendWhatsApp) {
          const { generateReceiptLink } = await import('../../../../utils/whatsapp');
          const url = generateReceiptLink(
            cartLogic.cart,
            finalAmount,
            cartLogic.globalDiscount || 0,
            newDocId,
            selectedCustomer
          );

          if (selectedCustomer && selectedCustomer.phone) {
            window.open(url, '_blank');
          } else if (navigator.share) {
            // Extract the text parameter from the url to share it
            const urlObj = new URL(url);
            const text = urlObj.searchParams.get('text') || '';
            navigator.share({ title: 'فاتورة مبيعات', text }).catch(console.error);
          } else {
            notify.warning('لا يدعم جهازك ميزة المشاركة، ولا يوجد هاتف للزبون لإرسال واتساب.');
          }
        }

        // 🖨️ Prepare receipt data before cart is cleared
        const receiptItems: ReceiptItem[] = cartLogic.cart.map((item: CartItem) => ({
          name: item.name,
          quantity: item.qty || 1,
          unitPriceCents: toCents(item.price || item.sellPrice || 0),
          totalCents: toCents((item.price || item.sellPrice || 0) * (item.qty || 1)),
          barcode: item.barcode,
        }));

        const receiptTaxRate =
          taxPolicy?.tvaEnabled && (taxPolicy?.taxPercent || 0) > 0 ? taxPolicy.taxPercent : 0;
        const finalCents = toCents(Math.abs(finalAmount));
        const receiptTaxCents = orderSummary.totalTaxCents;
        const receiptDiscountCents = orderSummary.totalDiscountCents;

        const receiptData: ReceiptData = {
          documentType: isNetReturn ? 'return' : 'sale',
          ...(isNetReturn ? { refundMethod: effectiveRefundMethod } : {}),
          invoiceNumber: newDoc.id || newDocId,
          date: new Date(now),
          cashierName,
          customerName: selectedCustomer?.name,
          customerPhone: selectedCustomer?.phone,
          items: receiptItems,
          subtotalCents: orderSummary.subtotalCents,
          discountCents: receiptDiscountCents,
          ...(receiptTaxCents > 0 ? { taxCents: receiptTaxCents, taxPercent: receiptTaxRate } : {}),
          totalCents: finalCents,
          payments: isNetReturn
            ? {
                cashCents: effectiveRefundMethod === 'cash' ? finalCents : 0,
                cardCents: effectiveRefundMethod === 'bank' ? finalCents : 0,
                creditCents: effectiveRefundMethod === 'credit' ? finalCents : 0,
                changeCents: 0,
              }
            : {
                cashCents: toCents(advancePayment || 0),
                cardCents: toCents(cardPaid || 0),
                creditCents: toCents(newDebtFromSale || 0),
                changeCents: toCents(mathResult.changeDue || 0),
              },
          remainingDebtCents: selectedCustomer
            ? toCents((selectedCustomer.debt || 0) + newDebtFromSale)
            : undefined,
          isTrainingMode: false,
        };

        try {
          localStorage.setItem('superpos_last_receipt', JSON.stringify(receiptData));
        } catch {
          // ignore storage error
        }

        const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
        const shouldPrint = storeSettings.autoPrintInvoice !== false;

        cartLogic.clearCart();
        setSelectedCustomerId(null);
        cartLogic.setPaymentMethod('cash');
        setIsCheckoutOpen(false);
        setResetSignal((prev: number) => prev + 1);
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 2000);

        if (mathResult.changeDue > 0) {
          notify.success(
            `الصرف المتبقي للزبون: ${mathResult.changeDue.toLocaleString('en-US')} دج`
          );
        }

        const shouldOpenCashDrawer =
          storeSettings.autoOpenDrawer !== false &&
          ((advancePayment || 0) > 0 || (isNetReturn && effectiveRefundMethod === 'cash'));

        if (shouldPrint) {
          void printerService
            .printReceipt(receiptData, storeSettings as unknown as PrinterConfig)
            .then(res => {
              if (res && !res.success) {
                notify.error(res.error || 'تعذرت طباعة الفاتورة — تحقق من الطابعة');
              }
            })
            .catch(() => {
              notify.error('تعذرت طباعة الفاتورة');
            });
        } else if (shouldOpenCashDrawer) {
          void printerService.openCashDrawer(storeSettings as unknown as PrinterConfig);
        }

        setCartSessionId(uuid());
      } catch (err: unknown) {
        posSounds.playError();
        logger.error('Failed to confirm sale:', err);
        // ترجمة أخطاء الخادم المنظمة إلى رسائل عربية واضحة
        const rawErr = err as { payload?: Record<string, unknown> } | Record<string, unknown>;
        const apiErr = (
          rawErr && typeof rawErr === 'object' && 'payload' in rawErr && rawErr.payload
            ? rawErr.payload
            : rawErr
        ) as Record<string, unknown>;
        if (apiErr?.code === 'PRICE_BELOW_COST') {
          notify.error(`سعر "${apiErr.productName}" أقل من سعر الشراء — العملية مرفوضة`);
        } else if (apiErr?.code === 'INSUFFICIENT_STOCK') {
          notify.error(
            `المخزون غير كافٍ لـ "${apiErr.productName}" — المتوفر: ${apiErr.available}`
          );
        } else if (apiErr?.code === 'NEGATIVE_STOCK_CAP_EXCEEDED') {
          notify.error(
            String(
              apiErr.error ||
                `تجاوز الحد الأقصى المسموح للبيع بالسالب للمنتج "${apiErr.productName}"`
            )
          );
        } else if (apiErr?.code === 'NEGATIVE_STOCK_FEFO_BLOCKED') {
          notify.error(
            String(
              apiErr.error ||
                `لا يمكن البيع بالسالب للمنتج "${apiErr.productName}" لأنه يخضع لتتبع الصلاحية (FEFO)`
            )
          );
        } else if (
          apiErr?.code === 'NEGATIVE_STOCK_PIN_REQUIRED' ||
          (apiErr?.code === 'INVALID_SUPERVISOR_PIN' && needsOnlineSupervisorPin)
        ) {
          const msg = String(
            apiErr.error || 'رمز المشرف (PIN) مطلوب أو غير صحيح لتأكيد البيع بالسالب'
          );
          onSupervisorPinError?.(msg);
          notify.error(msg);
          setIsCheckoutOpen(true);
        } else if (apiErr?.code === 'SELF_APPROVAL_FORBIDDEN') {
          const msg =
            'لا يمكن للكاشير اعتماد استرجاع لفاتورة أنشأها بنفسه — يلزم اعتماد مدير أو مستخدم آخر.';
          notify.error(msg);
          setIsCheckoutOpen(true);
        } else if (
          apiErr?.code === 'QUICK_RETURN_LIMIT_EXCEEDED' ||
          apiErr?.code === 'QUICK_RETURN_DAILY_LIMIT_EXCEEDED'
        ) {
          const msg = String(
            apiErr.error ||
              (apiErr.code === 'QUICK_RETURN_DAILY_LIMIT_EXCEEDED'
                ? 'تم تجاوز السقف اليومي للاسترجاع النقدي السريع — يلزم اعتماد المشرف (PIN).'
                : 'تم تجاوز سقف العملية الواحدة للاسترجاع النقدي السريع — يلزم اعتماد المشرف (PIN).')
          );
          onSupervisorPinError?.(msg);
          notify.error(msg);
          setIsCheckoutOpen(true);
        } else if (apiErr?.code === 'REFUND_EXCEEDS_PAID') {
          notify.error(
            String(
              apiErr.error ||
                'لا يمكن رد مبلغ نقدي يتجاوز المبلغ المدفوع فعلياً في الفاتورة الأصلية.'
            )
          );
        } else if (
          apiErr?.code === 'VOID_PIN_REQUIRED' ||
          apiErr?.code === 'SUPERVISOR_PIN_REQUIRED' ||
          apiErr?.code === 'INVALID_SUPERVISOR_PIN' ||
          apiErr?.code === 'RETURN_PRICE_EXCEEDS_CATALOG'
        ) {
          const msg = String(apiErr.error || 'رمز المشرف (PIN) مطلوب أو غير صحيح لإتمام المرتجع');
          onSupervisorPinError?.(msg);
          notify.error(msg);
          setIsCheckoutOpen(true);
        } else {
          notify.error('فشل إتمام العملية. حاول مرة أخرى.');
        }
      } finally {
        isSubmittingRef.current = false;
        setIsSubmitting(false);
      }
    },
    [
      cartLogic,
      selectedCustomer,
      upsertProduct,
      setCustomers,
      cartSessionId,
      cashierName,
      isTrainingMode,
      products,
      setDocuments,
      setLedger,
      isSubmittingRef,
      setIsSubmitting,
      setSelectedCustomerId,
      setIsCheckoutOpen,
      setResetSignal,
      setCartSessionId,
      setShowSuccessToast,
      promoDiscountDzd,
      loyaltyPolicy,
      taxPolicy,
      isOnline,
      onSupervisorPinError,
    ]
  );
}
