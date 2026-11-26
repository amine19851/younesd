import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Card } from '../../../shared/components/ui/Card';
import {
  UsersRound,
  Truck,
  ArrowLeftRight,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { CustomersAPI, apiFetch } from '../../../api/client';
import { formatDZD } from '../../../shared/utils/format';
import { fromCents, toCents } from '../../../core/financial/money';
import type { Customer } from '../../../shared/types';
import type { Supplier } from '../../../data/procurementTypes';

export function ReceivablesPayablesCard() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const fetchData = useCallback(() => {
    setRefreshToken(r => r + 1);
  }, []);

  useEffect(() => {
    let isCancelled = false;

    void Promise.resolve().then(async () => {
      if (isCancelled) return;
      setLoading(true);
      setError(null);
      try {
        const [custData, suppData] = await Promise.all([
          CustomersAPI.getAll().catch(() => []),
          apiFetch<Supplier[] | { success?: boolean; suppliers?: Supplier[] }>(
            '/api/suppliers'
          ).catch(() => []),
        ]);

        if (isCancelled) return;
        setCustomers(Array.isArray(custData) ? custData : []);
        const suppList = Array.isArray(suppData)
          ? suppData
          : Array.isArray(suppData?.suppliers)
            ? suppData.suppliers
            : [];
        setSuppliers(suppList);
      } catch (err) {
        if (!isCancelled) {
          setError(err instanceof Error ? err.message : 'تعذر تحميل بيانات الذمم والمديونيات');
        }
      } finally {
        if (!isCancelled) {
          setLoading(false);
        }
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [refreshToken]);

  const stats = useMemo(() => {
    let totalRecCents = 0;
    let debtors = 0;

    for (const c of customers) {
      const custRec = c as unknown as { currentDebt?: number; debt?: number };
      const debtCents =
        c.currentDebtCents != null
          ? Number(c.currentDebtCents)
          : toCents(Number(custRec.currentDebt ?? custRec.debt ?? 0));
      if (debtCents > 0) {
        totalRecCents += debtCents;
        debtors += 1;
      }
    }

    let totalPayCents = 0;
    let creditors = 0;

    for (const s of suppliers) {
      const rec = s as unknown as Record<string, unknown>;
      const payCents =
        typeof rec.balanceCents === 'number' && Number.isFinite(rec.balanceCents)
          ? rec.balanceCents
          : toCents(Number(s.outstandingBalance ?? s.debt ?? rec.balance ?? 0));
      if (payCents > 0) {
        totalPayCents += payCents;
        creditors += 1;
      }
    }

    const totalRec = fromCents(totalRecCents);
    const totalPay = fromCents(totalPayCents);
    const net = fromCents(totalRecCents - totalPayCents);

    return {
      receivables: totalRec,
      debtorsCount: debtors,
      payables: totalPay,
      creditorsCount: creditors,
      netPosition: net,
    };
  }, [customers, suppliers]);

  return (
    <Card className="p-6 !rounded-3xl flex flex-col min-h-[350px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 shadow-sm">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
            <ArrowLeftRight className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-black text-slate-800 dark:text-white text-lg">
              المركز المالي للذمم والمديونيات
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              مقارنة مستحقات المحل لدى الزبائن بالالتزامات المستحقة للموردين
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchData}
          title="تحديث البيانات"
          className="p-1.5 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl text-slate-400 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {error ? (
        <div className="flex-1 flex items-center justify-center p-4 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-xs rounded-2xl">
          {error}
        </div>
      ) : loading ? (
        <div className="flex-1 flex items-center justify-center text-slate-400 dark:text-slate-500 text-xs font-bold">
          جاري موازنة أرصدة الذمم والمديونيات...
        </div>
      ) : (
        <div className="flex-1 flex flex-col space-y-4">
          {/* Net Position Highlight Banner */}
          <div
            className={`p-4 rounded-2xl border flex items-center justify-between ${
              stats.netPosition >= 0
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200/80 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                : 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200/80 dark:border-amber-800 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div>
              <span className="text-[11px] font-bold block mb-0.5">صافي المركز المالي للذمم:</span>
              <span className="text-xl font-black font-mono">
                {formatDZD(Math.abs(stats.netPosition))}
              </span>
              <span className="text-[11px] font-medium block mt-0.5 opacity-90">
                {stats.netPosition >= 0
                  ? 'فائض مستحقات لصالح المتجر (ديون العملاء تفوق التزامات الموردين)'
                  : 'عجز ائتماني (مستحقات الموردين تفوق ديون العملاء لدى المتجر)'}
              </span>
            </div>
            <div className="p-3 bg-white/70 dark:bg-slate-800/80 rounded-2xl shadow-2xs shrink-0">
              {stats.netPosition >= 0 ? (
                <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <AlertTriangle className="w-8 h-8 text-amber-600 dark:text-amber-400" />
              )}
            </div>
          </div>

          {/* Dual Balance Breakdown */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
            {/* Receivables (Customers) */}
            <div className="p-4 rounded-2xl bg-indigo-50/40 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <UsersRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                    ديون الزبائن المستحقة (AR)
                  </span>
                  <span className="px-2 py-0.5 bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 text-[10px] font-bold rounded-lg font-mono">
                    {stats.debtorsCount} زبون مدين
                  </span>
                </div>
                <h4 className="text-2xl font-black text-indigo-900 dark:text-indigo-200 font-mono">
                  {formatDZD(stats.receivables)}
                </h4>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-3">
                أموال مستحقة في ذمة الزبائن جراء المبيعات الآجلة
              </p>
            </div>

            {/* Payables (Suppliers) */}
            <div className="p-4 rounded-2xl bg-rose-50/40 dark:bg-rose-950/30 border border-rose-100 dark:border-rose-900 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Truck className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                    مستحقات الموردين (AP)
                  </span>
                  <span className="px-2 py-0.5 bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 text-[10px] font-bold rounded-lg font-mono">
                    {stats.creditorsCount} مورد مستحق
                  </span>
                </div>
                <h4 className="text-2xl font-black text-rose-900 dark:text-rose-200 font-mono">
                  {formatDZD(stats.payables)}
                </h4>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium mt-3">
                فواتير مشتريات آجلة مستحقة السداد للموردين
              </p>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
