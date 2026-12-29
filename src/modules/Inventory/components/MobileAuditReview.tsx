import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Smartphone, RefreshCcw, CheckCheck, KeyRound, Trash2 } from 'lucide-react';
import {
  MobileAPI,
  apiFetch,
  type MobileAuditSession,
  type MobileFailedSyncEvent,
  type MobileGhostItem,
  type PendingMobileCount,
  type PendingMobileTransfer,
  type PendingMobileProductEdit,
  type PendingMobileWriteoff,
} from '../../../api/client';
import { notify, notifyError } from '../../../shared/notify';
import { useStore } from '../../../store/useStore';
import { db } from '../../../db/database';
import type { Product } from '../../../shared/types';
import { isStaleMobileCountError, computeProductStatus } from './mobileAudit/mobileAuditUtils';
import { MobileFailedEventsTab, MobileGhostItemsTab } from './mobileAudit/MobileGhostAndFailedTabs';
import {
  MobileProductEditsTab,
  MobileTransfersTab,
  MobileWriteoffsTab,
} from './mobileAudit/MobileWarehouseApprovalTabs';
import { MobilePairingPanel } from './mobileAudit/MobilePairingPanel';
import {
  MobileAuditMetricsCards,
  MobilePendingCountsTab,
} from './mobileAudit/MobilePendingCountsTab';
import { useMobilePairingManager } from './mobileAudit/useMobilePairingManager';

