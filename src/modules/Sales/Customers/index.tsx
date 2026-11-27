import { logger } from '../../../shared/utils/logger';
import { notify } from '../../../shared/notify';
import type { Customer, ErpDocument, LedgerEntry as StoreLedgerEntry } from '../../../shared/types';
import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { motion } from 'framer-motion';
import { UserPlus, FileSpreadsheet } from 'lucide-react';
import { CustomersList } from './components/CustomersList';
import { DebtKPICards } from './components/DebtKPICards';
import { QuickPaymentModal } from './components/QuickPaymentModal';
import { CustomerFormModal } from './components/CustomerFormModal';
import { CustomerProfile } from './components/CustomerProfile';
import { ReceiptVoucherModal } from './components/ReceiptVoucherModal';
import { useStore, type AppState } from '../../../store/useStore';
import { CustomersAPI, AiAPI } from '../../../api/client';
import { stripBase64Prefix } from '../../../shared/utils/imageOptimizer';
import { db } from '../../../db/database';
import { enqueue } from '../../../db/outbox';
import type { LedgerEntry as CustomerLedgerEntry } from './components/CustomerLedger';
import { exportCustomersListToCsv } from './utils/exportCustomersCsv';
import { getAlgiersYMD } from '../../Reports/utils/algiersDateRanges';

import { uuid } from '../../../lib/uuid';

/**
 * المنسّق الرئيسي لوحدة الزبائن
 * يربط بين: قائمة الزبائن، بطاقات KPI، نافذة الدفع، نافذة الإضافة/التعديل، وسجل الحركات.
 */
