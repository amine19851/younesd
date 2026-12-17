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
  AlertTriangle,
  Edit3,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  MobileAPI,
  getApiBase,
  apiFetch,
  type MobileAuditSession,
  type MobileDevice,
  type MobileFailedSyncEvent,
  type MobileGhostItem,
  type PendingMobileCount,
  type PendingMobileTransfer,
  type PendingMobileProductEdit,
} from '../../../api/client';
import { notify, notifyError } from '../../../shared/notify';
import { useStore } from '../../../store/useStore';
import { db } from '../../../db/database';
import type { Product } from '../../../shared/types';
import { openPurchaseInvoiceForNegativeStock } from '../utils/negativeStockPurchaseDraft';

function isStaleMobileCountError(err: unknown): err is { message?: string } {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: unknown; payload?: { code?: unknown } | null };
  return e.status === 409 && e.payload?.code === 'STALE_MOBILE_COUNT';
}

function computeProductStatus(totalStock: number, minStock?: number): string {
  const threshold = minStock != null && minStock > 0 ? minStock : 10;
  return totalStock <= 0 ? 'out' : totalStock <= threshold ? 'low' : 'good';
}

function formatDzdFromCents(cents: number): string {
  const dinars = cents / 100;
  return `${dinars.toLocaleString('en-US', { maximumFractionDigits: 2 })} دج`;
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
  const [failedEvents, setFailedEvents] = useState<MobileFailedSyncEvent[]>([]);
  const [sessions, setSessions] = useState<MobileAuditSession[]>([]);
  const [ghostItems, setGhostItems] = useState<MobileGhostItem[]>([]);
  const [pendingTransfers, setPendingTransfers] = useState<PendingMobileTransfer[]>([]);
  const [pendingProductEdits, setPendingProductEdits] = useState<PendingMobileProductEdit[]>([]);
  const [transferQtyInputs, setTransferQtyInputs] = useState<Record<number, string>>({});
  const [transferBatchInputs, setTransferBatchInputs] = useState<Record<number, string>>({});
  const [editSellInputs, setEditSellInputs] = useState<Record<number, string>>({});
  const [editWholesaleInputs, setEditWholesaleInputs] = useState<Record<number, string>>({});
  const [editBarcodeInputs, setEditBarcodeInputs] = useState<Record<number, string>>({});
  const [activeTab, setActiveTab] = useState<
    'counts' | 'transfers' | 'product_edits' | 'ghosts' | 'failed'
  >('counts');
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<number | string | null>(null);
  const [search, setSearch] = useState('');
  const [locationFilter, setLocationFilter] = useState<'all' | 'shop' | 'warehouse'>('all');
  const [sessionFilter, setSessionFilter] = useState<string>('all');
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [editingCountId, setEditingCountId] = useState<number | null>(null);
  const [editingQtyInput, setEditingQtyInput] = useState('');

  const [ghostLinkTargetMap, setGhostLinkTargetMap] = useState<Record<number, string>>({});
  const [ghostCreateNameMap, setGhostCreateNameMap] = useState<Record<number, string>>({});
  const [ghostCreatePriceMap, setGhostCreatePriceMap] = useState<Record<number, string>>({});

  const [allowExpectedStock, setAllowExpectedStock] = useState(false);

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

  const fetchGhostItems = useCallback(async () => {
    if (typeof MobileAPI.getGhostItems !== 'function') return;
    try {
      const rows = await MobileAPI.getGhostItems('pending');
      if (Array.isArray(rows)) {
        setGhostItems(rows);
      }
    } catch {
      // ignore if endpoint mocked out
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
        setFailedEvents(Array.isArray(res.failedEvents) ? res.failedEvents : []);
        setSessions(Array.isArray(res.sessions) ? res.sessions : []);
        setSelectedIds(prev => prev.filter(id => (res.counts || []).some(c => c.id === id)));
      }
    } catch (err) {
      notifyError(err, 'تعذر جلب قراءات جرد الهاتف المحمول');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchPendingTransfers = useCallback(async () => {
    if (typeof MobileAPI.getPendingTransfers !== 'function') return;
    try {
      const res = await MobileAPI.getPendingTransfers();
      if (res?.success && Array.isArray(res.transfers)) {
        setPendingTransfers(res.transfers);
      }
    } catch {
      // non-fatal when mocked or restricted
    }
  }, []);

  const fetchPendingProductEdits = useCallback(async () => {
    if (typeof MobileAPI.getPendingProductEdits !== 'function') return;
    try {
      const res = await MobileAPI.getPendingProductEdits();
      if (res?.success && Array.isArray(res.edits)) {
        setPendingProductEdits(res.edits);
      }
    } catch {
      // non-fatal when manager or mocked
    }
  }, []);

  const handleRefresh = async () => {
    setLoading(true);
    await Promise.all([
      fetchPendingCounts(),
      fetchGhostItems(),
      fetchPendingTransfers(),
      fetchPendingProductEdits(),
    ]);
  };

  useEffect(() => {
    let active = true;
    void MobileAPI.getPendingCounts()
      .then(res => {
        if (active && res && res.success) {
          setCounts(res.counts || []);
          setFailedEvents(Array.isArray(res.failedEvents) ? res.failedEvents : []);
          setSessions(Array.isArray(res.sessions) ? res.sessions : []);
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

    if (typeof MobileAPI.getGhostItems === 'function') {
      void MobileAPI.getGhostItems('pending')
        .then(rows => {
          if (active && Array.isArray(rows)) setGhostItems(rows);
        })
        .catch(() => {});
    }

    if (typeof MobileAPI.getPendingTransfers === 'function') {
      void MobileAPI.getPendingTransfers()
        .then(res => {
          if (active && res?.success && Array.isArray(res.transfers)) {
            setPendingTransfers(res.transfers);
          }
        })
        .catch(() => {});
    }

    if (typeof MobileAPI.getPendingProductEdits === 'function') {
      void MobileAPI.getPendingProductEdits()
        .then(res => {
          if (active && res?.success && Array.isArray(res.edits)) {
            setPendingProductEdits(res.edits);
          }
        })
        .catch(() => {});
    }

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
      void apiFetch<{ success?: boolean; settings?: Record<string, unknown> }>('/api/settings')
        .then(sRes => {
          if (!active) return;
          const val = sRes?.settings?.mobileAllowExpectedStock;
          setAllowExpectedStock(val === true || val === 'true' || val === '1');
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
      void fetchGhostItems();
    };
    const handleTransfersUpdated = () => {
      void fetchPendingTransfers();
    };
    const handleEditsUpdated = () => {
      void fetchPendingProductEdits();
    };
    window.addEventListener('mobile-counts-updated', handleCountsUpdated);
    window.addEventListener('mobile-transfers-updated', handleTransfersUpdated);
    window.addEventListener('mobile-product-edits-updated', handleEditsUpdated);
    return () => {
      window.removeEventListener('mobile-counts-updated', handleCountsUpdated);
      window.removeEventListener('mobile-transfers-updated', handleTransfersUpdated);
      window.removeEventListener('mobile-product-edits-updated', handleEditsUpdated);
    };
  }, [fetchPendingCounts, fetchGhostItems, fetchPendingTransfers, fetchPendingProductEdits]);

  const applyApprovedProduct = async (
    count: PendingMobileCount,
    res: { product?: Product },
    effectiveQty?: number
  ) => {
    const finalQty = effectiveQty ?? count.counted_quantity;
    setCounts(prev => prev.filter(c => c.id !== count.id));
    setSelectedIds(prev => prev.filter(id => id !== count.id));
    if (res.product) {
      await db.products.put(res.product);
      await useStore.getState().upsertProduct(res.product);
    } else if (count.product_id) {
      const numId = Number(count.product_id);
      const existing = await db.products.get(numId);
      if (existing) {
        const isWh = count.location === 'warehouse';
        const nextShop = isWh ? existing.shopStock || 0 : finalQty;
        const nextWarehouse = isWh ? finalQty : existing.warehouseStock || 0;
        const nextTotal = nextShop + nextWarehouse;
        const nextStatus = computeProductStatus(nextTotal, existing.minStock);
        const updated: Product = {
          ...existing,
          shopStock: nextShop,
          warehouseStock: nextWarehouse,
          status: nextStatus,
        };
        await db.products.update(numId, {
          shopStock: nextShop,
          warehouseStock: nextWarehouse,
          status: nextStatus,
        });
        await useStore.getState().upsertProduct(updated);
      }
    }
  };

  const handleApprove = async (count: PendingMobileCount, overrideQty?: number) => {
    if ((count.current_stock ?? 0) < 0) {
      const confirmedNegative = await notify.confirm(
        `تنبيه: الصنف "${count.product_name || count.barcode}" رصيده الدفتري سالب (${count.current_stock}). اعتماد الجرد سيسجّل الفارق كربح مخزون (Inventory Gain) بدلاً من تغطيته بفاتورة شراء. هل تريد المتابعة؟`
      );
      if (!confirmedNegative) return;
    }
    const effectiveQty = overrideQty !== undefined ? overrideQty : count.counted_quantity;
    const approveOpts = overrideQty !== undefined ? { countedQuantity: overrideQty } : undefined;
    setProcessingId(count.id);
    try {
      const res = approveOpts
        ? await MobileAPI.approveCount(count.id, approveOpts)
        : await MobileAPI.approveCount(count.id);
      if (res && res.success) {
        notify.success(`تم اعتماد جرد المنتج (${count.product_name || count.barcode}) بنجاح`);
        setEditingCountId(null);
        await applyApprovedProduct(count, res, effectiveQty);
      }
    } catch (err) {
      if (isStaleMobileCountError(err)) {
        const forceApply = await notify.confirm(
          `${err.message || 'تعارض جرد الهاتف'}\n\nالرصيد الحالي (${count.current_stock ?? 0}) قد يشمل عمليات بعد وقت الجرد. هل تريد تجاوز التحذير وفرض الرصيد (${effectiveQty})؟`
        );
        if (forceApply) {
          try {
            const forcedRes = await MobileAPI.approveCount(count.id, {
              force: true,
              ...(overrideQty !== undefined ? { countedQuantity: overrideQty } : {}),
            });
            if (forcedRes && forcedRes.success) {
              notify.success(
                `تم اعتماد جرد المنتج (${count.product_name || count.barcode}) بالتجاوز`
              );
              setEditingCountId(null);
              await applyApprovedProduct(count, forcedRes, effectiveQty);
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
        setSelectedIds(prev => prev.filter(id => id !== count.id));
      }
    } catch (err) {
      notifyError(err, 'فشل رفض قراءة الجرد');
    } finally {
      setProcessingId(null);
    }
  };

  const handleBulkRejectSelected = async () => {
    if (selectedIds.length === 0) return;
    const confirmed = await notify.confirm(
      `هل أنت متأكد من رفض ${selectedIds.length} قراءة جرد محددة دفعة واحدة؟`
    );
    if (!confirmed) return;

    setLoading(true);
    try {
      if (typeof MobileAPI.bulkRejectCounts === 'function') {
        const res = await MobileAPI.bulkRejectCounts(selectedIds);
        if (res?.success) {
          notify.info(`تم رفض ${res.rejectedCount} قراءة جرد محددة`);
          setSelectedIds([]);
          await fetchPendingCounts();
          return;
        }
      }
      for (const id of selectedIds) {
        await MobileAPI.rejectCount(id);
      }
      notify.info(`تم رفض ${selectedIds.length} قراءة جرد`);
      setSelectedIds([]);
      await fetchPendingCounts();
    } catch (err) {
      notifyError(err, 'فشل الرفض الجماعي لقراءات الجرد');
    } finally {
      setLoading(false);
    }
  };

  const handleApproveAll = async () => {
    const pool =
      selectedIds.length > 0
        ? counts.filter(c => c.product_id != null && selectedIds.includes(c.id))
        : counts.filter(c => c.product_id != null);
    if (pool.length === 0) {
      if (counts.length > 0) {
        notify.info('لا توجد قراءات مرتبطة بمنتجات مسجلة للاعتماد التلقائي');
      }
      return;
    }
    const confirmAll = await notify.confirm(
      `هل أنت متأكد من رغبتك في اعتماد جميع قراءات الجرد المعلقة (${pool.length} صنف) وتحديث المخزون؟`
    );
    if (!confirmAll) return;

    setLoading(true);

    if (typeof MobileAPI.bulkApproveCounts === 'function') {
      try {
        const bulkRes = await MobileAPI.bulkApproveCounts({ ids: pool.map(c => c.id) });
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
              `تم اعتماد ${bulkRes.approvedCount} من أصل ${pool.length} قراءة؛ تعذّر اعتماد (${reasons.join('، ')})`
            );
          } else {
            notify.success(`تم اعتماد ${bulkRes.approvedCount} من أصل ${pool.length} قراءة بنجاح`);
          }
          setSelectedIds([]);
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
    for (const c of pool) {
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
              const isWh = c.location === 'warehouse';
              const nextShop = isWh ? existing.shopStock || 0 : c.counted_quantity;
              const nextWarehouse = isWh ? c.counted_quantity : existing.warehouseStock || 0;
              const nextTotal = nextShop + nextWarehouse;
              const nextStatus = computeProductStatus(nextTotal, existing.minStock);
              const updated: Product = {
                ...existing,
                shopStock: nextShop,
                warehouseStock: nextWarehouse,
                status: nextStatus,
              };
              await db.products.update(numId, {
                shopStock: nextShop,
                warehouseStock: nextWarehouse,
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
        `تم اعتماد ${successCount} من أصل ${pool.length} قراءة؛ تعذّر اعتماد ${staleCount} قراءة لوجود حركات مخزون بعد وقت الجرد`
      );
    } else {
      notify.success(`تم اعتماد ${successCount} من أصل ${pool.length} قراءة بنجاح`);
    }
    setSelectedIds([]);
    await fetchPendingCounts();
  };

  const handleToggleExpectedStockSetting = async () => {
    const nextVal = !allowExpectedStock;
    try {
      let saved = false;
      const storeSave = useStore.getState?.().saveSettings;
      if (typeof storeSave === 'function') {
        const res = await storeSave({ mobileAllowExpectedStock: nextVal });
        if (res?.success) {
          saved = true;
        }
      }
      if (!saved && typeof apiFetch === 'function') {
        await apiFetch('/api/settings', {
          method: 'POST',
          body: JSON.stringify({ mobileAllowExpectedStock: nextVal }),
        });
        useStore.getState?.().updateSettings?.({ mobileAllowExpectedStock: nextVal });
        saved = true;
      }
      if (saved) {
        setAllowExpectedStock(nextVal);
        notify.success(
          nextVal
            ? 'تم تفعيل وضع الجرد المساعد (إظهار الرصيد المتوقع بالهاتف عند الطلب)'
            : 'تم قفل الهاتف على وضع الجرد الأعمى الصارم'
        );
      }
    } catch (err) {
      notifyError(err, 'تعذر تحديث إعداد الجرد المتوقع');
    }
  };

  const handleApproveTransfer = async (tr: PendingMobileTransfer) => {
    if (typeof MobileAPI.approveTransfer !== 'function') return;
    setProcessingId(`trf-${tr.id}`);
    const qtyRaw = transferQtyInputs[tr.id];
    const parsedQty =
      qtyRaw !== undefined && qtyRaw.trim() !== '' ? Number(qtyRaw) : tr.requested_quantity;
    const batchNumber = (transferBatchInputs[tr.id] ?? tr.batch_number ?? '').trim() || undefined;
    try {
      const res = await MobileAPI.approveTransfer(tr.id, {
        quantity: parsedQty,
        ...(batchNumber ? { batchNumber } : {}),
      });
      if (res?.success) {
        setPendingTransfers(prev => prev.filter(x => x.id !== tr.id));
        if (res.product) {
          await useStore.getState?.().upsertProduct?.(res.product);
        }
        notify.success(`تم اعتماد التحويل #${tr.id} بنجاح`);
      }
    } catch (err) {
      const apiErr = err as { status?: unknown; payload?: { code?: unknown } | null };
      if (apiErr?.status === 409 && apiErr?.payload?.code === 'STALE_TRANSFER_STOCK') {
        const confirmed = await notify.confirm(
          'تغير رصيد المصدر منذ إرسال طلب التحويل من الهاتف. هل تريد فرض الاعتماد بالقيمة الحالية؟'
        );
        if (confirmed) {
          try {
            const forced = await MobileAPI.approveTransfer(tr.id, {
              quantity: parsedQty,
              ...(batchNumber ? { batchNumber } : {}),
              force: true,
            });
            if (forced?.success) {
              setPendingTransfers(prev => prev.filter(x => x.id !== tr.id));
              if (forced.product) {
                await useStore.getState?.().upsertProduct?.(forced.product);
              }
              notify.success(`تم فرض اعتماد التحويل #${tr.id} بنجاح`);
            }
          } catch (forceErr) {
            notifyError(forceErr, 'تعذر اعتماد طلب التحويل');
          }
        }
      } else {
        notifyError(err, 'تعذر اعتماد طلب التحويل');
      }
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectTransfer = async (transferId: number) => {
    if (typeof MobileAPI.rejectTransfer !== 'function') return;
    setProcessingId(`trf-${transferId}`);
    try {
      const res = await MobileAPI.rejectTransfer(transferId, 'تم الرفض من المراجعة المكتبية');
      if (res?.success) {
        setPendingTransfers(prev => prev.filter(x => x.id !== transferId));
        notify.info(`تم رفض طلب التحويل #${transferId}`);
      }
    } catch (err) {
      notifyError(err, 'تعذر رفض طلب التحويل');
    } finally {
      setProcessingId(null);
    }
  };

  const handleApproveProductEdit = async (ed: PendingMobileProductEdit) => {
    if (typeof MobileAPI.approveProductEdit !== 'function') return;
    setProcessingId(`edit-${ed.id}`);
    const sellStr = editSellInputs[ed.id];
    const wholesaleStr = editWholesaleInputs[ed.id];
    const barcodeStr = editBarcodeInputs[ed.id];

    const sellPrice =
      sellStr !== undefined && sellStr.trim() !== ''
        ? Number(sellStr)
        : ed.proposed_sell_price_cents != null
          ? ed.proposed_sell_price_cents / 100
          : undefined;
    const wholesalePrice =
      wholesaleStr !== undefined && wholesaleStr.trim() !== ''
        ? Number(wholesaleStr)
        : ed.proposed_wholesale_price_cents != null
          ? ed.proposed_wholesale_price_cents / 100
          : undefined;
    const additionalBarcode =
      barcodeStr !== undefined ? barcodeStr.trim() || null : ed.proposed_additional_barcode;

    const payload = {
      ...(sellPrice !== undefined && Number.isFinite(sellPrice) ? { sellPrice } : {}),
      ...(wholesalePrice !== undefined && Number.isFinite(wholesalePrice)
        ? { wholesalePrice }
        : {}),
      ...(additionalBarcode ? { additionalBarcode } : {}),
    };

    try {
      const res = await MobileAPI.approveProductEdit(ed.id, payload);
      if (res?.success) {
        setPendingProductEdits(prev => prev.filter(x => x.id !== ed.id));
        if (res.product) {
          await useStore.getState?.().upsertProduct?.(res.product);
        }
        notify.success(`تم اعتماد تعديل الصنف #${ed.id} بنجاح`);
      }
    } catch (err) {
      const apiErr = err as { status?: unknown; payload?: { code?: unknown } | null };
      if (apiErr?.payload?.code === 'PRICE_BELOW_COST') {
        const confirmed = await notify.confirm(
          'سعر البيع المقترح أقل من أو يساوي سعر الشراء. هل تريد اعتماده قسرياً؟'
        );
        if (confirmed) {
          try {
            const forced = await MobileAPI.approveProductEdit(ed.id, {
              ...payload,
              forcePrice: true,
            });
            if (forced?.success) {
              setPendingProductEdits(prev => prev.filter(x => x.id !== ed.id));
              if (forced.product) {
                await useStore.getState?.().upsertProduct?.(forced.product);
              }
              notify.success(`تم اعتماد تعديل الصنف #${ed.id}`);
            }
          } catch (forceErr) {
            notifyError(forceErr, 'تعذر اعتماد تعديل الصنف');
          }
        }
      } else {
        notifyError(err, 'تعذر اعتماد تعديل الصنف');
      }
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectProductEdit = async (editId: number) => {
    if (typeof MobileAPI.rejectProductEdit !== 'function') return;
    setProcessingId(`edit-${editId}`);
    try {
      const res = await MobileAPI.rejectProductEdit(editId, 'تم الرفض من المدير');
      if (res?.success) {
        setPendingProductEdits(prev => prev.filter(x => x.id !== editId));
        notify.info(`تم رفض طلب التعديل #${editId}`);
      }
    } catch (err) {
      notifyError(err, 'تعذر رفض طلب التعديل');
    } finally {
      setProcessingId(null);
    }
  };

  const handleResolveGhost = async (
    ghost: MobileGhostItem,
    action: 'link' | 'create' | 'dismiss'
  ) => {
    if (typeof MobileAPI.resolveGhostItem !== 'function') return;
    setProcessingId(`ghost-${ghost.id}`);
    try {
      if (action === 'dismiss') {
        const res = await MobileAPI.resolveGhostItem(ghost.id, { action: 'dismiss' });
        if (res?.success) {
          notify.info('تم تجاهل الصنف المجهول');
          setGhostItems(prev => prev.filter(g => g.id !== ghost.id));
        }
        return;
      }
      if (action === 'link') {
        const targetId = Number(ghostLinkTargetMap[ghost.id] || '');
        if (!Number.isInteger(targetId) || targetId <= 0) {
          notify.info('أدخل رقم معرف المنتج الصحيح للربط');
          return;
        }
        const res = await MobileAPI.resolveGhostItem(ghost.id, {
          action: 'link',
          targetProductId: targetId,
        });
        if (res?.success) {
          notify.success('تم ربط الباركود بالصنف كباركود إضافي بنجاح');
          setGhostItems(prev => prev.filter(g => g.id !== ghost.id));
        }
        return;
      }
      const cleanName = (ghostCreateNameMap[ghost.id] ?? ghost.suggested_name ?? '').trim();
      if (!cleanName) {
        notify.info('أدخل اسم المنتج الجديد أولاً');
        return;
      }
      const priceStr = ghostCreatePriceMap[ghost.id];
      const sellPriceCents =
        priceStr && Number.isFinite(Number(priceStr))
          ? Math.round(Number(priceStr) * 100)
          : (ghost.suggested_price_cents ?? 0);
      const res = await MobileAPI.resolveGhostItem(ghost.id, {
        action: 'create',
        name: cleanName,
        sellPriceCents,
      });
      if (res?.success) {
        notify.success(`تم إنشاء المنتج "${cleanName}" من قراءة الهاتف`);
        setGhostItems(prev => prev.filter(g => g.id !== ghost.id));
      }
    } catch (err) {
      notifyError(err, 'تعذر معالجة الصنف المجهول');
    } finally {
      setProcessingId(null);
    }
  };

  const handleFailedEventAction = async (eventId: string, action: 'retry' | 'dismiss') => {
    setProcessingId(eventId);
    try {
      if (action === 'retry' && typeof MobileAPI.retrySyncEvent === 'function') {
        await MobileAPI.retrySyncEvent(eventId);
        notify.info('تمت إعادة جدولة الحدث للمزامنة');
        await fetchPendingCounts();
      } else if (action === 'dismiss' && typeof MobileAPI.dismissSyncEvent === 'function') {
        await MobileAPI.dismissSyncEvent(eventId);
        notify.info('تم إغلاق الحدث الفاشل');
        setFailedEvents(prev => prev.filter(ev => ev.event_id !== eventId));
      }
    } catch (err) {
      notifyError(err, 'تعذر تنفيذ الإجراء على الحدث الفاشل');
    } finally {
      setProcessingId(null);
    }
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
        if (
          netRes?.ip &&
          (!resolvedUrl || resolvedUrl.includes('localhost') || resolvedUrl.includes('127.0.0.1'))
        ) {
          const port =
            window.location.port && window.location.port !== '5173' ? window.location.port : '3000';
          resolvedUrl = `http://${netRes.ip}:${port}`;
        }
      } catch {
        // Fallback to getApiBase / window origin
      }
      if (!resolvedUrl && typeof window !== 'undefined') {
        resolvedUrl = window.location.origin;
      }

      if (typeof MobileAPI.createPairingCode === 'function') {
        const pairRes = await MobileAPI.createPairingCode(id, name);
        if (pairRes?.success && pairRes.pairingCode) {
          setNowEpochSec(Math.floor(Date.now() / 1000));
          setPairedCredentials({
            device_id: pairRes.device_id,
            device_name: pairRes.device_name,
            pairingCode: pairRes.pairingCode,
            expiresAt: pairRes.expiresAt,
            serverUrl: resolvedUrl,
          });
          notify.success(`تم توليد رمز اقتران مؤقت صالح 5 دقائق للجهاز "${name}"`);
          setPairingDeviceId(generateDefaultDeviceId());
          void fetchDevices();
          return;
        }
      }

      const res = await MobileAPI.registerDevice(id, name);
      if (res && res.success) {
        setPairedCredentials({
          device_id: res.device_id,
          device_name: name,
          token: res.token,
          serverUrl: resolvedUrl,
        });
        notify.success(`تم تسجيل الجهاز "${name}" وتوليد رمز الربط`);
        setPairingDeviceId(generateDefaultDeviceId());
        void fetchDevices();
      }
    } catch (err) {
      notifyError(err, 'فشل تسجيل جهاز الجرد المحمول');
    } finally {
      setIsRegisteringDevice(false);
    }
  };

  const handleToggleDevice = async (device: MobileDevice) => {
    if (typeof MobileAPI.updateDevice !== 'function') return;
    try {
      const nextActive = !device.is_active;
      const res = await MobileAPI.updateDevice(device.device_id, { is_active: nextActive });
      if (res?.success) {
        setDevices(prev =>
          prev.map(d => (d.device_id === device.device_id ? { ...d, is_active: nextActive } : d))
        );
        notify.success(
          nextActive
            ? `تم إعادة تفعيل الجهاز "${device.device_name}"`
            : `تم حظر الجهاز "${device.device_name}" عن المزامنة`
        );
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

  // Metrics calculation: unknown barcodes are tracked separately and MUST NOT inflate surplus!
  const metrics = useMemo(() => {
    let shortage = 0;
    let surplus = 0;
    let matching = 0;
    let unmatched = 0;
    let shortageValueCents = 0;
    let surplusValueCents = 0;
    let conflicts = 0;

    counts.forEach(c => {
      const hasConflict = Boolean(
        c.is_stale_hint ||
        (c.baseline_stock !== null &&
          c.baseline_stock !== undefined &&
          c.current_stock !== null &&
          c.current_stock !== undefined &&
          Math.abs(Number(c.baseline_stock) - Number(c.current_stock)) > 1e-6)
      );
      if (hasConflict) conflicts++;

      if (c.product_id == null) {
        unmatched++;
        return;
      }

      const current = c.current_stock ?? 0;
      const diff = c.counted_quantity - current;
      const unitBuyCents = c.buyPriceCents ?? 0;
      if (diff < 0) {
        shortage++;
        shortageValueCents += Math.round(Math.abs(diff) * unitBuyCents);
      } else if (diff > 0) {
        surplus++;
        surplusValueCents += Math.round(diff * unitBuyCents);
      } else {
        matching++;
      }
    });

    return {
      total: counts.length,
      shortage,
      surplus,
      matching,
      unmatched,
      shortageValueCents,
      surplusValueCents,
      conflicts,
    };
  }, [counts]);

  const negativeBookCounts = useMemo(
    () => counts.filter(c => (c.current_stock ?? 0) < 0),
    [counts]
  );

  const sessionOptions = useMemo(() => {
    const map = new Map<string, string>();
    sessions.forEach(s => map.set(s.id, s.name));
    counts.forEach(c => {
      if (c.session_id && !map.has(c.session_id)) {
        map.set(c.session_id, c.session_name || c.session_id);
      }
    });
    return Array.from(map.entries());
  }, [sessions, counts]);

  // Filtering
  const filteredCounts = useMemo(() => {
    return counts.filter(c => {
      if (locationFilter !== 'all' && (c.location || 'shop') !== locationFilter) {
        return false;
      }
      if (sessionFilter !== 'all' && c.session_id !== sessionFilter) {
        return false;
      }
      if (conflictsOnly) {
        const isConflict = Boolean(
          c.is_stale_hint ||
          (c.baseline_stock != null &&
            c.current_stock != null &&
            Math.abs(Number(c.baseline_stock) - Number(c.current_stock)) > 1e-6)
        );
        if (!isConflict) return false;
      }
      if (!search.trim()) return true;
      const q = search.trim().toLowerCase();
      return (
        c.barcode.toLowerCase().includes(q) ||
        (c.product_name && c.product_name.toLowerCase().includes(q)) ||
        (c.device_name && c.device_name.toLowerCase().includes(q)) ||
        (c.session_name && c.session_name.toLowerCase().includes(q)) ||
        c.device_id.toLowerCase().includes(q)
      );
    });
  }, [counts, search, locationFilter, sessionFilter, conflictsOnly]);

  const allFilteredSelected =
    filteredCounts.length > 0 && filteredCounts.every(c => selectedIds.includes(c.id));

  const toggleSelectRow = (id: number) => {
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const fSet = new Set(filteredCounts.map(c => c.id));
      setSelectedIds(prev => prev.filter(id => !fSet.has(id)));
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...filteredCounts.map(c => c.id)])));
    }
  };

  return (
    <div className="space-y-6" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      {/* Top Banner & Actions */}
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
              مراجعة واعتماد قراءات الجرد الواردة من تطبيق الموبايل للمحل والمستودع والأصناف
              المجهولة
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <button
            type="button"
            onClick={() => void handleToggleExpectedStockSetting()}
            className={`px-3 py-2 rounded-xl border text-xs font-bold transition-colors ${
              allowExpectedStock
                ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-300'
                : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
            }`}
            title="التحكم في إمكانية إظهار الرصيد المتوقع في وضع الجرد المساعد بالهاتف"
          >
            {allowExpectedStock ? 'وضع الجرد بالهاتف: مساعد مسموح' : 'وضع الجرد بالهاتف: أعمى فقط'}
          </button>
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
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => void handleBulkRejectSelected()}
              disabled={loading}
              className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 disabled:opacity-50 text-sm shadow-sm"
            >
              <Trash2 className="w-4 h-4" />
              رفض المحدد ({selectedIds.length})
            </button>
          )}
          {counts.length > 0 && (
            <button
              onClick={handleApproveAll}
              disabled={loading}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition-colors active:scale-95 disabled:opacity-50 shadow-sm text-sm"
            >
              <CheckCheck className="w-4 h-4" />
              {selectedIds.length > 0 ? `اعتماد المحدد (${selectedIds.length})` : 'اعتماد الكل'}
            </button>
          )}
        </div>
      </div>

      {/* Pairing Panel */}
      {showPairingPanel && (
        <div className="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-indigo-200 dark:border-indigo-900/60 shadow-sm space-y-5">
          {lanWarning && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{lanWarning}</span>
              </div>
              <button
                type="button"
                onClick={() => void checkNetworkStatus()}
                className="px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-900/60 dark:text-amber-100 transition-colors"
              >
                فحص الشبكة مجدداً
              </button>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-black text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <QrCode className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                إضافة وربط جهاز جوال جديد (QR Pairing)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                أدخل اسماً للجهاز ثم امسح رمز QR من داخل تطبيق الهاتف في شاشة «الإعدادات ← مسح رمز
                QR».
              </p>
            </div>
          </div>

          <form
            onSubmit={handleRegisterDevice}
            className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                اسم الجهاز
              </label>
              <input
                type="text"
                value={pairingDeviceName}
                onChange={e => setPairingDeviceName(e.target.value)}
                placeholder="جهاز الجرد المحمول"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400 mb-1">
                معرّف الجهاز (Device ID)
              </label>
              <input
                type="text"
                value={pairingDeviceId}
                onChange={e => setPairingDeviceId(e.target.value)}
                placeholder="device-expo-1"
                dir="ltr"
                className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm font-mono text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={isRegisteringDevice}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-sm transition-colors disabled:opacity-50"
            >
              {isRegisteringDevice ? 'جاري التوليد...' : 'توليد رمز الربط'}
            </button>
          </form>

          {pairedCredentials && (
            <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 flex flex-col md:flex-row items-center gap-6">
              <div className="bg-white p-3 rounded-xl border border-slate-200 shrink-0">
                <QRCodeSVG
                  value={JSON.stringify(
                    pairedCredentials.pairingCode
                      ? {
                          type: 'younespos-mobile-pairing-v2',
                          serverUrl: pairedCredentials.serverUrl,
                          deviceId: pairedCredentials.device_id,
                          deviceName: pairedCredentials.device_name,
                          pairingCode: pairedCredentials.pairingCode,
                          expiresAt: pairedCredentials.expiresAt,
                        }
                      : {
                          type: 'younespos-mobile-pairing',
                          serverUrl: pairedCredentials.serverUrl,
                          deviceId: pairedCredentials.device_id,
                          token: pairedCredentials.token,
                        }
                  )}
                  size={140}
                />
              </div>
              <div className="flex-1 space-y-2 text-sm w-full">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-black text-emerald-800 dark:text-emerald-300">
                    {pairedCredentials.pairingCode
                      ? 'رمز اقتران مؤقت (صالح لمدة 5 دقائق — لمرة واحدة)'
                      : 'الجهاز جاهز للربط! امسح رمز QR أعلاه من تطبيق الهاتف.'}
                  </div>
                  {pairingRemainingSec !== null && (
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-mono font-black ${
                        pairingRemainingSec > 0
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
                          : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200'
                      }`}
                      dir="ltr"
                    >
                      {pairingRemainingSec > 0
                        ? `ينتهي خلال ${formatCountdown(pairingRemainingSec)}`
                        : 'منتهي الصلاحية'}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-bold">الرابط: </span>
                  <span className="font-mono" dir="ltr">
                    {pairedCredentials.serverUrl}
                  </span>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="font-bold">المعرّف: </span>
                  <span className="font-mono" dir="ltr">
                    {pairedCredentials.device_id}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <div className="truncate">
                    <span className="font-bold">
                      {pairedCredentials.pairingCode ? 'رمز الاقتران: ' : 'الرمز السري: '}
                    </span>
                    <span className="font-mono" dir="ltr">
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
            {metrics.unmatched > 0 && (
              <p className="text-[11px] text-amber-600 font-bold">غير مسجل: {metrics.unmatched}</p>
            )}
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
            {metrics.shortageValueCents > 0 && (
              <p className="text-[11px] text-rose-600 font-bold" dir="ltr">
                -{formatDzdFromCents(metrics.shortageValueCents)}
              </p>
            )}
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
            {metrics.surplusValueCents > 0 && (
              <p className="text-[11px] text-emerald-600 font-bold" dir="ltr">
                +{formatDzdFromCents(metrics.surplusValueCents)}
              </p>
            )}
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
            {metrics.conflicts > 0 && (
              <p className="text-[11px] text-amber-600 font-bold">
                تباين مخزون: {metrics.conflicts}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Tabs: Pending Counts vs Ghost Items vs Failed Events */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('counts')}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-colors ${
            activeTab === 'counts'
              ? 'bg-indigo-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          القراءات المعلقة ({counts.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('transfers')}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-colors ${
            activeTab === 'transfers'
              ? 'bg-sky-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          التحويلات المعلقة ({pendingTransfers.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('product_edits')}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-colors ${
            activeTab === 'product_edits'
              ? 'bg-emerald-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          تعديلات السعر/الباركود ({pendingProductEdits.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('ghosts')}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-colors ${
            activeTab === 'ghosts'
              ? 'bg-amber-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          أصناف مجهولة ({ghostItems.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('failed')}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-colors ${
            activeTab === 'failed'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          أحداث فاشلة ({failedEvents.length})
        </button>
      </div>

      {activeTab === 'counts' && (
        <>
          {/* Search & Multi-Faceted Filters */}
          {counts.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-5 h-5 absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="البحث باسم المنتج، الباركود، الجلسة، أو اسم الجهاز..."
                  className="w-full pl-4 pr-12 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none shadow-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>

              <select
                value={locationFilter}
                onChange={e => setLocationFilter(e.target.value as 'all' | 'shop' | 'warehouse')}
                className="px-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200"
              >
                <option value="all">كل المواقع (المحل + المستودع)</option>
                <option value="shop">المحل فقط</option>
                <option value="warehouse">المستودع فقط</option>
              </select>

              {sessionOptions.length > 0 && (
                <select
                  value={sessionFilter}
                  onChange={e => setSessionFilter(e.target.value)}
                  className="px-3 py-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  <option value="all">كل جلسات الجرد</option>
                  {sessionOptions.map(([sId, sName]) => (
                    <option key={sId} value={sId}>
                      {sName}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => setConflictsOnly(prev => !prev)}
                className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-colors ${
                  conflictsOnly
                    ? 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-950/60 dark:border-amber-700 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                حالات التضارب فقط ({metrics.conflicts})
              </button>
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
                  جميع عمليات الجرد الممسوحة عبر تطبيق الهاتف الكفي تم اعتمادها بنجاح أو لم يتم
                  إرسال أي مسح جديد بعد.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                {negativeBookCounts.length > 0 && (
                  <div className="m-4 mb-2 p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
                    <span className="font-bold">
                      تنبيه: توجد {negativeBookCounts.length} قراءات لأصناف رصيدها الدفتري سالب —
                      اعتماد الجرد قبل تسجيل فاتورة الشراء يسجل الفارق كربح مخزون (Inventory Gain).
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
                      <th className="p-3 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                          aria-label="تحديد جميع القراءات"
                        />
                      </th>
                      <th className="p-4">الجهاز / الجلسة</th>
                      <th className="p-4">الباركود</th>
                      <th className="p-4">اسم المنتج / الموقع</th>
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
                      const isWarehouse = count.location === 'warehouse';
                      const isConflict = Boolean(
                        count.is_stale_hint ||
                        (count.baseline_stock != null &&
                          count.current_stock != null &&
                          Math.abs(Number(count.baseline_stock) - Number(count.current_stock)) >
                            1e-6)
                      );
                      const isEditingQty = editingCountId === count.id;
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
                          <td className="p-3 text-center">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(count.id)}
                              onChange={() => toggleSelectRow(count.id)}
                              aria-label={`تحديد القراءة ${count.id}`}
                            />
                          </td>
                          <td className="p-4">
                            <div className="font-bold text-slate-800 dark:text-slate-100">
                              {count.device_name || count.device_id}
                            </div>
                            {count.session_name && (
                              <div className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                                {count.session_name}
                              </div>
                            )}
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
                            <div className="flex flex-wrap items-center gap-1.5">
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
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                                  isWarehouse
                                    ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300'
                                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {isWarehouse ? 'المستودع' : 'المحل'}
                              </span>
                              {isConflict && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                  <AlertTriangle className="w-3 h-3" />
                                  تعارض رصيد ({count.baseline_stock} ← {count.current_stock})
                                </span>
                              )}
                            </div>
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
                            {isEditingQty ? (
                              <div className="flex items-center justify-center gap-1">
                                <input
                                  type="number"
                                  step="0.001"
                                  value={editingQtyInput}
                                  onChange={e => setEditingQtyInput(e.target.value)}
                                  className="w-20 px-2 py-1 border rounded text-center text-xs bg-white dark:bg-slate-800"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const parsed = Number(editingQtyInput);
                                    if (!Number.isFinite(parsed) || parsed < 0) {
                                      notify.info('أدخل كمية صحيحة');
                                      return;
                                    }
                                    void handleApprove(count, parsed);
                                  }}
                                  className="px-2 py-1 bg-emerald-600 text-white rounded text-[11px] font-bold"
                                >
                                  اعتماد
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <span>{count.counted_quantity}</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingCountId(count.id);
                                    setEditingQtyInput(String(count.counted_quantity));
                                  }}
                                  className="p-1 text-slate-400 hover:text-indigo-600"
                                  title="تعديل الكمية قبل الاعتماد"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                          <td className="p-4 text-center">
                            {count.product_id == null ? (
                              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                غير مسجل
                              </span>
                            ) : diff < 0 ? (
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
                                title={
                                  current < 0 ? 'اعتماد الزيادة يسجّل Inventory Gain' : undefined
                                }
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
        </>
      )}

      {activeTab === 'ghosts' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
          {ghostItems.length === 0 ? (
            <p className="text-center text-slate-500 text-sm py-8">
              لا توجد أصناف مجهولة معلقة من الهاتف حالياً
            </p>
          ) : (
            ghostItems.map(ghost => (
              <div
                key={ghost.id}
                className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3">
                  {ghost.imageBase64 && (
                    <img
                      src={ghost.imageBase64}
                      alt={ghost.suggested_name || ghost.barcode}
                      className="w-14 h-14 object-cover rounded-lg border"
                    />
                  )}
                  <div>
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      {ghost.suggested_name || 'صنف غير معروف'}
                    </div>
                    <div className="text-xs font-mono text-slate-500" dir="ltr">
                      {ghost.barcode}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {ghost.device_name || ghost.device_id || 'جهاز جوال'}
                      {ghost.counted_quantity != null ? ` • الكمية: ${ghost.counted_quantity}` : ''}
                      {ghost.suggested_price_cents != null
                        ? ` • السعر المقترح: ${formatDzdFromCents(ghost.suggested_price_cents)}`
                        : ''}
                      {ghost.notes ? ` • ملاحظة: ${ghost.notes}` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    placeholder="معرف منتج للربط (ID)"
                    value={ghostLinkTargetMap[ghost.id] || ''}
                    onChange={e =>
                      setGhostLinkTargetMap(prev => ({ ...prev, [ghost.id]: e.target.value }))
                    }
                    className="w-36 px-2.5 py-1.5 border rounded-lg text-xs dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => void handleResolveGhost(ghost, 'link')}
                    disabled={processingId === `ghost-${ghost.id}`}
                    className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold"
                  >
                    ربط بصنف
                  </button>
                  <input
                    type="text"
                    placeholder={ghost.suggested_name || 'اسم المنتج الجديد'}
                    value={ghostCreateNameMap[ghost.id] ?? ghost.suggested_name ?? ''}
                    onChange={e =>
                      setGhostCreateNameMap(prev => ({ ...prev, [ghost.id]: e.target.value }))
                    }
                    className="w-40 px-2.5 py-1.5 border rounded-lg text-xs dark:bg-slate-800"
                  />
                  <input
                    type="number"
                    placeholder="السعر (دج)"
                    value={ghostCreatePriceMap[ghost.id] || ''}
                    onChange={e =>
                      setGhostCreatePriceMap(prev => ({ ...prev, [ghost.id]: e.target.value }))
                    }
                    className="w-24 px-2.5 py-1.5 border rounded-lg text-xs dark:bg-slate-800"
                  />
                  <button
                    type="button"
                    onClick={() => void handleResolveGhost(ghost, 'create')}
                    disabled={processingId === `ghost-${ghost.id}`}
                    className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold"
                  >
                    إنشاء منتج
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResolveGhost(ghost, 'dismiss')}
                    disabled={processingId === `ghost-${ghost.id}`}
                    className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold"
                  >
                    تجاهل
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'failed' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
          {failedEvents.length === 0 ? (
            <p className="text-center text-slate-500 text-sm py-8">
              لا توجد أحداث مزامنة فاشلة حالياً
            </p>
          ) : (
            failedEvents.map(ev => (
              <div
                key={ev.event_id}
                className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-950/20 flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="text-xs font-mono text-slate-500" dir="ltr">
                    {ev.event_id} • {ev.entity_id || '-'}
                  </div>
                  <div className="text-sm font-bold text-rose-700 dark:text-rose-400">
                    {ev.error_message || 'SYNC_EVENT_FAILED'}
                  </div>
                  <div className="text-xs text-slate-500">{ev.device_name || ev.device_id}</div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleFailedEventAction(ev.event_id, 'retry')}
                    disabled={processingId === ev.event_id}
                    className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    إعادة المحاولة
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleFailedEventAction(ev.event_id, 'dismiss')}
                    disabled={processingId === ev.event_id}
                    className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold"
                  >
                    إغلاق الحدث
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === 'transfers' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
          {pendingTransfers.length === 0 ? (
            <p className="text-center text-slate-500 text-sm py-8">
              لا توجد طلبات تحويل معلقة من الهاتف حالياً
            </p>
          ) : (
            pendingTransfers.map(tr => {
              const busy = processingId === `trf-${tr.id}`;
              const fromLabel = tr.from_location === 'warehouse' ? 'المستودع' : 'المحل';
              const toLabel = tr.to_location === 'warehouse' ? 'المستودع' : 'المحل';
              return (
                <div
                  key={tr.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        {tr.product_name || tr.barcode || `#${tr.product_id ?? tr.id}`}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-xs font-bold">
                        {fromLabel} ← {toLabel}
                      </span>
                      {tr.is_stale_hint && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-xs font-bold">
                          تغير رصيد المصدر (عند المسح: {tr.baseline_source_stock ?? '-'} • الآن:{' '}
                          {tr.current_source_stock ?? '-'})
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {tr.device_name || tr.device_id}
                      {tr.barcode ? ` • [${tr.barcode}]` : ''}
                      {tr.notes ? ` • ${tr.notes}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      min="0.01"
                      step="any"
                      value={transferQtyInputs[tr.id] ?? String(tr.requested_quantity)}
                      onChange={e =>
                        setTransferQtyInputs(prev => ({ ...prev, [tr.id]: e.target.value }))
                      }
                      className="w-24 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-bold bg-white dark:bg-slate-800"
                    />
                    {Array.isArray(tr.available_batches) && tr.available_batches.length > 0 && (
                      <select
                        value={transferBatchInputs[tr.id] ?? tr.batch_number ?? ''}
                        onChange={e =>
                          setTransferBatchInputs(prev => ({ ...prev, [tr.id]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs bg-white dark:bg-slate-800"
                      >
                        <option value="">FEFO تلقائي (الساري أولاً)</option>
                        {tr.available_batches.map(b => (
                          <option key={b.batchNumber} value={b.batchNumber}>
                            {b.batchNumber} ({b.expiryDate})
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApproveTransfer(tr)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
                    >
                      اعتماد التحويل
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRejectTransfer(tr.id)}
                      className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold disabled:opacity-50"
                    >
                      رفض
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {activeTab === 'product_edits' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
          {pendingProductEdits.length === 0 ? (
            <p className="text-center text-slate-500 text-sm py-8">
              لا توجد طلبات تعديل سعر أو باركود معلقة حالياً
            </p>
          ) : (
            pendingProductEdits.map(ed => {
              const busy = processingId === `edit-${ed.id}`;
              const currentSell =
                ed.current_sell_price_cents != null
                  ? formatDzdFromCents(ed.current_sell_price_cents)
                  : '-';
              const proposedSellDefault =
                ed.proposed_sell_price_cents != null
                  ? String(ed.proposed_sell_price_cents / 100)
                  : '';
              const proposedWholesaleDefault =
                ed.proposed_wholesale_price_cents != null
                  ? String(ed.proposed_wholesale_price_cents / 100)
                  : '';
              return (
                <div
                  key={ed.id}
                  className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="font-bold text-slate-800 dark:text-slate-100">
                      {ed.product_name || ed.barcode || `#${ed.product_id ?? ed.id}`}
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap gap-2">
                      <span>البيع الحالي: {currentSell}</span>
                      {ed.current_buy_price_cents != null && (
                        <span>• الشراء: {formatDzdFromCents(ed.current_buy_price_cents)}</span>
                      )}
                      {ed.proposed_additional_barcode && (
                        <span className="font-mono text-indigo-600 dark:text-indigo-400">
                          • باركود إضافي: {ed.proposed_additional_barcode}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      step="any"
                      placeholder="سعر البيع (دج)"
                      value={editSellInputs[ed.id] ?? proposedSellDefault}
                      onChange={e =>
                        setEditSellInputs(prev => ({ ...prev, [ed.id]: e.target.value }))
                      }
                      className="w-28 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-mono bg-white dark:bg-slate-800"
                    />
                    <input
                      type="number"
                      step="any"
                      placeholder="سعر الجملة (دج)"
                      value={editWholesaleInputs[ed.id] ?? proposedWholesaleDefault}
                      onChange={e =>
                        setEditWholesaleInputs(prev => ({ ...prev, [ed.id]: e.target.value }))
                      }
                      className="w-28 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-mono bg-white dark:bg-slate-800"
                    />
                    <input
                      type="text"
                      placeholder="باركود بديل"
                      value={editBarcodeInputs[ed.id] ?? (ed.proposed_additional_barcode || '')}
                      onChange={e =>
                        setEditBarcodeInputs(prev => ({ ...prev, [ed.id]: e.target.value }))
                      }
                      className="w-36 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-mono bg-white dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleApproveProductEdit(ed)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
                    >
                      اعتماد التعديل
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleRejectProductEdit(ed.id)}
                      className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold disabled:opacity-50"
                    >
                      رفض
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
