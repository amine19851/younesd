import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Smartphone,
  RefreshCcw,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  CheckCheck,
  KeyRound,
  Copy,
  QrCode,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  MobileAPI,
  getApiBase,
  apiFetch,
  type MobileDevice,
  type PendingMobileCount,
} from '../../../api/client';

function isStaleMobileCountError(err: unknown): err is { message?: string } {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; payload?: { code?: unknown } | null };
  return e.status === 409 && e.payload?.code === 'STALE_MOBILE_COUNT';
}
import { notify, notifyError } from '../../../shared/notify';
import { useStore } from '../../../store/useStore';
import { db } from '../../../db/database';
import type { Product } from '../../../shared/types';
import { openPurchaseInvoiceForNegativeStock } from '../utils/negativeStockPurchaseDraft';

function computeProductStatus(totalStock: number, minStock?: number): string {
  const threshold = minStock != null && minStock > 0 ? minStock : 10;
  return totalStock <= 0 ? 'out' : totalStock <= threshold ? 'low' : 'good';
}

function generateDefaultDeviceId(): string {
  const bytes = new Uint8Array(3);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `device-expo-${hex}`;
  }
  return `device-expo-${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`;
}

function formatCountdown(secondsRemaining: number): string {
  const clamped = Math.max(0, Math.floor(secondsRemaining));
  const mins = String(Math.floor(clamped / 60)).padStart(2, '0');
  const secs = String(clamped % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function MobileAuditReview({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const [counts, setCounts] = useState<PendingMobileCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [showPairingPanel, setShowPairingPanel] = useState(false);
  const [pairingDeviceId, setPairingDeviceId] = useState(() => generateDefaultDeviceId());
  const [pairingDeviceName, setPairingDeviceName] = useState('جهاز الجرد المحمول');
  const [isRegisteringDevice, setIsRegisteringDevice] = useState(false);
  const [pairedCredentials, setPairedCredentials] = useState<{
    device_id: string;
    device_name?: string;
    token?: string;
    pairingCode?: string;
    expiresAt?: number;
    serverUrl: string;
  } | null>(null);
  const [nowEpochSec, setNowEpochSec] = useState(() => Math.floor(Date.now() / 1000));
  const pairingRemainingSec = pairedCredentials?.expiresAt
    ? Math.max(0, pairedCredentials.expiresAt - nowEpochSec)
    : null;
  const [devices, setDevices] = useState<MobileDevice[]>([]);
  const [lanWarning, setLanWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!pairedCredentials?.expiresAt) return;
    const timer = window.setInterval(() => {
      setNowEpochSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pairedCredentials?.expiresAt]);

  const fetchDevices = useCallback(async () => {
    if (typeof MobileAPI.getDevices !== 'function') return;
    try {
      const res = await MobileAPI.getDevices();
      if (res?.success && Array.isArray(res.devices)) {
        setDevices(res.devices);
      }
    } catch {
      // non-fatal if role or mock omits devices list
    }
  }, []);

  const checkNetworkStatus = useCallback(async () => {
    if (typeof apiFetch !== 'function') return;
    try {
      const netRes = await apiFetch<{ ip?: string; boundHost?: string; allowLan?: boolean }>(
        '/api/system/network'
      );
      if (netRes?.boundHost === '127.0.0.1') {
        setLanWarning(
          'تنبيه: الخادم مقيد حالياً على هذا الحاسوب فقط (127.0.0.1). لتوصيل الهواتف عبر Wi-Fi، فعّل خيار الشبكة المحلية (LAN) من الإعدادات ← الأجهزة.'
        );
      } else {
        setLanWarning(null);
      }
    } catch {
      // ignore if network check unavailable in test
    }
  }, []);

  const fetchPendingCounts = useCallback(async () => {
    try {
      const res = await MobileAPI.getPendingCounts();
      if (res && res.success) {
        setCounts(res.counts || []);
      }
    } catch (err) {
      notifyError(err, 'تعذر جلب قراءات جرد الهاتف المحمول');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleRefresh = async () => {
    setLoading(true);
    await fetchPendingCounts();
  };

  useEffect(() => {
    let active = true;
    void MobileAPI.getPendingCounts()
      .then(res => {
        if (active && res && res.success) {
          setCounts(res.counts || []);
        }
      })
      .catch(err => {
        if (active) {
          notifyError(err, 'تعذر جلب قراءات جرد الهاتف المحمول');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (typeof MobileAPI.getDevices === 'function') {
      void MobileAPI.getDevices()
        .then(res => {
          if (active && res?.success && Array.isArray(res.devices)) {
            setDevices(res.devices);
          }
        })
        .catch(() => {});
    }
    if (typeof apiFetch === 'function') {
      void apiFetch<{ ip?: string; boundHost?: string; allowLan?: boolean }>('/api/system/network')
        .then(netRes => {
          if (!active) return;
          if (netRes?.boundHost === '127.0.0.1') {
            setLanWarning(
              'تنبيه: الخادم مقيد حالياً على هذا الحاسوب فقط (127.0.0.1). لتوصيل الهواتف عبر Wi-Fi، فعّل خيار الشبكة المحلية (LAN) من الإعدادات ← الأجهزة.'
            );
          } else {
            setLanWarning(null);
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const handleCountsUpdated = () => {
      void fetchPendingCounts();
    };
    window.addEventListener('mobile-counts-updated', handleCountsUpdated);
    return () => window.removeEventListener('mobile-counts-updated', handleCountsUpdated);
  }, [fetchPendingCounts]);

  const applyApprovedProduct = async (count: PendingMobileCount, res: { product?: Product }) => {
    setCounts(prev => prev.filter(c => c.id !== count.id));
    if (res.product) {
      await db.products.put(res.product);
      await useStore.getState().upsertProduct(res.product);
    } else if (count.product_id) {
      const numId = Number(count.product_id);
      const existing = await db.products.get(numId);
      if (existing) {
        const nextTotal = (count.counted_quantity || 0) + (existing.warehouseStock || 0);
        const nextStatus = computeProductStatus(nextTotal, existing.minStock);
        const updated: Product = {
          ...existing,
          shopStock: count.counted_quantity,
          status: nextStatus,
        };
        await db.products.update(numId, { shopStock: count.counted_quantity, status: nextStatus });
        await useStore.getState().upsertProduct(updated);
      }
    }
  };

  const handleApprove = async (count: PendingMobileCount) => {
    if ((count.current_stock ?? 0) < 0) {
      const confirmedNegative = await notify.confirm(
        `تنبيه: الصنف "${count.product_name || count.barcode}" رصيده الدفتري سالب (${count.current_stock}). اعتماد الجرد سيسجّل الفارق كربح مخزون (Inventory Gain) بدلاً من تغطيته بفاتورة شراء. هل تريد المتابعة؟`
      );
      if (!confirmedNegative) return;
    }
    setProcessingId(count.id);
    try {
      const res = await MobileAPI.approveCount(count.id);
      if (res && res.success) {
        notify.success(`تم اعتماد جرد المنتج (${count.product_name || count.barcode}) بنجاح`);
        await applyApprovedProduct(count, res);
      }
    } catch (err) {
      if (isStaleMobileCountError(err)) {
        const forceApply = await notify.confirm(
          `${err.message || 'تعارض جرد الهاتف'}\n\nالرصيد الحالي (${count.current_stock ?? 0}) قد يشمل عمليات بعد وقت الجرد. هل تريد تجاوز التحذير وفرض الرصيد (${count.counted_quantity})؟`
        );
        if (forceApply) {
          try {
            const forcedRes = await MobileAPI.approveCount(count.id, { force: true });
            if (forcedRes && forcedRes.success) {
              notify.success(
                `تم اعتماد جرد المنتج (${count.product_name || count.barcode}) بالتجاوز`
              );
              await applyApprovedProduct(count, forcedRes);
            }
          } catch (forceErr) {
            notifyError(forceErr, 'فشل اعتماد قراءة الجرد');
          }
          return;
        }
        await fetchPendingCounts();
        return;
      }
      notifyError(err, 'فشل اعتماد قراءة الجرد');
    } finally {
      setProcessingId(null);
    }
  };

  const handleReject = async (count: PendingMobileCount) => {
    const confirmReject = await notify.confirm(
      `هل أنت متأكد من رفض قراءة الجرد للباركود (${count.barcode})؟`
    );
    if (!confirmReject) return;

    setProcessingId(count.id);
    try {
      const res = await MobileAPI.rejectCount(count.id);
      if (res && res.success) {
        notify.info('تم رفض قراءة الجرد');
        setCounts(prev => prev.filter(c => c.id !== count.id));
      }
    } catch (err) {
      notifyError(err, 'فشل رفض قراءة الجرد');
    } finally {
      setProcessingId(null);
    }
  };

  const handleApproveAll = async () => {
    const eligible = counts.filter(c => c.product_id != null);
    if (eligible.length === 0) {
      if (counts.length > 0) {
        notify.info('لا توجد قراءات مرتبطة بمنتجات مسجلة للاعتماد التلقائي');
      }
      return;
    }
    const confirmAll = await notify.confirm(
      `هل أنت متأكد من رغبتك في اعتماد جميع قراءات الجرد المعلقة (${eligible.length} صنف) وتحديث المخزون؟`
    );
    if (!confirmAll) return;

    setLoading(true);

    // Fast-path: atomic bulk approval via backend endpoint if available
    if (typeof MobileAPI.bulkApproveCounts === 'function') {
      try {
        const bulkRes = await MobileAPI.bulkApproveCounts({ ids: eligible.map(c => c.id) });
        if (bulkRes && bulkRes.success) {
          if (bulkRes.approvedProducts && bulkRes.approvedProducts.length > 0) {
            await db.products.bulkPut(bulkRes.approvedProducts);
            await useStore.getState().updateProductsDelta(bulkRes.approvedProducts);
          }
          const staleSkipped = bulkRes.staleCount ?? 0;
          const missingSkipped = bulkRes.missingCount ?? 0;
          if (staleSkipped > 0 || missingSkipped > 0) {
            const reasons: string[] = [];
            if (staleSkipped > 0) {
              reasons.push(`${staleSkipped} لوجود حركات مخزون بعد وقت الجرد`);
            }
            if (missingSkipped > 0) {
              reasons.push(`${missingSkipped} لعدم مطابقة الباركود لأي منتج`);
            }
            (notify.warning ?? notify.info)(
              `تم اعتماد ${bulkRes.approvedCount} من أصل ${eligible.length} قراءة؛ تعذّر اعتماد (${reasons.join('، ')})`
            );
          } else {
            notify.success(
              `تم اعتماد ${bulkRes.approvedCount} من أصل ${eligible.length} قراءة بنجاح`
            );
          }
          await fetchPendingCounts();
          return;
        }
      } catch {
        // Fallback to loop if bulk endpoint fails
      }
    }

    let successCount = 0;
    let staleCount = 0;
    const approvedProducts: Product[] = [];
    for (const c of eligible) {
      try {
        const res = await MobileAPI.approveCount(c.id);
        if (res && res.success) {
          successCount++;
          if (res.product) {
            approvedProducts.push(res.product);
          } else if (c.product_id) {
            const numId = Number(c.product_id);
            const existing = await db.products.get(numId);
            if (existing) {
              const nextTotal = (c.counted_quantity || 0) + (existing.warehouseStock || 0);
              const nextStatus = computeProductStatus(nextTotal, existing.minStock);
              const updated: Product = {
                ...existing,
                shopStock: c.counted_quantity,
                status: nextStatus,
              };
              await db.products.update(numId, {
                shopStock: c.counted_quantity,
                status: nextStatus,
              });
              approvedProducts.push(updated);
            }
          }
        }
      } catch (err) {
        if (isStaleMobileCountError(err)) {
          staleCount++;
        }
      }
    }
    if (approvedProducts.length > 0) {
      await db.products.bulkPut(approvedProducts);
      await useStore.getState().updateProductsDelta(approvedProducts);
    }
    if (staleCount > 0) {
      (notify.warning ?? notify.info)(
        `تم اعتماد ${successCount} من أصل ${eligible.length} قراءة؛ تعذّر اعتماد ${staleCount} قراءة لوجود حركات مخزون بعد وقت الجرد`
      );
    } else {
      notify.success(`تم اعتماد ${successCount} من أصل ${eligible.length} قراءة بنجاح`);
    }
    await fetchPendingCounts();
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = pairingDeviceId.trim();
    const name = pairingDeviceName.trim();
    if (!id || !name) {
      notify.info('يرجى إدخال معرف الجهاز واسمه أولاً');
      return;
    }
    setIsRegisteringDevice(true);
    try {
      let resolvedUrl = getApiBase();
      try {
        const netRes = await apiFetch<{ ip: string; port?: number }>('/api/system/network');
        const resolvedPort = netRes?.port || 3000;
        if (netRes?.ip && netRes.ip !== 'localhost' && netRes.ip !== '127.0.0.1') {
          resolvedUrl = `http://${netRes.ip}:${resolvedPort}`;
        } else if (window.location.hostname && window.location.hostname !== 'localhost') {
          resolvedUrl = `${window.location.protocol}//${window.location.hostname}:${window.location.port || resolvedPort}`;
        }
      } catch {
        // use fallback getApiBase()
      }

      if (typeof MobileAPI.createPairingCode === 'function') {
        const res = await MobileAPI.createPairingCode(id, name);
        if (res && res.success) {
          setNowEpochSec(Math.floor(Date.now() / 1000));
          setPairedCredentials({
            device_id: res.device_id,
            device_name: res.device_name,
            pairingCode: res.pairingCode,
            expiresAt: res.expiresAt,
            serverUrl: resolvedUrl,
          });
          setPairingDeviceId(generateDefaultDeviceId());
          notify.success(`تم توليد رمز اقتران مؤقت للجهاز "${name}" لمدة 5 دقائق`);
          void fetchDevices();
          void checkNetworkStatus();
        }
      } else {
        const res = await MobileAPI.registerDevice(id, name);
        if (res && res.success) {
          setPairedCredentials({
            device_id: res.device_id,
            token: res.token,
            serverUrl: resolvedUrl,
          });
          notify.success(`تم تسجيل الجهاز "${name}" وتوليد رمز المصادقة بنجاح`);
          void fetchDevices();
          void checkNetworkStatus();
        }
      }
    } catch (err) {
      notifyError(err, 'تعذر تسجيل الجهاز المحمول');
    } finally {
      setIsRegisteringDevice(false);
    }
  };

  const handleToggleDevice = async (device: MobileDevice) => {
    if (typeof MobileAPI.updateDevice !== 'function') return;
    try {
      const res = await MobileAPI.updateDevice(device.device_id, {
        is_active: !device.is_active,
      });
      if (res?.success) {
        notify.success(
          res.device.is_active
            ? `تم إعادة تفعيل الجهاز "${device.device_name}"`
            : `تم حظر الجهاز "${device.device_name}" مؤقتاً`
        );
        void fetchDevices();
      }
    } catch (err) {
      const apiErr = err as { status?: unknown; payload?: { code?: unknown } | null };
      if (apiErr?.status === 409 && apiErr?.payload?.code === 'DEVICE_REVOKED_REPAIR_REQUIRED') {
        notify.warning(
          `الجهاز "${device.device_name}" ملغى نهائياً — اضغط "إعادة ربط" لتوليد رمز اقتران جديد.`
        );
        void fetchDevices();
        return;
      }
      notifyError(err, 'تعذر تحديث حالة الجهاز');
    }
  };

  const handleRevokeDevice = async (device: MobileDevice) => {
    if (typeof MobileAPI.revokeDevice !== 'function') return;
    const confirmed = await notify.confirm(
      `هل أنت متأكد من إلغاء صلاحية الجهاز "${device.device_name}" (${device.device_id})؟ سيتوقف الهاتف فوراً عن المزامنة حتى إعادة ربطه.`
    );
    if (!confirmed) return;
    try {
      const res = await MobileAPI.revokeDevice(device.device_id);
      if (res?.success) {
        notify.success(`تم إلغاء صلاحية الجهاز "${device.device_name}"`);
        void fetchDevices();
      }
    } catch (err) {
      notifyError(err, 'تعذر إلغاء صلاحية الجهاز');
    }
  };

  // Metrics calculation
  const metrics = useMemo(() => {
    let shortage = 0;
    let surplus = 0;
    let matching = 0;

    counts.forEach(c => {
      const current = c.current_stock ?? 0;
      const diff = c.counted_quantity - current;
      if (diff < 0) shortage++;
      else if (diff > 0) surplus++;
      else matching++;
    });

    return { total: counts.length, shortage, surplus, matching };
  }, [counts]);

  const negativeBookCounts = useMemo(
    () => counts.filter(c => (c.current_stock ?? 0) < 0),
    [counts]
  );

  // Search filtering
  const filteredCounts = useMemo(() => {
    if (!search.trim()) return counts;
    const q = search.trim().toLowerCase();
    return counts.filter(
      c =>
        c.barcode.toLowerCase().includes(q) ||
        (c.product_name && c.product_name.toLowerCase().includes(q)) ||
        (c.device_name && c.device_name.toLowerCase().includes(q)) ||
        c.device_id.toLowerCase().includes(q)
    );
  }, [counts, search]);

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Top Banner & Refresh */}
      <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Smartphone className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-black text-slate-800 dark:text-slate-100">
              قراءات جرد الهاتف المعلقة (Mobile Blind Audit)
            </h2>
            <p className="text-slate-500 dark:text-slate-400 text-sm mt-0.5">
              مراجعة واعتماد قراءات الجرد الأعمى الواردة من تطبيق الموبايل الكفي وتحديث أرصدة المخزن
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <button
            type="button"
            onClick={() => setShowPairingPanel(prev => !prev)}
            className="px-4 py-2.5 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 text-sm"
          >
            <KeyRound className="w-4 h-4" />
            ربط جهاز جوال
          </button>
          <button
            onClick={handleRefresh}
            disabled={loading}
            className="px-4 py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 disabled:opacity-50 text-sm"
          >
            <RefreshCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            تحديث
          </button>
          {counts.length > 0 && (
            <button
              onClick={handleApproveAll}
              disabled={loading}
              className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 shadow-sm transition-colors active:scale-95 disabled:opacity-50 text-sm"
            >
              <CheckCheck className="w-4 h-4" />
              اعتماد الكل ({counts.length})
            </button>
          )}
        </div>
      </div>

      {showPairingPanel && (
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-indigo-200 dark:border-indigo-900/50 shadow-sm space-y-4">
          {lanWarning && (
            <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl text-xs font-bold text-amber-900 dark:text-amber-200">
              {lanWarning}
            </div>
          )}
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-black text-slate-800 dark:text-slate-100">
                توليد رمز ربط لتطبيق الهاتف (Live POS & الجرد الأعمى)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                أدخل معرف الجهاز واسمه ثم انسخ رابط الخادم ورمز المصادقة إلى شاشة الإعدادات في تطبيق
                الهاتف.
              </p>
            </div>
          </div>

          <form
            onSubmit={handleRegisterDevice}
            className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                معرف الجهاز (Device ID)
              </label>
              <input
                type="text"
                value={pairingDeviceId}
                onChange={e => setPairingDeviceId(e.target.value)}
                placeholder="device-expo-1"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                dir="ltr"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                اسم الجهاز (للعرض)
              </label>
              <input
                type="text"
                value={pairingDeviceName}
                onChange={e => setPairingDeviceName(e.target.value)}
                placeholder="جهاز الجرد المحمول"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
              />
            </div>
            <button
              type="submit"
              disabled={isRegisteringDevice}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm shadow-sm transition-colors disabled:opacity-50"
            >
              {isRegisteringDevice ? 'جاري التوليد...' : 'توليد رمز الربط'}
            </button>
          </form>

          {pairedCredentials && (
            <div className="bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-xl p-4 space-y-4 text-xs">
              <div className="flex flex-col md:flex-row items-center gap-4">
                <div className="bg-white p-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800 shadow-sm shrink-0">
                  <QRCodeSVG
                    value={JSON.stringify(
                      pairedCredentials.pairingCode
                        ? {
                            type: 'superpos_pair',
                            v: 2,
                            serverUrl: pairedCredentials.serverUrl,
                            pairingCode: pairedCredentials.pairingCode,
                            deviceId: pairedCredentials.device_id,
                            deviceName: pairedCredentials.device_name,
                            expiresAt: pairedCredentials.expiresAt,
                          }
                        : {
                            serverUrl: pairedCredentials.serverUrl,
                            deviceId: pairedCredentials.device_id,
                            token: pairedCredentials.token,
                          }
                    )}
                    size={110}
                    level="M"
                    includeMargin={false}
                  />
                </div>
                <div className="space-y-1 text-right">
                  <div className="font-bold text-emerald-800 dark:text-emerald-300 text-sm flex items-center gap-1.5">
                    <QrCode className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>
                      {pairedCredentials.pairingCode
                        ? 'رمز اقتران مؤقت لمرة واحدة (امسحه من شاشة إعدادات التطبيق):'
                        : 'رمز الاقتران السريع (امسحه من شاشة إعدادات التطبيق):'}
                    </span>
                  </div>
                  {pairedCredentials.pairingCode && pairingRemainingSec !== null && (
                    <div
                      className={`inline-flex items-center px-2 py-0.5 rounded-md font-bold text-[11px] ${
                        pairingRemainingSec > 0
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200'
                      }`}
                    >
                      {pairingRemainingSec > 0
                        ? `صالح لمدة ${formatCountdown(pairingRemainingSec)}`
                        : 'انتهت الصلاحية — أنشئ رمزاً جديداً'}
                    </div>
                  )}
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400 leading-relaxed">
                    افتح تطبيق الهاتف ← شاشة الإعدادات ← اضغط زر &quot;مسح رمز QR للربط
                    التلقائي&quot; لملء بيانات الخادم والمصادقة وفحص الاتصال آلياً في ثانية واحدة.
                  </p>
                </div>
              </div>

              <div className="font-bold text-slate-700 dark:text-slate-300 pt-2 border-t border-emerald-200/60 dark:border-emerald-800/40">
                أو يمكنك نسخ البيانات يدوياً:
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono" dir="ltr">
                <div className="bg-white dark:bg-slate-800 p-2 rounded-lg border border-emerald-100 dark:border-emerald-900/40">
                  <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                    Server URL
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 break-all">
                    {pairedCredentials.serverUrl}
                  </span>
                </div>
                <div className="bg-white dark:bg-slate-800 p-2 rounded-lg border border-emerald-100 dark:border-emerald-900/40">
                  <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                    Device ID
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 break-all">
                    {pairedCredentials.device_id}
                  </span>
                </div>
                <div className="bg-white dark:bg-slate-800 p-2 rounded-lg border border-emerald-100 dark:border-emerald-900/40 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                      {pairedCredentials.pairingCode ? 'Pairing Code (One-Time)' : 'API Token'}
                    </span>
                    <span className="text-slate-800 dark:text-slate-200 break-all">
                      {pairedCredentials.pairingCode || pairedCredentials.token}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const secretToCopy =
                        pairedCredentials.pairingCode || pairedCredentials.token || '';
                      void navigator.clipboard?.writeText(secretToCopy);
                      notify.success(
                        pairedCredentials.pairingCode
                          ? 'تم نسخ رمز الاقتران المؤقت'
                          : 'تم نسخ رمز المصادقة'
                      );
                    }}
                    className="p-1.5 bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 rounded-lg hover:bg-emerald-200 dark:hover:bg-emerald-800 shrink-0"
                    title="نسخ التوكن"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {devices.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <h4 className="text-xs font-black text-slate-700 dark:text-slate-300">
                الأجهزة المقترنة ({devices.length})
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {devices.map(dev => {
                  const isRevoked = Boolean(dev.is_revoked);
                  return (
                    <div
                      key={dev.device_id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 dark:text-slate-100 truncate">
                          {dev.device_name}
                        </div>
                        <div
                          className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate"
                          dir="ltr"
                        >
                          {dev.device_id}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {isRevoked
                            ? '🔴 ملغى — يتطلب إعادة ربط'
                            : dev.is_active
                              ? '🟢 نشط'
                              : '🟡 محظور'}
                          {dev.last_sync_at
                            ? ` • آخر مزامنة: ${new Date(dev.last_sync_at * 1000).toLocaleString('ar-DZ', { dateStyle: 'short', timeStyle: 'short' })}`
                            : ' • لم يزامن بعد'}
                          {dev.last_ip ? ` • IP: ${dev.last_ip}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isRevoked ? (
                          <button
                            type="button"
                            onClick={() => {
                              setPairingDeviceId(dev.device_id);
                              setPairingDeviceName(dev.device_name);
                              setShowPairingPanel(true);
                              notify.info(
                                'أعد الضغط على "توليد رمز الربط" لإنشاء QR إعادة الاقتران'
                              );
                            }}
                            className="px-2.5 py-1 rounded-lg font-bold bg-indigo-100 hover:bg-indigo-200 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300 transition-colors"
                          >
                            إعادة ربط
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleToggleDevice(dev)}
                              className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                                dev.is_active
                                  ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                              }`}
                            >
                              {dev.is_active ? 'حظر' : 'تفعيل'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRevokeDevice(dev)}
                              className="px-2.5 py-1 rounded-lg font-bold bg-rose-100 hover:bg-rose-200 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300 transition-colors"
                            >
                              إلغاء
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Metrics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center font-bold">
            {metrics.total}
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              إجمالي القراءات المعلقة
            </p>
            <p className="text-lg font-black text-slate-800 dark:text-slate-100">
              {metrics.total} صنف
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-rose-100 dark:border-rose-900/40 bg-rose-50/20 dark:bg-rose-950/20 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center font-bold">
            {metrics.shortage}
          </div>
          <div>
            <p className="text-xs text-rose-700 dark:text-rose-400 font-medium">
              أصناف بها عجز (نقص)
            </p>
            <p className="text-lg font-black text-rose-700 dark:text-rose-400">
              {metrics.shortage} صنف
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-emerald-100 dark:border-emerald-900/40 bg-emerald-50/20 dark:bg-emerald-950/20 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold">
            {metrics.surplus}
          </div>
          <div>
            <p className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
              أصناف بها زيادة
            </p>
            <p className="text-lg font-black text-emerald-700 dark:text-emerald-400">
              {metrics.surplus} صنف
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 flex items-center justify-center font-bold">
            {metrics.matching}
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              أصناف مطابقة تماماً
            </p>
            <p className="text-lg font-black text-slate-800 dark:text-slate-100">
              {metrics.matching} صنف
            </p>
          </div>
        </div>
      </div>

      {/* Search Input */}
      {counts.length > 0 && (
        <div className="relative">
          <Search className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="البحث باسم المنتج، الباركود، أو اسم الجهاز..."
            className="w-full pl-4 pr-12 py-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          />
        </div>
      )}

      {/* Main Table or Empty State */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
        {loading && counts.length === 0 ? (
          <div className="p-12 text-center text-slate-400 dark:text-slate-500">
            <RefreshCcw className="w-8 h-8 animate-spin mx-auto mb-3 text-indigo-500" />
            <p className="font-bold">جاري تحميل قراءات الجرد من الخادم...</p>
          </div>
        ) : filteredCounts.length === 0 ? (
          <div className="p-16 text-center">
            <div className="w-16 h-16 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-4">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-lg font-black text-slate-800 dark:text-slate-100 mb-1">
              لا توجد قراءات جرد معلقة بالانتظار
            </h3>
            <p className="text-slate-500 dark:text-slate-400 text-sm max-w-md mx-auto">
              جميع عمليات الجرد الممسوحة عبر تطبيق الهاتف الكفي تم اعتمادها بنجاح أو لم يتم إرسال أي
              مسح جديد بعد.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            {negativeBookCounts.length > 0 && (
              <div className="m-4 mb-2 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                <span className="font-bold">
                  تنبيه: توجد {negativeBookCounts.length} قراءات لأصناف رصيدها الدفتري سالب — اعتماد
                  الجرد قبل تسجيل فاتورة الشراء يسجل الفارق كربح مخزون (Inventory Gain).
                </span>
                <button
                  type="button"
                  onClick={() =>
                    openPurchaseInvoiceForNegativeStock(negativeBookCounts, 'mobile-audit')
                  }
                  className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-bold transition-colors whitespace-nowrap"
                >
                  تغطية الأصناف السالبة بفاتورة شراء
                </button>
              </div>
            )}
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700 text-xs font-black">
                  <th className="p-4">الجهاز / الوقت</th>
                  <th className="p-4">الباركود</th>
                  <th className="p-4">اسم المنتج</th>
                  <th className="p-4 text-center">الرصيد الدفتري</th>
                  <th className="p-4 text-center">جرد الهاتف</th>
                  <th className="p-4 text-center">الفارق</th>
                  <th className="p-4 text-center">الإجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-medium">
                {filteredCounts.map(count => {
                  const current = count.current_stock ?? 0;
                  const diff = count.counted_quantity - current;
                  const isProcessing = processingId === count.id;
                  const dateStr = count.created_at
                    ? new Date(count.created_at * 1000).toLocaleString('ar-DZ', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : '-';

                  return (
                    <tr
                      key={count.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="p-4">
                        <div className="font-bold text-slate-800 dark:text-slate-100">
                          {count.device_name || count.device_id}
                        </div>
                        <div
                          className="text-[11px] text-slate-400 dark:text-slate-500 font-mono mt-0.5"
                          dir="ltr"
                        >
                          {dateStr}
                        </div>
                      </td>
                      <td
                        className="p-4 font-mono font-bold text-slate-700 dark:text-slate-300 text-xs"
                        dir="ltr"
                      >
                        {count.barcode}
                      </td>
                      <td className="p-4">
                        {count.product_name ? (
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            {count.product_name}
                          </span>
                        ) : (
                          <span className="text-amber-600 dark:text-amber-400 font-bold flex items-center gap-1 text-xs">
                            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                            منتج غير مسجل بالنظام
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center font-bold text-slate-700 dark:text-slate-300">
                        {count.current_stock !== undefined ? (
                          <div className="inline-flex flex-col items-center gap-0.5">
                            <span
                              className={
                                count.current_stock < 0
                                  ? 'px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-black'
                                  : ''
                              }
                            >
                              {count.current_stock}
                            </span>
                            {count.current_stock < 0 && (
                              <span className="text-[10px] font-bold text-amber-700 dark:text-amber-400">
                                رصيد دفتري سالب
                              </span>
                            )}
                          </div>
                        ) : (
                          '-'
                        )}
                      </td>
                      <td className="p-4 text-center font-black text-indigo-700 dark:text-indigo-300 bg-indigo-50/40 dark:bg-indigo-950/40 rounded-lg">
                        {count.counted_quantity}
                      </td>
                      <td className="p-4 text-center">
                        {diff < 0 ? (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-400">
                            <ArrowDownRight className="w-3.5 h-3.5" />
                            {diff} (عجز)
                          </span>
                        ) : diff > 0 ? (
                          <span
                            className={`inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold ${
                              current < 0
                                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400'
                            }`}
                            title={current < 0 ? 'اعتماد الزيادة يسجّل Inventory Gain' : undefined}
                          >
                            <ArrowUpRight className="w-3.5 h-3.5" />+{diff} (
                            {current < 0 ? 'تغطية جردية' : 'زيادة'})
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            <Minus className="w-3.5 h-3.5" />
                            مطابق
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => handleApprove(count)}
                            disabled={isProcessing || loading || !count.product_id}
                            title={
                              !count.product_id
                                ? 'الباركود غير مرتبط بصنف في النظام'
                                : 'اعتماد القراءة وتحديث المخزون'
                            }
                            className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs flex items-center gap-1 transition-colors active:scale-95 disabled:opacity-50 shadow-sm"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            اعتماد
                          </button>
                          <button
                            onClick={() => handleReject(count)}
                            disabled={isProcessing || loading}
                            title="رفض القراءة"
                            className="px-2.5 py-1.5 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 rounded-lg font-bold text-xs flex items-center gap-1 transition-colors active:scale-95 disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            رفض
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
