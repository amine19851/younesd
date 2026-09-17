import { useCallback } from 'react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { logger } from '../../../../shared/utils/logger';
import { notify } from '../../../../shared/notify';
import { calculateCustomerBalancesAfterSale } from '../../../../core/financial/customerMath';
import { calculateCheckout } from '../../../../core/financial/checkoutMath';
import { updateInventoryAfterSale } from '../../../../core/financial/inventoryMath';
import { formatDZD } from '../../../../shared/utils/format';
import { buildLedgerEntries } from '../../../../core/financial/ledgerBuilder';
import {
  lineTotal as calcLine,
  roundMoney,
  subMoney,
  toCents,
} from '../../../../core/financial/money';
import { enqueue } from '../../../../db/outbox';
import { uuid } from '../../../../lib/uuid';
import { useStore } from '../../../../store/useStore';
import { printerService, type PrinterConfig } from '../../../../core/hardware/printerService';
import type { ReceiptData, ReceiptItem } from '../../../../core/hardware/escpos';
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
}: UseCheckoutSubmitProps) {
  return useCallback(
    async ({
      sendWhatsApp,
      addChangeToCredit,
    }: {
      sendWhatsApp: boolean;
      addChangeToCredit: boolean;
    }) => {
      let advancePayment = cartLogic.cashReceived || 0;
      const cardPaid = cartLogic.cardReceived || 0;
      const totalPaid =
        cartLogic.paymentMethod === 'split' ? advancePayment + cardPaid : advancePayment;

      if (
        (cartLogic.paymentMethod === 'credit' ||
          (cartLogic.paymentMethod === 'split' && cartLogic.total > totalPaid)) &&
        !selectedCustomer
      ) {
        posSounds.playError();
        notify.warning('البيع الآجل أو المتبقي كدين يتطلب اختيار زبون.');
        return;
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
      const newDocId = `DOC-${cartLogic.total < 0 ? 'RET' : 'SALE'}-${now}`;

      const isNetReturn = cartLogic.total < 0;
      const isDebtSettlement = cartLogic.total === 0 && (advancePayment > 0 || cardPaid > 0);

      if (
        cartLogic.paymentMethod === 'cash' &&
        advancePayment === 0 &&
        cartLogic.total > 0 &&
        !isDebtSettlement
      ) {
        advancePayment = Math.abs(cartLogic.total);
      }

      const effectivePaid =
        cartLogic.paymentMethod === 'split' ? advancePayment + cardPaid : advancePayment;

      const mathResult = calculateCheckout({
        cartTotal: Math.abs(cartLogic.total),
        amountPaid: effectivePaid,
        hasCustomer: !!selectedCustomer,
        paymentMethod: cartLogic.paymentMethod,
        creditMarkupPct: cartLogic.creditMarkupPct * 100,
        customerDebt: selectedCustomer?.debt || 0,
        customerCreditBalance: selectedCustomer?.creditBalance || 0,
        isReturn: isNetReturn,
      });

      const finalAmount = isNetReturn ? -mathResult.effectiveTotal : mathResult.effectiveTotal;

      const usedCreditBalance = isNetReturn ? 0 : mathResult.usedCreditBalance;
      const newDebtFromSale = isNetReturn ? 0 : mathResult.newDebtFromSale;
      const surplusToCredit = isNetReturn ? Math.abs(finalAmount) : mathResult.surplusToCredit;

      const isCreditSale = !isNetReturn && cartLogic.paymentMethod === 'credit';
      let remainingTotal = mathResult.effectiveTotal;

      const newDoc = {
        id: newDocId,
        type: isDebtSettlement ? 'payment' : isNetReturn ? 'return' : 'sale',
        date: new Date(now).toISOString(),
        amount: isDebtSettlement ? advancePayment : finalAmount,
        cashier: cashierName,
        details: isDebtSettlement
          ? []
          : cartLogic.cart.map((item: CartItem, index: number, arr: CartItem[]) => {
              let lineTotal = 0;
              if (isCreditSale) {
                if (index === arr.length - 1) {
                  lineTotal = remainingTotal;
                } else {
                  lineTotal = roundMoney(
                    calcLine(item.price || item.sellPrice || 0, item.qty || 0) *
                      (1 + cartLogic.creditMarkupPct)
                  );
                  remainingTotal = subMoney(remainingTotal, lineTotal);
                }
              } else {
                lineTotal = calcLine(item.price || item.sellPrice || 0, Math.abs(item.qty || 0));
              }
              return {
                id: item.id,
                name: item.name,
                qty: item.qty,
                price: isCreditSale
                  ? roundMoney(lineTotal / Math.abs(item.qty || 1))
                  : item.price || item.sellPrice || 0,
                cost: item.buyPrice || 0,
              };
            }),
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
      });

      try {
        const idempotencyKey = cartSessionId || crypto.randomUUID();
        await enqueue({
          endpoint: '/api/checkout',
          method: 'POST',
          payload: {
            cart: cartLogic.cart.map((i: CartItem) => ({
              id: i.id,
              qty: i.qty,
              isWholesale: i.isWholesale,
              unitType: i.unitType,
              price: i.price,
              priceCents: Math.round((i.price || 0) * 100),
            })),
            paymentMethod: cartLogic.paymentMethod,
            customerId: selectedCustomer?.id ?? null,
            amountPaid: advancePayment,
            amountPaidCents: Math.round((advancePayment || 0) * 100),
            cardPaid,
            cardPaidCents: Math.round((cardPaid || 0) * 100),
            idempotencyKey,
            clientTotal: Math.abs(cartLogic.total),
            clientTotalCents: Math.round(Math.abs(cartLogic.total) * 100),
            globalDiscount: cartLogic.globalDiscount || 0,
            globalDiscountCents: Math.round((cartLogic.globalDiscount || 0) * 100),
            creditMarkupPct: cartLogic.creditMarkupPct * 100,
          },
          idempotencyKey,
        });

        setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);
        setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);

        const nextProducts = updateInventoryAfterSale(
          products,
          cartLogic.cart,
          cartLogic.isReturnMode
        ) as Product[];
        cartLogic.cart.forEach((item: CartItem) => {
          const p = nextProducts.find((p: Product) => p.id === item.id);
          if (p) upsertProduct(p);
        });

        if (selectedCustomer) {
          const updatedCustomer = calculateCustomerBalancesAfterSale(
            selectedCustomer,
            finalAmount,
            cartLogic.isReturnMode,
            newDebtFromSale,
            usedCreditBalance,
            surplusToCredit
          );
          setCustomers((prev: Customer[]) =>
            prev.map(c => (c.id === selectedCustomer.id ? updatedCustomer : c))
          );
        }

        posSounds.playSuccess();
        logger.debug('✅ Sale confirmed and saved locally.', { newDocId, total: cartLogic.total });

        if (sendWhatsApp) {
          let text = `*فاتورة سوبربوس - YounesPOS*\\n\\n`;
          cartLogic.cart.forEach((item: CartItem) => {
            text += `🔹 ${item.name}: ${item.qty} x ${formatDZD(item.price)}\\n`;
          });

          text += `\\n*🧾 المجموع:* ${formatDZD(finalAmount)}`;
          if (cartLogic.globalDiscount > 0)
            text += `\\n*🎁 الخصم:* ${formatDZD(cartLogic.globalDiscount)}`;

          const isCredit = cartLogic.paymentMethod === 'credit';
          if (isCredit && selectedCustomer) {
            text += `\\n*💳 الديون المتبقية:* ${formatDZD((selectedCustomer.debt || 0) + newDebtFromSale)}`;
          }

          text += `\\n\\nشكراً لتعاملكم معنا! 🤝`;

          if (navigator.share) {
            navigator
              .share({
                title: 'فاتورة مبيعات',
                text: text,
              })
              .catch(console.error);
          } else if (selectedCustomer && selectedCustomer.phone) {
            const formattedPhone = selectedCustomer.phone.replace(/^0/, '213');
            const url = `https://wa.me/${formattedPhone}?text=${encodeURIComponent(text)}`;
            window.open(url, '_blank');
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

        const receiptData: ReceiptData = {
          invoiceNumber: newDocId,
          date: new Date(now),
          cashierName,
          customerName: selectedCustomer?.name,
          customerPhone: selectedCustomer?.phone,
          items: receiptItems,
          subtotalCents: toCents(Math.abs(cartLogic.total) + (cartLogic.globalDiscount || 0)),
          discountCents: toCents(cartLogic.globalDiscount || 0),
          totalCents: toCents(Math.abs(finalAmount)),
          payments: {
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

        const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
        const shouldPrint = storeSettings.autoPrintInvoice !== false;

        cartLogic.clearCart();
        setSelectedCustomerId(null);
        cartLogic.setPaymentMethod('cash');
        setIsCheckoutOpen(false);
        setResetSignal((prev: number) => prev + 1);
        setShowSuccessToast(true);
        setTimeout(() => setShowSuccessToast(false), 2000);

        if (shouldPrint) {
          void printerService.printReceipt(receiptData, storeSettings as unknown as PrinterConfig);
        } else if (storeSettings.autoOpenDrawer !== false && (advancePayment || 0) > 0) {
          void printerService.openCashDrawer(storeSettings as unknown as PrinterConfig);
        }

        setCartSessionId(uuid());
      } catch (err: unknown) {
        posSounds.playError();
        logger.error('Failed to confirm sale:', err);
        notify.error('فشل إتمام العملية. حاول مرة أخرى.');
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
    ]
  );
}