export function MobileAuditReview({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const [counts, setCounts] = useState<PendingMobileCount[]>([]);
  const [failedEvents, setFailedEvents] = useState<MobileFailedSyncEvent[]>([]);
  const [sessions, setSessions] = useState<MobileAuditSession[]>([]);
  const [ghostItems, setGhostItems] = useState<MobileGhostItem[]>([]);
  const [pendingTransfers, setPendingTransfers] = useState<PendingMobileTransfer[]>([]);
  const [pendingProductEdits, setPendingProductEdits] = useState<PendingMobileProductEdit[]>([]);
  const [pendingWriteoffs, setPendingWriteoffs] = useState<PendingMobileWriteoff[]>([]);
  const [transferQtyInputs, setTransferQtyInputs] = useState<Record<number, string>>({});
  const [transferBatchInputs, setTransferBatchInputs] = useState<Record<number, string>>({});
  const [editSellInputs, setEditSellInputs] = useState<Record<number, string>>({});
  const [editWholesaleInputs, setEditWholesaleInputs] = useState<Record<number, string>>({});
  const [editBarcodeInputs, setEditBarcodeInputs] = useState<Record<number, string>>({});
  const [writeoffQtyInputs, setWriteoffQtyInputs] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<
    'counts' | 'transfers' | 'product_edits' | 'writeoffs' | 'ghosts' | 'failed'
  >(() => {
    try {
      const pendingSub = window.sessionStorage.getItem('superpos:pending-mobile-audit-subtab');
      if (
        pendingSub === 'counts' ||
        pendingSub === 'transfers' ||
        pendingSub === 'product_edits' ||
        pendingSub === 'writeoffs' ||
        pendingSub === 'ghosts' ||
        pendingSub === 'failed'
      ) {
        window.sessionStorage.removeItem('superpos:pending-mobile-audit-subtab');
        return pendingSub;
      }
    } catch {
      // ignore storage errors
    }
    return 'counts';
  });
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

  const {
    showPairingPanel,
    setShowPairingPanel,
    pairingDeviceId,
    setPairingDeviceId,
    pairingDeviceName,
    setPairingDeviceName,
    isRegisteringDevice,
    pairedCredentials,
    setPairedCredentials,
    pairingRemainingSec,
    devices,
    setDevices,
    lanWarning,
    networkCandidates,
    selectedNetworkIp,
    setSelectedNetworkIp,
    networkPort,
    isEnablingLan,
    fetchDevices,
    applyNetworkResponse,
    checkNetworkStatus,
    handleEnableLanNow,
    handleRegisterDevice,
    handleToggleDevice,
    handleRevokeDevice,
  } = useMobilePairingManager();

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

  const fetchPendingWriteoffs = useCallback(async () => {
    if (typeof MobileAPI.getPendingWriteoffs !== 'function') return;
    try {
      const res = await MobileAPI.getPendingWriteoffs();
      if (res?.success && Array.isArray(res.writeoffs)) {
        setPendingWriteoffs(res.writeoffs);
      }
    } catch {
      // non-fatal when mocked
    }
  }, []);

  const handleRefresh = async () => {
    setLoading(true);
    await Promise.all([
      fetchPendingCounts(),
      fetchGhostItems(),
      fetchPendingTransfers(),
      fetchPendingProductEdits(),
      fetchPendingWriteoffs(),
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

    if (typeof MobileAPI.getPendingWriteoffs === 'function') {
      void MobileAPI.getPendingWriteoffs()
        .then(res => {
          if (active && res?.success && Array.isArray(res.writeoffs)) {
            setPendingWriteoffs(res.writeoffs);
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
      void apiFetch<{
        ip?: string;
        candidates?: string[];
        port?: number;
        boundHost?: string;
        allowLan?: boolean;
      }>('/api/system/network')
        .then(netRes => {
          if (!active) return;
          applyNetworkResponse(netRes);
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
  }, [applyNetworkResponse, setDevices]);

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
    const handleWriteoffsUpdated = () => {
      void fetchPendingWriteoffs();
    };
    const handleDevicePaired = (event: Event) => {
      const detail = (
        event as CustomEvent<{ device_id?: string; device_name?: string } | undefined>
      ).detail;
      void fetchDevices();
      if (detail?.device_id) {
        setPairedCredentials(prev => (prev && prev.device_id === detail.device_id ? null : prev));
        notify.success(`تم ربط الهاتف "${detail.device_name || detail.device_id}" بنجاح!`);
      }
    };
    window.addEventListener('mobile-counts-updated', handleCountsUpdated);
    window.addEventListener('mobile-transfers-updated', handleTransfersUpdated);
    window.addEventListener('mobile-product-edits-updated', handleEditsUpdated);
    window.addEventListener('mobile-writeoffs-updated', handleWriteoffsUpdated);
    window.addEventListener('mobile-device-paired', handleDevicePaired);
    return () => {
      window.removeEventListener('mobile-counts-updated', handleCountsUpdated);
      window.removeEventListener('mobile-transfers-updated', handleTransfersUpdated);
      window.removeEventListener('mobile-product-edits-updated', handleEditsUpdated);
      window.removeEventListener('mobile-writeoffs-updated', handleWriteoffsUpdated);
      window.removeEventListener('mobile-device-paired', handleDevicePaired);
    };
  }, [
    fetchPendingCounts,
    fetchGhostItems,
    fetchPendingTransfers,
    fetchPendingProductEdits,
    fetchPendingWriteoffs,
    fetchDevices,
    setPairedCredentials,
  ]);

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
        const errDetails = (
          err as {
            payload?: {
              details?: {
                historicalBaseline?: number | null;
                baselineStock?: number | null;
                currentStock?: number;
                netAfterScan?: number;
              };
            };
          }
        )?.payload?.details;
        const currentStockVal = Number(errDetails?.currentStock ?? count.current_stock ?? 0);
        const histBaseline = Number(
          errDetails?.historicalBaseline ??
            count.historical_baseline ??
            errDetails?.baselineStock ??
            count.baseline_stock ??
            currentStockVal
        );
        const netVariance = Number((effectiveQty - histBaseline).toFixed(3));
        const varianceTargetQty = Math.max(0, Number((currentStockVal + netVariance).toFixed(3)));

        // Owner Decision 1: Default conflict resolution is `variance` (preserves concurrent POS sales)
        const applyVarianceMode = await notify.confirm(
          `${err.message || 'تعارض جرد الهاتف'}\n\n` +
            `• الرصيد وقت المسح: ${histBaseline} | العدّ الفعلي: ${effectiveQty} (صافي الفارق: ${netVariance >= 0 ? '+' : ''}${netVariance})\n` +
            `• الرصيد الحالي بعد مبيعات الكاشير: ${currentStockVal}\n\n` +
            `هل تريد تطبيق «صافي الفارق» على الرصيد الحالي ليصبح (${varianceTargetQty}) والحفاظ على مبيعات الكاشير (موصى به)؟\n` +
            `(اضغط إلغاء إذا أردت خيار فرض الكمية المعدودة حرفياً)`
        );
        if (applyVarianceMode) {
          try {
            const varianceRes = await MobileAPI.approveCount(count.id, {
              force: true,
              resolutionMode: 'variance',
              ...(overrideQty !== undefined ? { countedQuantity: overrideQty } : {}),
            });
            if (varianceRes && varianceRes.success) {
              notify.success(
                `تم اعتماد جرد (${count.product_name || count.barcode}) بصافي الفارق (${varianceRes.newStock}) مع حفظ مبيعات الكاشير`
              );
              setEditingCountId(null);
              await applyApprovedProduct(count, varianceRes, varianceRes.newStock);
            }
          } catch (varErr) {
            notifyError(varErr, 'فشل اعتماد قراءة الجرد بصافي الفارق');
          }
          return;
        }

        const forceOverwrite = await notify.confirm(
          `خيار ثانوي: هل تريد فرض الكمية المعدودة حرفياً (${effectiveQty}) وتجاهل الحركات التي تمت بعد وقت الجرد؟`
        );
        if (forceOverwrite) {
          try {
            const forcedRes = await MobileAPI.approveCount(count.id, {
              force: true,
              resolutionMode: 'overwrite',
              ...(overrideQty !== undefined ? { countedQuantity: overrideQty } : {}),
            });
            if (forcedRes && forcedRes.success) {
              notify.success(
                `تم اعتماد جرد المنتج (${count.product_name || count.barcode}) بالفرض الحرفي`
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

  const handleApproveWriteoff = async (wo: PendingMobileWriteoff) => {
    if (typeof MobileAPI.approveWriteoff !== 'function') return;
    const rawQty = writeoffQtyInputs[wo.event_id];
    const parsedQty =
      rawQty !== undefined && rawQty.trim() !== '' ? Number(rawQty) : wo.requested_quantity;
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      notify.info('أدخل كمية شطب موجبة صالحة');
      return;
    }
    const confirmed = await notify.confirm(
      `تأكيد شطب (${parsedQty}) وحدة من "${wo.product_name || wo.barcode}" (${wo.location === 'warehouse' ? 'المستودع' : 'المحل'}) كخسارة تالف/منتهي الصلاحية؟ سيتم قيد التكلفة تلقائياً في حساب Inventory Shrinkage.`
    );
    if (!confirmed) return;

    setProcessingId(`woff-${wo.event_id}`);
    try {
      const res = await MobileAPI.approveWriteoff(wo.event_id, {
        quantity: parsedQty,
        location: wo.location,
        ...(wo.batch_number ? { batchNumber: wo.batch_number } : {}),
        ...(wo.reason ? { reason: wo.reason } : {}),
      });
      if (res?.success) {
        setPendingWriteoffs(prev => prev.filter(x => x.event_id !== wo.event_id));
        if (res.product) {
          await db.products.put(res.product);
          await useStore.getState?.().upsertProduct?.(res.product);
        }
        notify.success(`تم اعتماد شطب التالف (${wo.product_name || wo.barcode}) وقيده محاسبياً`);
      }
    } catch (err) {
      notifyError(err, 'تعذر اعتماد طلب شطب التالف');
    } finally {
      setProcessingId(null);
    }
  };

  const handleRejectWriteoff = async (eventId: string) => {
    if (typeof MobileAPI.rejectWriteoff !== 'function') return;
    setProcessingId(`woff-${eventId}`);
    try {
      const res = await MobileAPI.rejectWriteoff(eventId, 'تم الرفض من المراجعة المكتبية');
      if (res?.success) {
        setPendingWriteoffs(prev => prev.filter(x => x.event_id !== eventId));
        notify.info('تم رفض طلب شطب التالف');
      }
    } catch (err) {
      notifyError(err, 'تعذر رفض طلب شطب التالف');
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
          if (res.product) {
            await db.products.put(res.product);
            await useStore.getState().upsertProduct(res.product);
          }
          notify.success('تم ربط الباركود بالصنف كباركود إضافي بنجاح');
          setGhostItems(prev => prev.filter(g => g.id !== ghost.id));
          await fetchPendingCounts();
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
        if (res.product) {
          await db.products.put(res.product);
          await useStore.getState().upsertProduct(res.product);
        }
        notify.success(`تم إنشاء المنتج "${cleanName}" من قراءة الهاتف`);
        setGhostItems(prev => prev.filter(g => g.id !== ghost.id));
        await fetchPendingCounts();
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
        <MobilePairingPanel
          lanWarning={lanWarning}
          isEnablingLan={isEnablingLan}
          onEnableLanNow={() => void handleEnableLanNow()}
          onCheckNetworkStatus={() => void checkNetworkStatus()}
          networkCandidates={networkCandidates}
          selectedNetworkIp={selectedNetworkIp}
          networkPort={networkPort}
          onSelectNetworkIp={nextIp => {
            setSelectedNetworkIp(nextIp);
            setPairedCredentials(prev =>
              prev ? { ...prev, serverUrl: `http://${nextIp}:${networkPort || 3000}` } : prev
            );
          }}
          pairingDeviceName={pairingDeviceName}
          onChangePairingDeviceName={setPairingDeviceName}
          pairingDeviceId={pairingDeviceId}
          onChangePairingDeviceId={setPairingDeviceId}
          isRegisteringDevice={isRegisteringDevice}
          onRegisterDevice={handleRegisterDevice}
          pairedCredentials={pairedCredentials}
          pairingRemainingSec={pairingRemainingSec}
          devices={devices}
          onRepairRevokedDevice={dev => {
            setPairingDeviceId(dev.device_id);
            setPairingDeviceName(dev.device_name);
            setShowPairingPanel(true);
            notify.info('أعد الضغط على "توليد رمز الربط" لإنشاء QR إعادة الاقتران');
          }}
          onToggleDevice={dev => void handleToggleDevice(dev)}
          onRevokeDevice={dev => void handleRevokeDevice(dev)}
        />
      )}

      {/* Metrics Cards */}
      <MobileAuditMetricsCards metrics={metrics} />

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
          onClick={() => setActiveTab('writeoffs')}
          className={`px-4 py-2 rounded-xl text-xs font-black transition-colors ${
            activeTab === 'writeoffs'
              ? 'bg-rose-600 text-white shadow-sm'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
          }`}
        >
          شطب التالف/المنتهي ({pendingWriteoffs.length})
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
        <MobilePendingCountsTab
          counts={counts}
          filteredCounts={filteredCounts}
          negativeBookCounts={negativeBookCounts}
          loading={loading}
          processingId={processingId}
          search={search}
          onSearchChange={setSearch}
          locationFilter={locationFilter}
          onLocationFilterChange={setLocationFilter}
          sessionFilter={sessionFilter}
          onSessionFilterChange={setSessionFilter}
          sessionOptions={sessionOptions}
          conflictsOnly={conflictsOnly}
          onToggleConflictsOnly={() => setConflictsOnly(prev => !prev)}
          conflictsCount={metrics.conflicts}
          selectedIds={selectedIds}
          allFilteredSelected={allFilteredSelected}
          onToggleSelectAllFiltered={toggleSelectAllFiltered}
          onToggleSelectRow={toggleSelectRow}
          editingCountId={editingCountId}
          editingQtyInput={editingQtyInput}
          onStartEditingCount={(id, qty) => {
            setEditingCountId(id);
            setEditingQtyInput(String(qty));
          }}
          onChangeEditingQty={setEditingQtyInput}
          onApprove={(count, overrideQty) => void handleApprove(count, overrideQty)}
          onReject={count => void handleReject(count)}
        />
      )}

      {activeTab === 'ghosts' && (
        <MobileGhostItemsTab
          ghostItems={ghostItems}
          processingId={processingId}
          ghostLinkTargetMap={ghostLinkTargetMap}
          setGhostLinkTargetMap={setGhostLinkTargetMap}
          ghostCreateNameMap={ghostCreateNameMap}
          setGhostCreateNameMap={setGhostCreateNameMap}
          ghostCreatePriceMap={ghostCreatePriceMap}
          setGhostCreatePriceMap={setGhostCreatePriceMap}
          onResolveGhost={handleResolveGhost}
        />
      )}

      {activeTab === 'failed' && (
        <MobileFailedEventsTab
          failedEvents={failedEvents}
          processingId={processingId}
          onFailedEventAction={handleFailedEventAction}
        />
      )}

      {activeTab === 'transfers' && (
        <MobileTransfersTab
          pendingTransfers={pendingTransfers}
          processingId={processingId}
          transferQtyInputs={transferQtyInputs}
          setTransferQtyInputs={setTransferQtyInputs}
          transferBatchInputs={transferBatchInputs}
          setTransferBatchInputs={setTransferBatchInputs}
          onApproveTransfer={handleApproveTransfer}
          onRejectTransfer={handleRejectTransfer}
        />
      )}

      {activeTab === 'product_edits' && (
        <MobileProductEditsTab
          pendingProductEdits={pendingProductEdits}
          processingId={processingId}
          editSellInputs={editSellInputs}
          setEditSellInputs={setEditSellInputs}
          editWholesaleInputs={editWholesaleInputs}
          setEditWholesaleInputs={setEditWholesaleInputs}
          editBarcodeInputs={editBarcodeInputs}
          setEditBarcodeInputs={setEditBarcodeInputs}
          onApproveProductEdit={handleApproveProductEdit}
          onRejectProductEdit={handleRejectProductEdit}
        />
      )}

      {activeTab === 'writeoffs' && (
        <MobileWriteoffsTab
          pendingWriteoffs={pendingWriteoffs}
          processingId={processingId}
          writeoffQtyInputs={writeoffQtyInputs}
          setWriteoffQtyInputs={setWriteoffQtyInputs}
          onApproveWriteoff={handleApproveWriteoff}
          onRejectWriteoff={handleRejectWriteoff}
        />
      )}
    </div>
  );
}