export default function CustomersModule({
  lang: _lang = 'ar',
  setActiveTab,
}: {
  lang?: 'ar' | 'fr';
  setActiveTab?: (tab: string, subTab?: string, filter?: string) => void;
}) {
  const storeCustomers = useStore((state: AppState) => state.customers);
  const setCustomers = useStore((state: AppState) => state.setCustomers);

  const isCustomerLedgerEntry = (value: unknown): value is CustomerLedgerEntry => {
    if (typeof value !== 'object' || value === null) return false;
    const entry = value as Record<string, unknown>;
    return (
      typeof entry.id === 'string' &&
      typeof entry.date === 'string' &&
      (entry.type === 'credit_sale' ||
        entry.type === 'payment' ||
        entry.type === 'return_credit') &&
      typeof entry.amount === 'number' &&
      typeof entry.description === 'string' &&
      typeof entry.balanceAfter === 'number'
    );
  };

  // تحويل بيانات الـ Store إلى الواجهة الجزائرية
  const customers: Customer[] = (storeCustomers || []).map((c: Customer) => ({
    ...c,
    id: c.id,
    name: c.name || '',
    phone: c.phone || '',
    category: c.category || 'عادي',
    creditLimit: c.creditLimit ?? 10000,
    debt: c.debt ?? c.balance ?? 0,
    balance: c.balance ?? 0,
    creditBalance: c.creditBalance ?? 0,
    lifetimeValue: c.lifetimeValue ?? 0,
    loyaltyPoints: c.loyaltyPoints ?? 0,
    blacklist: c.blacklist ?? false,
    address: c.address || '',
    note: c.note || '',
  }));

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | number | null>(null);
  const selectedCustomer = useMemo(() => {
    return customers.find((c: Customer) => c.id === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  const [paymentCustomer, setPaymentCustomer] = useState<Customer | null>(null);
  const [isPaymentOpen, setIsPaymentOpen] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [receiptDocument, setReceiptDocument] = useState<{
    id: string;
    date: string;
    amount: number;
  } | null>(null);
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);

  // حركات الزبون المحدد
  const [ledgerEntries, setLedgerEntries] = useState<CustomerLedgerEntry[]>([]);

  const handleSelectCustomer = useCallback((c: Customer) => {
    setSelectedCustomerId(c.id);
  }, []);

  const storeLedger = useStore((state: AppState) => state.ledger) as StoreLedgerEntry[];
  const storeDocuments = useStore((state: AppState) => state.documents) as ErpDocument[];
  const setDocuments = useStore((state: AppState) => state.setDocuments);

  const buildOfflineCustomerEntries = useCallback(
    (custId: string | number): CustomerLedgerEntry[] => {
      const targetId = String(custId);
      const parseObj = (val: unknown): Record<string, unknown> => {
        if (val && typeof val === 'object' && !Array.isArray(val))
          return val as Record<string, unknown>;
        if (typeof val === 'string') {
          try {
            const p: unknown = JSON.parse(val);
            if (p && typeof p === 'object' && !Array.isArray(p))
              return p as Record<string, unknown>;
          } catch {
            return {};
          }
        }
        return {};
      };

      const matchingDocs = (storeDocuments || [])
        .filter(d => {
          if (d.status === 'cancelled' || d.status === 'ملغاة') return false;
          const meta = parseObj(d.metadata);
          const det = parseObj(d.details);
          const docCust = meta.customerId ?? det.customerId;
          return docCust !== undefined && docCust !== null && String(docCust) === targetId;
        })
        .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

      let runningBalance = 0;
      const entries: CustomerLedgerEntry[] = [];

      for (const doc of matchingDocs) {
        const meta = parseObj(doc.metadata);
        const det = parseObj(doc.details);
        let type: CustomerLedgerEntry['type'] | null = null;
        let amount = 0;

        if (doc.type === 'payment') {
          type = 'payment';
          amount = Math.abs(
            Number(doc.amount ?? (typeof doc.amountCents === 'number' ? doc.amountCents / 100 : 0))
          );
          runningBalance -= amount;
        } else if (doc.type === 'return') {
          const isCreditRet =
            meta.refundMethod === 'credit' || Number(det.surplusToCredit || 0) > 0;
          if (!isCreditRet) continue;
          type = 'return_credit';
          amount = Math.abs(
            Number(doc.amount ?? (typeof doc.amountCents === 'number' ? doc.amountCents / 100 : 0))
          );
          runningBalance -= amount;
        } else if (doc.type === 'opening_balance') {
          type = 'credit_sale';
          amount = Math.abs(
            Number(doc.amount ?? (typeof doc.amountCents === 'number' ? doc.amountCents / 100 : 0))
          );
          runningBalance += amount;
        } else if (doc.type === 'sale') {
          const debtPart = Number(det.newDebtFromSale ?? 0);
          const surplusPart = Number(det.surplusToCredit ?? 0);
          if (debtPart > 0) {
            type = 'credit_sale';
            amount = debtPart;
            runningBalance += amount;
          } else if (surplusPart > 0) {
            type = 'payment';
            amount = surplusPart;
            runningBalance -= amount;
          } else if (det.paymentMethod === 'credit') {
            type = 'credit_sale';
            amount = Math.abs(Number(doc.amount ?? 0));
            runningBalance += amount;
          } else {
            continue;
          }
        }

        if (type && amount > 0) {
          entries.push({
            id: String(doc.id),
            date: String(doc.date || ''),
            type,
            amount,
            description: String(
              det.description || doc.reference || (type === 'payment' ? 'دفعة مالية' : 'حركة زبون')
            ),
            balanceAfter: Math.round(runningBalance * 100) / 100,
            documentRef: String(doc.id),
          });
        }
      }

      if (entries.length > 0) return entries;

      return (storeLedger as unknown as unknown[])
        .filter(isCustomerLedgerEntry)
        .filter(
          (l: CustomerLedgerEntry) =>
            String(
              (l as unknown as { customerId?: string | number; contactId?: string | number })
                .customerId ||
                (l as unknown as { customerId?: string | number; contactId?: string | number })
                  .contactId
            ) === targetId
        );
    },
    [storeDocuments, storeLedger]
  );

  useEffect(() => {
    if (!selectedCustomerId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLedgerEntries([]);
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLedgerEntries(buildOfflineCustomerEntries(selectedCustomerId));
      return;
    }

    CustomersAPI.getLedger(selectedCustomerId)
      .then((data: unknown[]) => {
        if (Array.isArray(data) && data.every(isCustomerLedgerEntry)) {
          setLedgerEntries(data);
        }
      })
      .catch(err => {
        logger.error('Error fetching ledger:', err);
        const localMatches = buildOfflineCustomerEntries(selectedCustomerId);
        if (localMatches.length > 0) {
          setLedgerEntries(localMatches);
        }
      });
  }, [
    selectedCustomerId,
    storeCustomers,
    storeLedger,
    storeDocuments,
    buildOfflineCustomerEntries,
  ]);

  const handleEditCustomer = useCallback((c: Customer) => {
    setEditingCustomer(c);
    setIsFormOpen(true);
  }, []);

  const handleToggleBlacklist = useCallback(
    (c: Customer) => {
      const updated = { ...c, blacklist: !c.blacklist };
      CustomersAPI.update(c.id, updated)
        .then(async res => {
          if (res.success && res.customer) {
            setCustomers((prev: Customer[]) =>
              prev.map((item: Customer) => (item.id === c.id ? res.customer : item))
            );
            await db.customers.put(res.customer);
          }
        })
        .catch(err => logger.error('Error toggling blacklist:', err));
    },
    [setCustomers]
  );

  const handleDeleteCustomer = useCallback(
    async (id: string | number) => {
      const target = customers.find((c: Customer) => c.id === id);
      const debt = target?.debt ?? target?.balance ?? 0;
      const credit = target?.creditBalance ?? 0;
      if (debt > 0 || credit > 0) {
        notify.error(
          'لا يمكن حذف الزبون لوجود رصيد مالي قائم (ديون أو رصيد دائن). يرجى تسوية الحساب أولاً.'
        );
        return;
      }

      if (await notify.confirm('هل أنت متأكد من حذف هذا الزبون بالكامل من السجل؟')) {
        try {
          await CustomersAPI.remove(id);
          setCustomers((prev: Customer[]) => prev.filter((c: Customer) => c.id !== id));
          if (selectedCustomerId === id) {
            setSelectedCustomerId(null);
          }
          await db.customers.where('id').equals(id).delete();
          notify.success('تم حذف الزبون بنجاح');
        } catch (err: unknown) {
          logger.error('Error deleting customer:', err);
          const msg = (err as Error)?.message || 'تعذر حذف الزبون';
          notify.error(msg);
        }
      }
    },
    [customers, setCustomers, selectedCustomerId]
  );

  const handleSaveCustomer = useCallback(
    async (data: Partial<Customer>) => {
      const isEdit = !!data.id;

      // دعم العمل دون اتصال (Offline-First) عند عدم وجود إنترنت
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        try {
          if (isEdit) {
            const updatedCustomer: Customer = {
              ...data,
              id: data.id!,
              debt: data.debt ?? 0,
              creditBalance: data.creditBalance ?? 0,
            } as Customer;

            setCustomers((prev: Customer[]) =>
              prev.map((c: Customer) => (c.id === data.id ? { ...c, ...updatedCustomer } : c))
            );
            await db.customers.put(updatedCustomer);
            await enqueue({
              endpoint: `/api/customers/${data.id}`,
              method: 'PUT',
              payload: data,
              idempotencyKey: uuid(),
            });
            setEditingCustomer(null);
            setIsFormOpen(false);
            notify.success(
              'تم تحديث بيانات الزبون محلياً وستتم المزامنة تلقائياً عند عودة الاتصال'
            );
            return;
          } else {
            const newCustomer: Customer = {
              id: `cust-offline-${uuid()}`,
              name: data.name || '',
              phone: data.phone || '',
              debt: 0,
              creditBalance: 0,
              creditLimit: data.creditLimit ?? 10000,
              balance: 0,
              category: data.category || 'عادي',
              address: data.address || '',
              note: data.note || '',
              nif: data.nif || null,
              nis: data.nis || null,
              rc: data.rc || null,
              art: data.art || null,
              loyaltyPoints: 0,
              lifetimeValue: 0,
              blacklist: false,
            };

            setCustomers((prev: Customer[]) => [...prev, newCustomer]);
            await db.customers.put(newCustomer);
            await enqueue({
              endpoint: '/api/customers',
              method: 'POST',
              payload: newCustomer,
              idempotencyKey: uuid(),
            });
            setEditingCustomer(null);
            setIsFormOpen(false);
            notify.success('تم حفظ الزبون الجديد محلياً وستتم المزامنة تلقائياً عند عودة الاتصال');
            return;
          }
        } catch (offlineErr) {
          logger.error('Error saving customer offline:', offlineErr);
          notify.error('تعذر حفظ بيانات الزبون محلياً');
          throw offlineErr;
        }
      }

      try {
        const result = isEdit
          ? await CustomersAPI.update(data.id as string | number, data)
          : await CustomersAPI.create(data);

        if (result.success) {
          const savedCustomer = result.customer;
          setCustomers((prev: Customer[]) => {
            if (isEdit) {
              return prev.map((c: Customer) => (c.id === savedCustomer.id ? savedCustomer : c));
            } else {
              if (prev.some((c: Customer) => c.id === savedCustomer.id)) return prev;
              return [...prev, savedCustomer];
            }
          });
          await db.customers.put(savedCustomer);
          setEditingCustomer(null);
          setIsFormOpen(false);
          notify.success(isEdit ? 'تم تحديث بيانات الزبون بنجاح' : 'تم إضافة الزبون بنجاح');
        } else {
          throw new Error((result as { error?: string })?.error || 'فشل حفظ بيانات الزبون');
        }
      } catch (err: unknown) {
        logger.error('Error saving customer:', err);
        const msg = (err as Error)?.message || 'فشل حفظ بيانات الزبون';
        notify.error(msg);
        throw err;
      }
    },
    [setCustomers]
  );

  const handleConfirmPayment = useCallback(
    async (
      customerId: string | number,
      amount: number,
      customIdempotencyKey?: string,
      shouldPrintReceipt?: boolean,
      details?: {
        paymentMethod?: string;
        transactionId?: string;
        senderName?: string;
        recipientAccount?: string;
        scannedImage?: string;
      }
    ) => {
      if (typeof amount !== 'number' || isNaN(amount) || amount <= 0 || !isFinite(amount)) {
        return Promise.reject(new Error('مبلغ السداد غير صالح'));
      }
      const customer = customers.find(c => c.id === customerId);
      if (!customer) return Promise.reject(new Error('الزبون غير موجود'));
      const idempotencyKey = customIdempotencyKey || uuid();
      const amountCents = Math.round(amount * 100);

      const currentDebtCents = Math.max(
        0,
        customer.currentDebtCents ?? (customer.debt ? Math.round(customer.debt * 100) : 0)
      );
      let creditBalanceCents = Math.max(
        0,
        customer.creditBalanceCents ??
          (customer.creditBalance ? Math.round(customer.creditBalance * 100) : 0)
      );

      let newDebtCents = currentDebtCents;
      if (amountCents > currentDebtCents) {
        creditBalanceCents += amountCents - currentDebtCents;
        newDebtCents = 0;
      } else {
        newDebtCents -= amountCents;
      }

      const updatedCustomer: Customer = {
        ...customer,
        debt: newDebtCents / 100,
        currentDebt: newDebtCents / 100,
        currentDebtCents: newDebtCents,
        creditBalance: creditBalanceCents / 100,
        creditBalanceCents: creditBalanceCents,
      };

      // إذا كان الجهاز في وضع عدم الاتصال (Offline-First)
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        try {
          setCustomers((prev: Customer[]) =>
            prev.map((c: Customer) => (c.id === customerId ? updatedCustomer : c))
          );
          await db.customers.put(updatedCustomer);

          const netBalanceAfter =
            newDebtCents > 0
              ? newDebtCents / 100
              : creditBalanceCents > 0
                ? -(creditBalanceCents / 100)
                : 0;
          const offlineDocDate = `${getAlgiersYMD()} ${new Date().toISOString().slice(11, 16)}`;
          const offlineDoc: ErpDocument = {
            id: `DOC-PAY-LOCAL-${idempotencyKey}`,
            type: 'payment',
            date: offlineDocDate,
            amount,
            amountCents,
            status: 'posted',
            details: {
              description: 'تسديد نقدي لتسوية الديون (محلي - بانتظار المزامنة)',
              customerId,
            } as unknown as ErpDocument['details'],
            metadata: { customerId, isLocalOffline: true },
          };
          await setDocuments((prev: ErpDocument[]) => [offlineDoc, ...prev]);

          const localEntry: CustomerLedgerEntry = {
            id: `led-local-${idempotencyKey}`,
            date: offlineDocDate,
            type: 'payment',
            amount,
            description: 'تسديد نقدي لتسوية الديون (محلي - بانتظار المزامنة)',
            balanceAfter: netBalanceAfter,
          };
          setLedgerEntries(prev => [localEntry, ...prev]);

          await enqueue({
            endpoint: `/api/customers/${customerId}/payment`,
            method: 'POST',
            payload: { amount, amountCents, idempotencyKey },
            idempotencyKey,
          });

          setIsPaymentOpen(false);
          notify.success(
            `تم حفظ دفعة بقيمة ${amount.toLocaleString('en-US')} دج من الزبون ${customer.name} محلياً وستتم المزامنة تلقائياً فور عودة الاتصال.`
          );

          if (shouldPrintReceipt) {
            setReceiptDocument({
              id: `REC-OFFLINE-${uuid().slice(0, 8).toUpperCase()}`,
              date: new Date().toISOString(),
              amount,
            });
            setIsReceiptOpen(true);
          }
          return;
        } catch (offlineErr) {
          logger.error('Error saving offline payment:', offlineErr);
          notify.error('تعذر حفظ الدفعة محلياً');
          throw offlineErr;
        }
      }

      return CustomersAPI.pay(customerId, { amount, amountCents, idempotencyKey })
        .then(async _res => {
          try {
            setCustomers((prev: Customer[]) =>
              prev.map((c: Customer) => {
                if (c.id === customerId) {
                  return updatedCustomer;
                }
                return c;
              })
            );
            // Server will broadcast ledger and documents updates via socket.

            await db.customers.put(updatedCustomer);

            const paymentDocId =
              _res &&
              typeof _res === 'object' &&
              'document' in _res &&
              _res.document &&
              typeof _res.document === 'object' &&
              'id' in _res.document
                ? String((_res.document as { id: string | number }).id)
                : `REC-${uuid().slice(0, 8).toUpperCase()}`;

            const netOnlineBalanceAfter =
              newDebtCents > 0
                ? newDebtCents / 100
                : creditBalanceCents > 0
                  ? -(creditBalanceCents / 100)
                  : 0;
            const paymentEntry: CustomerLedgerEntry = {
              id: paymentDocId || `led-${idempotencyKey}`,
              date: new Date().toISOString(),
              type: 'payment',
              amount,
              description: details?.transactionId
                ? `تسديد (${details.paymentMethod === 'baridimob' ? 'بريدي موب' : details.paymentMethod === 'cheque' ? 'شيك' : 'حوالة'} #${details.transactionId})`
                : 'تسديد نقدي لتصفية الديون المستحقة',
              balanceAfter: netOnlineBalanceAfter,
            };
            setLedgerEntries(prev => [paymentEntry, ...prev]);

            if (details?.scannedImage) {
              try {
                const { base64Data, mimeType } = stripBase64Prefix(details.scannedImage);
                await AiAPI.attachDocument({
                  entityType: 'customer_payment',
                  entityId: paymentDocId || idempotencyKey,
                  imageBase64: base64Data,
                  mimeType,
                });
              } catch (attachErr) {
                logger.warn('Failed to attach payment slip:', attachErr);
              }
            }

            setIsPaymentOpen(false);
            notify.success(
              `تم بنجاح تسجيل دفعة بقيمة ${amount.toLocaleString()} دج من الزبون ${customer.name} وتخفيض الدين.`
            );

            if (shouldPrintReceipt) {
              setReceiptDocument({
                id: paymentDocId,
                date: new Date().toISOString(),
                amount,
              });
              setIsReceiptOpen(true);
            }
          } catch (localErr) {
            logger.error('Error updating local state/db after successful payment:', localErr);
            setIsPaymentOpen(false);
            notify.error('تم تسجيل الدفعة في الخادم لكن تعذر تحديث العرض المحلي، أعد تحميل الصفحة');
          }
        })
        .catch(err => {
          logger.error('Error confirming payment:', err);
          const msg = err?.message || 'فشل تسجيل الدفعة، لم يتم تسجيل أي مبلغ';
          notify.error(msg);
          throw err;
        });
    },
    [customers, setCustomers, setDocuments]
  );

  return (
    <div className="flex flex-col gap-6 max-w-7xl mx-auto p-1 pb-12" dir="rtl">
      {!selectedCustomer ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          className="flex flex-col gap-5"
        >
          {/* صف البطاقات العلوية (KPI) */}
          <DebtKPICards customers={customers} />

          {/* زر إضافة زبون وتصدير الزبائن */}
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">سجل الزبائن</h2>
            <div className="flex items-center gap-3">
              <button
                onClick={() => exportCustomersListToCsv(customers)}
                className="flex items-center gap-2 px-4 py-2.5 bg-white dark:bg-slate-800/80 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-xl shadow-sm font-bold text-sm transition-all active:scale-95 cursor-pointer"
                title="تصدير قائمة الزبائن والديون إلى Excel / CSV"
              >
                <FileSpreadsheet size={18} className="text-emerald-600 dark:text-emerald-400" />
                تصدير إلى Excel
              </button>
              <button
                onClick={() => {
                  setEditingCustomer(null);
                  setIsFormOpen(true);
                }}
                className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white rounded-xl shadow-lg shadow-blue-500/20 font-bold text-sm transition-all active:scale-95 cursor-pointer"
              >
                <UserPlus size={18} /> إضافة زبون جديد
              </button>
            </div>
          </div>

          {/* جدول الزبائن (يأخذ عرض الشاشة بالكامل) */}
          <div className="w-full">
            <CustomersList
              customers={customers}
              onSelectCustomer={handleSelectCustomer}
              onEditCustomer={handleEditCustomer}
              onToggleBlacklist={handleToggleBlacklist}
              onDeleteCustomer={handleDeleteCustomer}
              onViewDetails={id => setSelectedCustomerId(id)}
              onPayment={id => {
                const target = customers.find(c => c.id === id);
                setPaymentCustomer(target || null);
                setIsPaymentOpen(true);
              }}
            />
          </div>
        </motion.div>
      ) : (
        <CustomerProfile
          customer={selectedCustomer}
          ledgerEntries={ledgerEntries}
          onBack={() => setSelectedCustomerId(null)}
          onEdit={handleEditCustomer}
          onCollectPayment={() => {
            setPaymentCustomer(selectedCustomer);
            setIsPaymentOpen(true);
          }}
          onViewInvoice={docId => setActiveTab && setActiveTab('reports', 'invoices', docId)}
        />
      )}

      {/* النوافذ المنبثقة */}
      <QuickPaymentModal
        isOpen={isPaymentOpen}
        onClose={() => {
          setIsPaymentOpen(false);
          setPaymentCustomer(null);
        }}
        customer={paymentCustomer || selectedCustomer}
        onConfirmPayment={handleConfirmPayment}
      />

      <CustomerFormModal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingCustomer(null);
        }}
        onSave={handleSaveCustomer}
        editingCustomer={editingCustomer}
      />

      <ReceiptVoucherModal
        isOpen={isReceiptOpen}
        onClose={() => {
          setIsReceiptOpen(false);
          setReceiptDocument(null);
        }}
        document={receiptDocument}
        customerName={paymentCustomer?.name || selectedCustomer?.name || ''}
      />
    </div>
  );
}
