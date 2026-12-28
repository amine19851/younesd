import { useCallback } from 'react';
import { logger } from '../../../../shared/utils/logger';
import { notify } from '../../../../shared/notify';
import { printerService, type PrinterConfig } from '../../../../core/hardware/printerService';
import { useStore } from '../../../../store/useStore';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { db } from '../../../../db/database';
import * as ApiClient from '../../../../api/client';
import { CustomersAPI } from '../../../../api/client';
import { enqueue } from '../../../../db/outbox';
import { isTransientNetworkError } from '../../../../shared/utils/offlineMutation';
import { uuid } from '../../../../lib/uuid';
import { computeCustomerDebtAfterPayment } from '../utils/posCustomerMath';
import type { Customer, LedgerEntry, ErpDocument } from '../../../../shared/types';
import type { Supplier } from '../../../../data/procurementTypes';

interface UsePosDrawerAndPaymentsParams {
  customers: Customer[];
  setCustomers: (updater: (prev: Customer[]) => Customer[]) => Promise<void> | void;
  setLedger: (updater: (prev: LedgerEntry[]) => LedgerEntry[]) => Promise<void> | void;
  setDocuments: (updater: (prev: ErpDocument[]) => ErpDocument[]) => Promise<void> | void;
  isTrainingMode: boolean;
  isOnline: boolean;
  cashierName: string;
  currentShiftId?: string;
  setIsDebtPaymentModalOpen: (open: boolean) => void;
  setIsCashflowOpen: (open: boolean) => void;
}

