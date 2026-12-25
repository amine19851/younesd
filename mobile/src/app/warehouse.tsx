import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Camera } from 'expo-camera';
import { HardwareScannerWedge } from '@/components/scanner/HardwareScannerWedge';
import { ProductEditRequestSheet } from '@/components/warehouse/ProductEditRequestSheet';
import { WarehouseCameraModal } from '@/components/warehouse/WarehouseCameraModal';
import { WarehouseLookupTab } from '@/components/warehouse/WarehouseLookupTab';
import { WarehouseReceivingTab } from '@/components/warehouse/WarehouseReceivingTab';
import {
  WarehouseExpiryTab,
  WarehouseTransferTab,
} from '@/components/warehouse/WarehouseTransferAndExpiryTabs';
import { Space } from '@/constants/typography';
import {
  enqueueOutboxEvent,
  getWarehouseOutboxPendingCount,
  loadExpiringBatchesCacheSqlite,
  loadPoCacheSqlite,
  saveLocalProductEditDraftSqlite,
  saveLocalReceiptDraftSqlite,
  saveLocalTransferDraftSqlite,
  type MobileExpiringBatchCache,
  type MobilePurchaseOrderCache,
} from '@/db';
import { useActiveCamera } from '@/hooks/useActiveCamera';
import { useAppPalette } from '@/hooks/useAppPalette';
import { useNetworkStatusStore } from '@/services/networkMonitor';
import {
  fetchMobileExpiringBatches,
  fetchMobilePurchaseOrders,
  pushUnsyncedItems,
} from '@/services/syncService';
import { useCatalogStore, type CatalogProduct } from '@/store/catalogStore';
import { createInventoryEventId, useInventoryStore } from '@/store/inventoryStore';
import { showMobileToast, useOutboxUiStore } from '@/store/outboxUiStore';
import { useSettingsStore } from '@/store/settingsStore';
import { AppButton, AppText, SegmentedControl, StatusBadge } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { playScanFeedbackSound } from '@/utils/scanSound';
import { parseManualQuantity } from '@/utils/money';
import { RTL_ALIGN, RTL_ROW } from '@/utils/rtl';
import {
  buildProductEditOutboxEvent,
  buildReceivingOutboxEvent,
  buildTransferOutboxEvent,
  filterExpiringBatchesLocal,
  resolveWarehouseScanToBaseUnitsAsync,
  type WarehouseReceivingLineInput,
} from '@/utils/warehouseOps';

type WarehouseSection = 'lookup' | 'receiving' | 'transfer' | 'expiry';