export function usePosDrawerAndPayments({
  customers,
  setCustomers,
  setLedger,
  setDocuments,
  isTrainingMode,
  isOnline,
  cashierName,
  currentShiftId,
  setIsDebtPaymentModalOpen,
  setIsCashflowOpen,
}: UsePosDrawerAndPaymentsParams) {
  const handleReprintLastReceipt = useCallback(async () => {
    const raw = localStorage.getItem('superpos_last_receipt');
    if (!raw) {
      posSounds.playError();
      notify.warning('لا توجد فاتورة سابقة لإعادة طباعتها');
      return;
    }
    try {
      const lastReceipt = JSON.parse(raw);
      lastReceipt.date = new Date(lastReceipt.date);
      notify.info('جاري إعادة طباعة آخر وصل...');
      const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
      const res = await printerService.printReceipt(
        lastReceipt,
        storeSettings as unknown as PrinterConfig
      );
      if (res && !res.success) {
        notify.error(res.error || 'تعذرت طباعة الفاتورة — تحقق من الطابعة');
      } else {
        posSounds.playSuccess();
        notify.success('تمت إعادة طباعة الوصل بنجاح');
      }
    } catch {
      notify.error('تعذرت قراءة بيانات الفاتورة السابقة');
    }
  }, []);

  const handleOpenCashDrawer = useCallback(async () => {
    try {
      const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
      const res = await printerService.openCashDrawer(storeSettings as unknown as PrinterConfig);
      if (!res.success) {
        logger.error('Failed to open cash drawer:', res.error);
        posSounds.playError();
        notify.error(
          res.error
            ? `تعذر فتح درج النقود: ${res.error}`
            : 'تعذر فتح درج النقود — تحقق من توصيل الطابعة/الدرج'
        );
        return;
      }
      posSounds.playSuccess();
      notify.success('تم فتح درج النقود');
    } catch (err) {
      logger.error('Failed to open cash drawer:', err);
      posSounds.playError();
      notify.error('تعذر فتح درج النقود — تحقق من توصيل الطابعة/الدرج');
    }
  }, []);

  const handleConfirmDebtPayment = useCallback(
    async (customerId: string | number, amount: number, customIdempotencyKey?: string) => {
      const customer = customers.find(c => c.id === customerId);
      if (!customer) throw new Error('الزبون غير موجود');
      const idempotencyKey = customIdempotencyKey || uuid();
      const amountCents = Math.round(amount * 100);
      const updatedCustomer = computeCustomerDebtAfterPayment(customer, amountCents);

      const applyLocalPaymentUpdate = async (documentId?: string, queuedOffline = false) => {
        await setCustomers((prev: Customer[]) =>
          prev.map((c: Customer) => (c.id === customerId ? updatedCustomer : c))
        );
        await db.customers.put(updatedCustomer);

        posSounds.playSuccess();
        if (queuedOffline) {
          notify.info(
            `تم تسجيل سداد ${amount.toLocaleString('en-US')} دج محلياً للزبون ${customer.name} — ستتم المزامنة عند توفر السيرفر.`
          );
        } else {
          notify.success(
            `تم بنجاح سداد مبلغ ${amount.toLocaleString('en-US')} دج من دين الزبون ${customer.name}`
          );
        }
        setIsDebtPaymentModalOpen(false);

        const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
        if (
          storeSettings.autoPrintInvoice !== false &&
          typeof printerService.printCashVoucher === 'function'
        ) {
          const prevDebtCents = Math.round(
            Number(customer.currentDebtCents ?? (customer.debt ?? customer.currentDebt ?? 0) * 100)
          );
          const nextDebtCents = Math.round(
            Number(
              updatedCustomer.currentDebtCents ??
                (updatedCustomer.debt ?? updatedCustomer.currentDebt ?? 0) * 100
            )
          );
          void printerService
            .printCashVoucher(
              {
                voucherType: 'debt_payment',
                reference: documentId || `PAY-${idempotencyKey.slice(0, 8)}`,
                amountCents,
                reason: `تسديد دفعة دين زبون - ${customer.name}`,
                cashierName,
                partyName: customer.name,
                partyPhone: customer.phone,
                previousDebtCents: prevDebtCents,
                remainingDebtCents: nextDebtCents,
              },
              storeSettings as unknown as PrinterConfig
            )
            .catch(() => {});
        } else if (storeSettings.autoOpenDrawer !== false) {
          void printerService.openCashDrawer(storeSettings as unknown as PrinterConfig);
        }
        return { documentId };
      };

      const queueOfflineDebtPayment = async () => {
        const clientDocId = `tmp_pay_${idempotencyKey}`;
        await enqueue({
          endpoint: `/api/customers/${customerId}/payment`,
          method: 'POST',
          payload: {
            amount,
            amountCents,
            paymentMethod: 'cash',
            idempotencyKey,
            clientDocId,
          },
          idempotencyKey,
          rollback: {
            type: 'checkout_optimistic',
            clientDocId,
            previousCustomer: customer,
          },
        });
        return applyLocalPaymentUpdate(clientDocId, true);
      };

      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return queueOfflineDebtPayment();
      }

      try {
        const payRes = await CustomersAPI.pay(customerId, { amount, amountCents, idempotencyKey });
        const docId =
          payRes && payRes.document && 'id' in payRes.document
            ? String((payRes.document as { id: string | number }).id)
            : undefined;
        return applyLocalPaymentUpdate(docId, false);
      } catch (err) {
        if (isTransientNetworkError(err)) {
          return queueOfflineDebtPayment();
        }
        logger.error('Error confirming debt payment from POS:', err);
        posSounds.playError();
        notify.error('فشل تسجيل الدفعة في الخادم. حاول مرة أخرى.');
        throw err;
      }
    },
    [customers, setCustomers, isOnline, cashierName, setIsDebtPaymentModalOpen]
  );

  const handleCashFlowConfirm = useCallback(
    async (
      amount: number,
      reason: string,
      type: 'in' | 'out',
      supplierId?: string | number,
      supplierName?: string
    ) => {
      if (isTrainingMode) {
        notify.success('تمت العملية في وضع التدريب بنجاح (لم يتم الحفظ في القاعدة).');
        setIsCashflowOpen(false);
        return;
      }

      const date = new Date().toISOString();
      const amountCents = Math.round(amount * 100);

      // سداد دفعة مورد من نقدية الدرج (Décaissement Fournisseur)
      if (type === 'out' && supplierId) {
        const paymentDocId = `PAY-${uuid().substring(0, 8)}`;
        const idempotencyKey = uuid();

        const entries: LedgerEntry[] = [
          {
            id: `LED-${uuid()}-1`,
            date,
            account: 'cash',
            debit: 0,
            credit: amount,
            debitCents: 0,
            creditCents: amountCents,
            description: reason || `تسديد دفعة للمورد - ${supplierName || supplierId}`,
            documentRef: paymentDocId,
          },
          {
            id: `LED-${uuid()}-2`,
            date,
            account: 'AccountsPayable',
            debit: amount,
            credit: 0,
            debitCents: amountCents,
            creditCents: 0,
            description: reason || `تسديد دفعة للمورد - ${supplierName || supplierId}`,
            documentRef: paymentDocId,
          },
        ];

        const newDoc: ErpDocument = {
          id: paymentDocId,
          type: 'payment',
          date,
          amount,
          amountCents,
          status: 'مكتمل',
          details: reason || `تسديد دفعة مورد - ${supplierName || supplierId}`,
          metadata: {
            supplierId: String(supplierId),
            ...(currentShiftId ? { shiftId: currentShiftId } : {}),
          },
        };

        const supplierPayload = {
          amount,
          amountCents,
          reference: `POS-${paymentDocId}`,
          notes: reason,
          paymentMethod: 'cash',
          idempotencyKey,
        };

        try {
          const runtimeSuppliersApi = (
            ApiClient as {
              SuppliersAPI?: {
                pay?: (
                  id: string | number,
                  body: Record<string, unknown>
                ) => Promise<{ success?: boolean; docId?: string; supplier?: unknown }>;
              };
            }
          ).SuppliersAPI;
          const canCallDirectSupplierPay =
            isOnline !== false &&
            (typeof navigator === 'undefined' || navigator.onLine !== false) &&
            typeof runtimeSuppliersApi?.pay === 'function';

          let finalDocId = paymentDocId;
          if (canCallDirectSupplierPay && runtimeSuppliersApi?.pay) {
            try {
              const payRes = await runtimeSuppliersApi.pay(supplierId, supplierPayload);
              if (payRes?.docId) finalDocId = String(payRes.docId);
            } catch (payErr) {
              if (isTransientNetworkError(payErr)) {
                await enqueue({
                  endpoint: `/api/suppliers/${supplierId}/payment`,
                  method: 'POST',
                  payload: supplierPayload,
                  idempotencyKey,
                });
              } else {
                const rawErr = payErr as
                  { payload?: Record<string, unknown> } | Record<string, unknown>;
                const apiErr = (
                  rawErr && typeof rawErr === 'object' && 'payload' in rawErr && rawErr.payload
                    ? rawErr.payload
                    : rawErr
                ) as Record<string, unknown>;
                const errMsg =
                  typeof apiErr?.error === 'string' && apiErr.error.trim()
                    ? apiErr.error
                    : 'حدث خطأ أثناء صرف دفعة المورد!';
                posSounds.playError();
                notify.error(errMsg);
                throw new Error(errMsg);
              }
            }
          } else {
            await enqueue({
              endpoint: `/api/suppliers/${supplierId}/payment`,
              method: 'POST',
              payload: supplierPayload,
              idempotencyKey,
            });
          }

          await setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);
          await setDocuments((prev: ErpDocument[]) => [{ ...newDoc, id: finalDocId }, ...prev]);

          const setSuppliers = useStore.getState().setSuppliers;
          if (typeof setSuppliers === 'function') {
            await setSuppliers((prev: Supplier[]) =>
              prev.map(s =>
                String(s.id) === String(supplierId)
                  ? {
                      ...s,
                      debt: Math.max(0, (s.debt ?? s.outstandingBalance ?? 0) - amount),
                      outstandingBalance: Math.max(
                        0,
                        (s.outstandingBalance ?? s.debt ?? 0) - amount
                      ),
                    }
                  : s
              )
            );
          }

          const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
          if (
            storeSettings.autoPrintInvoice !== false &&
            typeof printerService.printCashVoucher === 'function'
          ) {
            void printerService
              .printCashVoucher(
                {
                  voucherType: 'voucher_out',
                  reference: finalDocId,
                  amountCents,
                  reason: reason || `تسديد دفعة مورد - ${supplierName || supplierId}`,
                  cashierName,
                  partyName: supplierName,
                },
                storeSettings as unknown as PrinterConfig
              )
              .catch(() => {});
          }

          posSounds.playSuccess();
          notify.success(
            `تم صرف دفعة للمورد "${supplierName || ''}" بمبلغ ${amount.toLocaleString('ar-DZ')} دج بنجاح!`
          );
        } catch (err) {
          logger.error('❌ Error recording supplier payout from cash drawer:', err);
          posSounds.playError();
          if (err instanceof Error && err.message) {
            throw err;
          }
          notify.error('حدث خطأ أثناء صرف دفعة المورد!');
          throw new Error('حدث خطأ أثناء صرف دفعة المورد!');
        }
        return;
      }

      const docId = `CF-tmp_${uuid().substring(0, 6)}`;

      const entries: LedgerEntry[] = [
        {
          id: `LED-tmp_${uuid()}-1`,
          date,
          account: 'cash',
          debit: type === 'in' ? amount : 0,
          credit: type === 'out' ? amount : 0,
          debitCents: type === 'in' ? amountCents : 0,
          creditCents: type === 'out' ? amountCents : 0,
          description: reason,
          documentRef: docId,
        },
        {
          id: `LED-tmp_${uuid()}-2`,
          date,
          account: type === 'in' ? 'equity' : 'expense',
          debit: type === 'out' ? amount : 0,
          credit: type === 'in' ? amount : 0,
          debitCents: type === 'out' ? amountCents : 0,
          creditCents: type === 'in' ? amountCents : 0,
          description: reason,
          documentRef: docId,
        },
      ];

      const newDoc: ErpDocument = {
        id: docId,
        type: 'cashflow',
        date,
        amount,
        amountCents,
        status: 'مكتمل',
        details: `${type === 'in' ? 'إيداع نقدي' : 'سحب مصروف'}: ${reason}`,
        metadata: currentShiftId ? { shiftId: currentShiftId } : {},
      };

      try {
        const idempotencyKey = uuid();
        const cashflowPayload = {
          cart: [],
          total: amount,
          totalCents: amountCents,
          paymentMethod: 'cash',
          newDoc,
          entries,
          idempotencyKey,
          metadata: currentShiftId ? { shiftId: currentShiftId } : {},
        };

        const runtimePosApi = (
          ApiClient as {
            PosAPI?: {
              checkout?: (body: Record<string, unknown>) => Promise<unknown>;
            };
          }
        ).PosAPI;
        const canCallDirectCashflow =
          isOnline !== false &&
          (typeof navigator === 'undefined' || navigator.onLine !== false) &&
          typeof runtimePosApi?.checkout === 'function';

        if (canCallDirectCashflow && runtimePosApi?.checkout) {
          try {
            await runtimePosApi.checkout(cashflowPayload);
          } catch (cfErr) {
            if (isTransientNetworkError(cfErr)) {
              await enqueue({
                endpoint: '/api/checkout',
                method: 'POST',
                payload: cashflowPayload,
                idempotencyKey,
              });
            } else {
              const rawErr = cfErr as
                { payload?: Record<string, unknown> } | Record<string, unknown>;
              const apiErr = (
                rawErr && typeof rawErr === 'object' && 'payload' in rawErr && rawErr.payload
                  ? rawErr.payload
                  : rawErr
              ) as Record<string, unknown>;
              const errMsg =
                typeof apiErr?.error === 'string' && apiErr.error.trim()
                  ? apiErr.error
                  : 'تعذر تسجيل حركة الصندوق. تحقق من رصيد درج الوردية.';
              posSounds.playError();
              notify.error(errMsg);
              throw new Error(errMsg);
            }
          }
        } else {
          await enqueue({
            endpoint: '/api/checkout', // cashflow is processed by checkout backend
            method: 'POST',
            payload: cashflowPayload,
            idempotencyKey,
          });
        }

        await setLedger((prev: LedgerEntry[]) => [...entries, ...prev]);
        await setDocuments((prev: ErpDocument[]) => [newDoc, ...prev]);

        const storeSettings = (useStore.getState().settings || {}) as Record<string, unknown>;
        if (
          storeSettings.autoPrintInvoice !== false &&
          typeof printerService.printCashVoucher === 'function'
        ) {
          void printerService
            .printCashVoucher(
              {
                voucherType: type === 'in' ? 'voucher_in' : 'voucher_out',
                reference: docId,
                amountCents,
                reason,
                cashierName,
              },
              storeSettings as unknown as PrinterConfig
            )
            .catch(() => {});
        } else if (
          storeSettings.autoOpenDrawer !== false &&
          typeof printerService.openCashDrawer === 'function'
        ) {
          void printerService
            .openCashDrawer(storeSettings as unknown as PrinterConfig)
            .catch(() => {});
        }

        posSounds.playSuccess();
        notify.success('تم تسجيل حركة الصندوق بنجاح!');
      } catch (err) {
        logger.error('❌ Error recording cashflow:', err);
        posSounds.playError();
        if (err instanceof Error && err.message) {
          throw err;
        }
        notify.error('حدث خطأ أثناء الاتصال بالخادم. لم يتم تسجيل الحركة!');
        throw new Error('حدث خطأ أثناء الاتصال بالخادم. لم يتم تسجيل الحركة!');
      }
    },
    [
      setLedger,
      setDocuments,
      isTrainingMode,
      currentShiftId,
      isOnline,
      cashierName,
      setIsCashflowOpen,
    ]
  );

  return {
    handleReprintLastReceipt,
    handleOpenCashDrawer,
    handleConfirmDebtPayment,
    handleCashFlowConfirm,
  };
}