export default function WarehouseScreen() {
  const palette = useAppPalette();
  const searchProducts = useCatalogStore(s => s.searchProducts);
  const recordGhostItem = useInventoryStore(s => s.recordGhostItem);
  const scaleConfig = useSettingsStore(s => s.scaleConfig);
  const isConfigured = useSettingsStore(s => s.isConfigured);
  const outboxRevision = useOutboxUiStore(s => s.outboxRevision);
  const isOnline = useNetworkStatusStore(s => s.isConnected && s.isInternetReachable !== false);
  const currency = scaleConfig?.currency || 'DZD';

  const [section, setSection] = useState<WarehouseSection>('lookup');
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraPurpose, setCameraPurpose] = useState<'lookup' | 'receiving' | 'transfer'>('lookup');
  const [continuousReceiving, setContinuousReceiving] = useState(true);
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const resetTorch = useCallback(() => setTorchEnabled(false), []);
  const { cameraActive, isScreenFocused } = useActiveCamera({
    enabled: cameraModalOpen,
    keepAwakeTag: 'younespos-warehouse-ops',
    onDeactivate: resetTorch,
  });

  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);

  // 1. Lookup + Edit Request state
  const [lookupQuery, setLookupQuery] = useState('');
  const [lookupResults, setLookupResults] = useState<CatalogProduct[]>([]);
  const [resolvedLookupQuery, setResolvedLookupQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<CatalogProduct | null>(null);
  const [unknownScannedCode, setUnknownScannedCode] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editSellPrice, setEditSellPrice] = useState('');
  const [editWholesalePrice, setEditWholesalePrice] = useState('');
  const [editAltBarcode, setEditAltBarcode] = useState('');
  const [editNotes, setEditNotes] = useState('');

  // 2. PO Receiving state
  const [purchaseOrders, setPurchaseOrders] = useState<MobilePurchaseOrderCache[]>([]);
  const [selectedPoId, setSelectedPoId] = useState<string | null>(null);
  const [isLoadingPos, setIsLoadingPos] = useState(false);
  const [receivingLocation, setReceivingLocation] = useState<'shop' | 'warehouse'>(
    scaleConfig?.enableWarehouse ? 'warehouse' : 'shop'
  );
  const [receivingLines, setReceivingLines] = useState<WarehouseReceivingLineInput[]>([]);
  const [recvBarcodeInput, setRecvBarcodeInput] = useState('');
  const [recvQtyInput, setRecvQtyInput] = useState('1');
  const [recvBatchInput, setRecvBatchInput] = useState('');
  const [recvExpiryInput, setRecvExpiryInput] = useState('');
  const [recvNotesInput, setRecvNotesInput] = useState('');

  // 3. Warehouse <-> Shop Transfer state
  const [transferDirection, setTransferDirection] = useState<
    'warehouse_to_shop' | 'shop_to_warehouse'
  >('warehouse_to_shop');
  const [trfBarcodeInput, setTrfBarcodeInput] = useState('');
  const [trfProduct, setTrfProduct] = useState<CatalogProduct | null>(null);
  const [trfQtyInput, setTrfQtyInput] = useState('1');
  const [trfBatchInput, setTrfBatchInput] = useState('');
  const [trfNotesInput, setTrfNotesInput] = useState('');

  // 4. Expiry Radar state
  const [expiringBatches, setExpiringBatches] = useState<MobileExpiringBatchCache[]>([]);
  const [isLoadingExpiry, setIsLoadingExpiry] = useState(false);
  const [expiryHorizonDays, setExpiryHorizonDays] = useState<number>(30);
  const [expiryLocation, setExpiryLocation] = useState<'all' | 'shop' | 'warehouse'>('all');

  const refreshOutboxCount = useCallback(async () => {
    const count = await getWarehouseOutboxPendingCount().catch(() => 0);
    setPendingOutboxCount(count);
  }, []);

  useEffect(() => {
    let mounted = true;
    void loadPoCacheSqlite()
      .then(list => {
        if (mounted && list.length > 0) setPurchaseOrders(list);
      })
      .catch(() => {});
    void loadExpiringBatchesCacheSqlite()
      .then(list => {
        if (mounted && list.length > 0) setExpiringBatches(list);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void getWarehouseOutboxPendingCount()
      .then(count => {
        if (active) setPendingOutboxCount(count);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [outboxRevision]);

  useFocusEffect(
    useCallback(() => {
      void refreshOutboxCount();
    }, [refreshOutboxCount])
  );

  // Lookup Search (debounced 180ms; loading state derived from the last resolved query)
  useEffect(() => {
    let active = true;
    const trimmed = lookupQuery.trim();
    if (!trimmed) {
      return;
    }
    const timer = setTimeout(() => {
      void searchProducts(trimmed, 25)
        .then(rows => {
          if (active) {
            setLookupResults(rows);
            setResolvedLookupQuery(trimmed);
          }
        })
        .catch(() => {
          if (active) setResolvedLookupQuery(trimmed);
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [lookupQuery, searchProducts]);

  const isSearchingLookup = lookupQuery.trim() !== '' && resolvedLookupQuery !== lookupQuery.trim();

  const visibleLookupResults = lookupQuery.trim() ? lookupResults : [];

  const handleOpenCamera = async (purpose: 'lookup' | 'receiving' | 'transfer') => {
    setCameraPurpose(purpose);
    if (hasPermission !== true) {
      try {
        const { status } = await Camera.requestCameraPermissionsAsync();
        setHasPermission(status === 'granted');
        if (status !== 'granted') {
          showMobileToast({
            tone: 'warning',
            message: 'يرجى السماح بالوصول إلى الكاميرا من إعدادات الهاتف.',
          });
          return;
        }
      } catch {
        setHasPermission(false);
        return;
      }
    }
    setCameraModalOpen(true);
  };

  const handleSyncOutboxNow = async () => {
    if (isSyncingOutbox) return;
    if (!isConfigured()) {
      showMobileToast({
        tone: 'warning',
        message: 'يرجى ربط الهاتف بالخادم من شاشة الإعدادات أولاً.',
      });
      return;
    }
    setIsSyncingOutbox(true);
    const res = await pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true });
    setIsSyncingOutbox(false);
    await refreshOutboxCount();
    if (res.ok) {
      triggerHaptic('success');
      showMobileToast({
        tone: 'success',
        message: 'تم رفع جميع حركات المستودع والطلبات المعلقة بنجاح.',
      });
    } else {
      triggerHaptic('warning');
      showMobileToast({
        tone: 'warning',
        message: res.error || 'بقيت بعض العناصر محفوظة أوفلاين لإعادة المحاولة.',
      });
    }
  };

  const handleLookupCode = async (rawCode: string) => {
    const res = await resolveWarehouseScanToBaseUnitsAsync(
      rawCode,
      useCatalogStore.getState().resolveScannedBarcodeAsync,
      scaleConfig ?? undefined,
      { allowPriceScale: true }
    );
    if (res.ok) {
      setSelectedProduct(res.product);
      setUnknownScannedCode(null);
      playScanFeedbackSound('success');
      triggerHaptic('success');
    } else {
      setSelectedProduct(null);
      setUnknownScannedCode(rawCode.trim());
      setLookupQuery(rawCode.trim());
      playScanFeedbackSound('warning');
      triggerHaptic('warning');
    }
  };

  const openEditRequestModal = () => {
    if (!selectedProduct) return;
    setEditSellPrice(
      selectedProduct.sellPriceCents > 0
        ? String(Math.round(selectedProduct.sellPriceCents / 100))
        : ''
    );
    setEditWholesalePrice(
      selectedProduct.wholesalePriceCents && selectedProduct.wholesalePriceCents > 0
        ? String(Math.round(selectedProduct.wholesalePriceCents / 100))
        : ''
    );
    setEditAltBarcode('');
    setEditNotes('');
    setEditModalOpen(true);
  };

  const handleSubmitEditRequest = async () => {
    if (!selectedProduct) return;
    const sellNum = editSellPrice.trim() ? Number(editSellPrice.trim()) : undefined;
    const whNum = editWholesalePrice.trim() ? Number(editWholesalePrice.trim()) : undefined;
    const altBc = editAltBarcode.trim() || undefined;
    const evId = createInventoryEventId('pedit');

    try {
      const event = buildProductEditOutboxEvent({
        eventId: evId,
        productId: selectedProduct.id,
        barcode: selectedProduct.barcode,
        proposedSellPriceDinars: sellNum,
        proposedWholesalePriceDinars: whNum,
        proposedAdditionalBarcode: altBc,
        notes: editNotes,
      });
      await enqueueOutboxEvent(event);
      await saveLocalProductEditDraftSqlite({
        id: evId,
        productId: Number(selectedProduct.id) || null,
        barcode: selectedProduct.barcode,
        productName: selectedProduct.name,
        proposedSellPriceCents: sellNum ? Math.round(sellNum * 100) : null,
        proposedWholesalePriceCents: whNum ? Math.round(whNum * 100) : null,
        proposedAdditionalBarcode: altBc ?? null,
        notes: editNotes.trim() || null,
        eventId: evId,
      });
      setEditModalOpen(false);
      await refreshOutboxCount();
      if (isOnline && isConfigured()) {
        void pushUnsyncedItems({ ignoreBackoff: true }).then(() => void refreshOutboxCount());
      }
      triggerHaptic('success');
      showMobileToast({
        tone: 'success',
        message: 'تم تسجيل طلب التعديل وبانتظار اعتماد المدير من شاشة الحاسوب.',
      });
    } catch (err) {
      triggerHaptic('error');
      showMobileToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'تحقق من القيم المدخلة.',
      });
    }
  };

  const handleAddReceivingCode = async (
    rawCode: string,
    explicitQtyOverride?: number
  ): Promise<boolean> => {
    const res = await resolveWarehouseScanToBaseUnitsAsync(
      rawCode,
      useCatalogStore.getState().resolveScannedBarcodeAsync,
      scaleConfig ?? undefined,
      { allowPriceScale: false }
    );
    if (!res.ok) {
      playScanFeedbackSound('warning');
      triggerHaptic('warning');
      showMobileToast({ tone: 'warning', message: res.message });
      return false;
    }

    const manualParsed =
      explicitQtyOverride !== undefined
        ? explicitQtyOverride
        : parseManualQuantity(recvQtyInput, 1);
    const qtyToAdd =
      explicitQtyOverride !== undefined
        ? explicitQtyOverride
        : res.baseUnitsQty > 1
          ? res.baseUnitsQty * (manualParsed ?? 1)
          : (manualParsed ?? 1);

    if (!qtyToAdd || qtyToAdd <= 0) {
      showMobileToast({ tone: 'warning', message: 'أدخل كمية موجبة صالحة.' });
      return false;
    }

    const cleanBatch = recvBatchInput.trim() || undefined;
    const cleanExpiry = recvExpiryInput.trim() || undefined;

    setReceivingLines(prev => {
      const existingIdx = prev.findIndex(
        l =>
          l.barcode === res.product.barcode &&
          (l.batchNumber || undefined) === cleanBatch &&
          (l.expiryDate || undefined) === cleanExpiry
      );
      if (existingIdx >= 0) {
        return prev.map((l, idx) =>
          idx === existingIdx
            ? { ...l, baseUnitsQty: Number((l.baseUnitsQty + qtyToAdd).toFixed(3)) }
            : l
        );
      }
      const newLine: WarehouseReceivingLineInput = {
        productId: res.product.id,
        barcode: res.product.barcode,
        rawBarcode: rawCode.trim(),
        productName: res.product.name,
        baseUnitsQty: Number(qtyToAdd.toFixed(3)),
        unitResolved: true,
        location: receivingLocation,
        ...(cleanBatch ? { batchNumber: cleanBatch } : {}),
        ...(cleanExpiry ? { expiryDate: cleanExpiry } : {}),
      };
      return [newLine, ...prev];
    });

    setRecvBarcodeInput('');
    setRecvQtyInput('1');
    setRecvBatchInput('');
    setRecvExpiryInput('');
    playScanFeedbackSound('success');
    triggerHaptic('success');
    showMobileToast({
      tone: 'success',
      message: `أُضيف: ${res.product.name} (+${Number(qtyToAdd.toFixed(3))} وحدة)`,
    });
    return true;
  };

  const handleAdjustReceivingLineQty = (index: number, delta: number) => {
    setReceivingLines(prev =>
      prev.flatMap((line, idx) => {
        if (idx !== index) return [line];
        const nextQty = Number((line.baseUnitsQty + delta).toFixed(3));
        if (nextQty <= 0) return [];
        return [{ ...line, baseUnitsQty: nextQty }];
      })
    );
  };

  const handleRemoveReceivingLine = (index: number) => {
    setReceivingLines(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmitReceiving = async () => {
    if (receivingLines.length === 0) {
      showMobileToast({ tone: 'warning', message: 'أضف صنفاً واحداً على الأقل قبل الإرسال.' });
      return;
    }
    const evId = createInventoryEventId('recv');
    const selectedPo = purchaseOrders.find(p => p.id === selectedPoId) ?? null;

    try {
      const ev = buildReceivingOutboxEvent({
        eventId: evId,
        poId: selectedPo?.id ?? null,
        supplierId: selectedPo?.supplierId ?? null,
        location: receivingLocation,
        items: receivingLines,
        notes: recvNotesInput,
      });
      await enqueueOutboxEvent(ev);
      await saveLocalReceiptDraftSqlite({
        id: evId,
        poId: selectedPo?.id ?? null,
        supplierId: selectedPo?.supplierId ?? null,
        location: receivingLocation,
        itemsJson: JSON.stringify(receivingLines),
        notes: recvNotesInput.trim() || null,
        eventId: evId,
      });
      setReceivingLines([]);
      setRecvNotesInput('');
      await refreshOutboxCount();
      if (isOnline && isConfigured()) {
        void pushUnsyncedItems({ ignoreBackoff: true }).then(() => void refreshOutboxCount());
      }
      triggerHaptic('success');
      showMobileToast({
        tone: 'success',
        message: 'تم حفظ مسودة الاستلام وإرسالها للاعتماد على الحاسوب.',
      });
    } catch (err) {
      triggerHaptic('error');
      showMobileToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'تعذر حفظ مسودة الاستلام.',
      });
    }
  };

  const handlePickTransferCode = async (rawCode: string, explicitPackUnits?: number) => {
    const res = await resolveWarehouseScanToBaseUnitsAsync(
      rawCode,
      useCatalogStore.getState().resolveScannedBarcodeAsync,
      scaleConfig ?? undefined,
      { allowPriceScale: false }
    );
    if (!res.ok) {
      triggerHaptic('warning');
      showMobileToast({ tone: 'warning', message: res.message });
      return;
    }
    setTrfProduct(res.product);
    setTrfBarcodeInput(res.product.barcode);
    setTrfQtyInput(String(explicitPackUnits ?? res.baseUnitsQty));
    triggerHaptic('success');
  };

  const handleSubmitTransfer = async () => {
    const trimmedInput = trfBarcodeInput.trim();
    const targetProduct =
      trfProduct ||
      (trimmedInput ? await useCatalogStore.getState().findProductAsync(trimmedInput) : undefined);
    const cleanBc = (targetProduct?.barcode || trfBarcodeInput).trim();
    const qty = parseManualQuantity(trfQtyInput, 0);
    if (!cleanBc || !qty || qty <= 0) {
      showMobileToast({
        tone: 'warning',
        message: 'حدد الصنف وكمية التحويل (بوحدات البيع الأساسية) أولاً.',
      });
      return;
    }
    const fromLocation = transferDirection === 'warehouse_to_shop' ? 'warehouse' : 'shop';
    const toLocation = transferDirection === 'warehouse_to_shop' ? 'shop' : 'warehouse';
    const evId = createInventoryEventId('trf');

    try {
      const ev = buildTransferOutboxEvent({
        eventId: evId,
        productId: targetProduct?.id ?? null,
        barcode: cleanBc,
        fromLocation,
        toLocation,
        baseUnitsQty: qty,
        batchNumber: trfBatchInput,
        notes: trfNotesInput,
      });
      await enqueueOutboxEvent(ev);
      await saveLocalTransferDraftSqlite({
        id: evId,
        productId: targetProduct ? Number(targetProduct.id) || null : null,
        barcode: cleanBc,
        productName: targetProduct?.name ?? null,
        fromLocation,
        toLocation,
        requestedQty: qty,
        batchNumber: trfBatchInput.trim() || null,
        notes: trfNotesInput.trim() || null,
        eventId: evId,
      });
      setTrfProduct(null);
      setTrfBarcodeInput('');
      setTrfQtyInput('1');
      setTrfBatchInput('');
      setTrfNotesInput('');
      await refreshOutboxCount();
      if (isOnline && isConfigured()) {
        void pushUnsyncedItems({ ignoreBackoff: true }).then(() => void refreshOutboxCount());
      }
      triggerHaptic('success');
      showMobileToast({
        tone: 'success',
        message: 'تم تسجيل طلب التحويل وبانتظار اعتماد المدير من الحاسوب.',
      });
    } catch (err) {
      triggerHaptic('error');
      showMobileToast({
        tone: 'danger',
        message: err instanceof Error ? err.message : 'تعذر تسجيل طلب التحويل.',
      });
    }
  };

  const handleRefreshPurchaseOrders = async () => {
    setIsLoadingPos(true);
    const res = await fetchMobilePurchaseOrders();
    setPurchaseOrders(res.purchaseOrders);
    setIsLoadingPos(false);
    if (!res.ok && res.error) {
      showMobileToast({ tone: 'warning', message: res.error });
    } else {
      showMobileToast({
        tone: 'success',
        message: `تم تحديث أوامر الشراء (${res.purchaseOrders.length})`,
      });
    }
  };

  const handleRefreshExpiring = async () => {
    setIsLoadingExpiry(true);
    const res = await fetchMobileExpiringBatches({ days: 90, location: 'all' });
    setExpiringBatches(res.batches);
    setIsLoadingExpiry(false);
    if (!res.ok && res.error) {
      showMobileToast({ tone: 'warning', message: res.error });
    } else {
      showMobileToast({
        tone: 'success',
        message: `تم تحديث رادار الصلاحية (${res.batches.length} دفعة)`,
      });
    }
  };

  const handleCameraBarcodeScanned = (rawData: string) => {
    const clean = rawData.trim();
    if (!clean) return;
    const now = Date.now();
    const cooldownMs = cameraPurpose === 'receiving' && continuousReceiving ? 850 : 1200;
    if (lastScanRef.current.code === clean && now - lastScanRef.current.at < cooldownMs) {
      return;
    }
    lastScanRef.current = { code: clean, at: now };

    if (cameraPurpose === 'lookup') {
      setCameraModalOpen(false);
      void handleLookupCode(clean);
    } else if (cameraPurpose === 'receiving') {
      void handleAddReceivingCode(clean);
      if (!continuousReceiving) {
        setCameraModalOpen(false);
      }
    } else {
      setCameraModalOpen(false);
      void handlePickTransferCode(clean);
    }
  };

  const filteredExpiringBatches = useMemo(
    () =>
      filterExpiringBatchesLocal(expiringBatches, {
        horizonDays: expiryHorizonDays,
        location: expiryLocation,
      }),
    [expiringBatches, expiryHorizonDays, expiryLocation]
  );

  const showStockToUser = Boolean(
    scaleConfig?.allowStockLookup || scaleConfig?.allowExpectedStock
  );

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <View
        style={[
          styles.headerRow,
          {
            flexDirection: RTL_ROW,
            borderBottomColor: palette.border,
            backgroundColor: palette.surface,
          },
        ]}
      >
        <View style={[styles.headerTitleCol, { alignItems: RTL_ALIGN }]}>
          <AppText variant="title">المستودع والعمليات</AppText>
          <View style={[styles.statusRow, { flexDirection: RTL_ROW }]}>
            <StatusBadge
              label={isOnline ? 'متصل' : 'وضع أوفلاين'}
              tone={isOnline ? 'emerald' : 'amber'}
              dot
            />
            {pendingOutboxCount > 0 ? (
              <StatusBadge label={`طابور: ${pendingOutboxCount}`} tone="primary" />
            ) : null}
          </View>
        </View>
        <AppButton
          label="مزامنة"
          icon="sync"
          variant="primary"
          compact
          loading={isSyncingOutbox}
          onPress={() => void handleSyncOutboxNow()}
        />
      </View>

      <View style={styles.segmentWrap}>
        <SegmentedControl
          value={section}
          onChange={setSection}
          options={[
            { value: 'lookup', label: 'فحص', icon: 'search' },
            { value: 'receiving', label: 'استلام', icon: 'truck', badge: receivingLines.length },
            { value: 'transfer', label: 'تحويل', icon: 'transfer' },
            { value: 'expiry', label: 'الصلاحية', icon: 'calendar' },
          ]}
        />
      </View>

      {section === 'lookup' ? (
        <WarehouseLookupTab
          query={lookupQuery}
          onChangeQuery={setLookupQuery}
          results={visibleLookupResults}
          isSearching={isSearchingLookup}
          selectedProduct={selectedProduct}
          unknownScannedCode={unknownScannedCode}
          showStock={showStockToUser}
          currency={currency}
          onOpenCamera={() => void handleOpenCamera('lookup')}
          onSelectProduct={p => {
            setSelectedProduct(p);
            setUnknownScannedCode(null);
          }}
          onOpenEditRequest={openEditRequestModal}
          onRecordUnknownAsGhost={barcode => {
            recordGhostItem({ barcode, notes: 'تم رصده من فحص المستودع' });
            setUnknownScannedCode(null);
            void refreshOutboxCount();
            triggerHaptic('success');
            showMobileToast({
              tone: 'success',
              message: 'تم حفظ الصنف غير المعرّف وسيظهر في شاشة المراجعة على الحاسوب.',
            });
          }}
        />
      ) : null}

      {section === 'receiving' ? (
        <WarehouseReceivingTab
          purchaseOrders={purchaseOrders}
          selectedPoId={selectedPoId}
          onSelectPoId={setSelectedPoId}
          isLoadingPos={isLoadingPos}
          onRefreshPos={() => void handleRefreshPurchaseOrders()}
          receivingLocation={receivingLocation}
          onChangeLocation={setReceivingLocation}
          recvBarcodeInput={recvBarcodeInput}
          onChangeRecvBarcode={setRecvBarcodeInput}
          recvQtyInput={recvQtyInput}
          onChangeRecvQty={setRecvQtyInput}
          recvBatchInput={recvBatchInput}
          onChangeRecvBatch={setRecvBatchInput}
          recvExpiryInput={recvExpiryInput}
          onChangeRecvExpiry={setRecvExpiryInput}
          recvNotesInput={recvNotesInput}
          onChangeRecvNotes={setRecvNotesInput}
          receivingLines={receivingLines}
          onOpenCamera={() => void handleOpenCamera('receiving')}
          onAddLine={() => {
            if (!recvBarcodeInput.trim()) {
              showMobileToast({ tone: 'warning', message: 'أدخل باركود الصنف أو امسحه أولاً.' });
              return;
            }
            void handleAddReceivingCode(recvBarcodeInput);
          }}
          onAdjustLineQty={handleAdjustReceivingLineQty}
          onRemoveLine={handleRemoveReceivingLine}
          onSubmitReceiving={() => void handleSubmitReceiving()}
        />
      ) : null}

      {section === 'transfer' ? (
        <WarehouseTransferTab
          direction={transferDirection}
          onChangeDirection={setTransferDirection}
          barcodeInput={trfBarcodeInput}
          onChangeBarcode={setTrfBarcodeInput}
          product={trfProduct}
          qtyInput={trfQtyInput}
          onChangeQty={setTrfQtyInput}
          batchInput={trfBatchInput}
          onChangeBatch={setTrfBatchInput}
          notesInput={trfNotesInput}
          onChangeNotes={setTrfNotesInput}
          onOpenCamera={() => void handleOpenCamera('transfer')}
          onSubmit={() => void handleSubmitTransfer()}
        />
      ) : null}

      {section === 'expiry' ? (
        <WarehouseExpiryTab
          allBatches={expiringBatches}
          filteredBatches={filteredExpiringBatches}
          horizonDays={expiryHorizonDays}
          onChangeHorizon={setExpiryHorizonDays}
          location={expiryLocation}
          onChangeLocation={setExpiryLocation}
          isLoading={isLoadingExpiry}
          onRefresh={() => void handleRefreshExpiring()}
        />
      ) : null}

      <HardwareScannerWedge
        enabled={isScreenFocused && cameraModalOpen && !editModalOpen}
        onScan={handleCameraBarcodeScanned}
      />

      <WarehouseCameraModal
        visible={cameraModalOpen}
        cameraActive={cameraActive}
        purpose={cameraPurpose}
        continuousReceiving={continuousReceiving}
        onToggleContinuous={() => setContinuousReceiving(v => !v)}
        receivingLinesCount={receivingLines.length}
        torchEnabled={torchEnabled}
        onToggleTorch={() => setTorchEnabled(v => !v)}
        onBarcodeScanned={handleCameraBarcodeScanned}
        onClose={() => setCameraModalOpen(false)}
      />

      <ProductEditRequestSheet
        visible={editModalOpen}
        product={selectedProduct}
        sellPrice={editSellPrice}
        onChangeSellPrice={setEditSellPrice}
        wholesalePrice={editWholesalePrice}
        onChangeWholesalePrice={setEditWholesalePrice}
        altBarcode={editAltBarcode}
        onChangeAltBarcode={setEditAltBarcode}
        notes={editNotes}
        onChangeNotes={setEditNotes}
        onClose={() => setEditModalOpen(false)}
        onSubmit={() => void handleSubmitEditRequest()}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerRow: {
    paddingHorizontal: Space.md,
    paddingVertical: Space.sm + 2,
    borderBottomWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space.sm,
  },
  headerTitleCol: {
    flex: 1,
    gap: 4,
  },
  statusRow: {
    alignItems: 'center',
    gap: 6,
  },
  segmentWrap: {
    paddingHorizontal: Space.md,
    paddingTop: Space.sm,
    paddingBottom: Space.xs,
  },
});
