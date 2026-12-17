import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Camera, CameraView } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { getMobilePalette } from '@/constants/theme';
import {
  enqueueOutboxEvent,
  getOutboxStats,
  loadExpiringBatchesCacheSqlite,
  loadPoCacheSqlite,
  saveLocalProductEditDraftSqlite,
  saveLocalReceiptDraftSqlite,
  saveLocalTransferDraftSqlite,
  type MobileExpiringBatchCache,
  type MobilePurchaseOrderCache,
} from '../db';
import { useCatalogStore, type CatalogProduct } from '../store/catalogStore';
import { createInventoryEventId, useInventoryStore } from '../store/inventoryStore';
import { useSettingsStore } from '../store/settingsStore';
import {
  fetchMobileExpiringBatches,
  fetchMobilePurchaseOrders,
  pushUnsyncedItems,
} from '../services/syncService';
import { isEffectivelyOnline, useNetworkStatusStore } from '../services/networkMonitor';
import { useActiveCamera } from '../hooks/useActiveCamera';
import { FefoDatePicker } from '../components/FefoDatePicker';
import { formatDzdCents, parseManualQuantity } from '../utils/money';
import { RTL_ROW } from '../utils/rtl';
import {
  buildProductEditOutboxEvent,
  buildReceivingOutboxEvent,
  buildTransferOutboxEvent,
  classifyExpiryUrgency,
  filterExpiringBatchesLocal,
  resolveWarehouseScanToBaseUnits,
  type WarehouseReceivingLineInput,
} from '../utils/warehouseOps';

type WarehouseSection = 'lookup' | 'receiving' | 'transfer' | 'expiry';

const EXPIRY_HORIZONS: Array<{ label: string; days: number }> = [
  { label: 'منتهي', days: 0 },
  { label: '7 أيام', days: 7 },
  { label: '30 يوم', days: 30 },
  { label: '60 يوم', days: 60 },
  { label: '90 يوم', days: 90 },
];

export default function WarehouseScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const { productsByBarcode, searchProducts } = useCatalogStore();
  const { recordGhostItem } = useInventoryStore();
  const { scaleConfig, isConfigured } = useSettingsStore();
  const networkStatus = useNetworkStatusStore();
  const isOnline = isEffectivelyOnline(networkStatus);

  const [section, setSection] = useState<WarehouseSection>('lookup');
  const [cameraModalOpen, setCameraModalOpen] = useState(false);
  const [cameraPurpose, setCameraPurpose] = useState<'lookup' | 'receiving' | 'transfer'>('lookup');
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const resetTorch = useCallback(() => setTorchEnabled(false), []);
  const { cameraActive } = useActiveCamera({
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
  const [transferDirection, setTransferDirection] = useState<'warehouse_to_shop' | 'shop_to_warehouse'>(
    'warehouse_to_shop'
  );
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
    const stats = await getOutboxStats().catch(() => null);
    setPendingOutboxCount(stats?.pending ?? 0);
  }, []);

  useEffect(() => {
    let mounted = true;
    void getOutboxStats()
      .then(stats => {
        if (mounted) setPendingOutboxCount(stats?.pending ?? 0);
      })
      .catch(() => {});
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

  const handleOpenCamera = async (purpose: 'lookup' | 'receiving' | 'transfer') => {
    setCameraPurpose(purpose);
    if (hasPermission !== true) {
      try {
        const { status } = await Camera.requestCameraPermissionsAsync();
        setHasPermission(status === 'granted');
        if (status !== 'granted') {
          Alert.alert('إذن الكاميرا', 'يرجى السماح بالوصول إلى الكاميرا من إعدادات الهاتف.');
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
      Alert.alert('تنبيه', 'يرجى ربط الهاتف بالخادم من شاشة الإعدادات أولاً.');
      return;
    }
    setIsSyncingOutbox(true);
    const res = await pushUnsyncedItems({ ignoreBackoff: true });
    setIsSyncingOutbox(false);
    await refreshOutboxCount();
    if (res.ok) {
      Alert.alert('تمت المزامنة', 'تم رفع جميع حركات المستودع والطلبات المعلقة بنجاح.');
    } else {
      Alert.alert('ملاحظة المزامنة', res.error || 'بقيت بعض العناصر محفوظة أوفلاين لإعادة المحاولة.');
    }
  };

  // Lookup Search
  useEffect(() => {
    let active = true;
    const trimmed = lookupQuery.trim();
    if (!trimmed) {
      return;
    }
    void searchProducts(trimmed, 25).then(rows => {
      if (active) setLookupResults(rows);
    });
    return () => {
      active = false;
    };
  }, [lookupQuery, searchProducts]);

  const visibleLookupResults = lookupQuery.trim() ? lookupResults : [];

  const handleLookupCode = (rawCode: string) => {
    const res = resolveWarehouseScanToBaseUnits(rawCode, productsByBarcode, scaleConfig ?? undefined, {
      allowPriceScale: true,
    });
    if (res.ok) {
      setSelectedProduct(res.product);
      setUnknownScannedCode(null);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } else {
      setSelectedProduct(null);
      setUnknownScannedCode(rawCode.trim());
      setLookupQuery(rawCode.trim());
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    }
  };

  const openEditRequestModal = () => {
    if (!selectedProduct) return;
    setEditSellPrice(
      selectedProduct.sellPriceCents > 0 ? String(Math.round(selectedProduct.sellPriceCents / 100)) : ''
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
      Alert.alert('تم الحفظ', 'تم تسجيل طلب تعديل الصنف وبانتظار اعتماد المدير من الحاسوب.');
    } catch (err) {
      Alert.alert('بيانات ناقصة', err instanceof Error ? err.message : 'تحقق من القيم المدخلة');
    }
  };

  const handleAddReceivingCode = (rawCode: string, explicitQtyOverride?: number) => {
    const res = resolveWarehouseScanToBaseUnits(rawCode, productsByBarcode, scaleConfig ?? undefined, {
      allowPriceScale: false,
    });
    if (!res.ok) {
      Alert.alert('تعذر إضافة الصنف', res.message);
      return;
    }

    const manualParsed =
      explicitQtyOverride !== undefined ? explicitQtyOverride : parseManualQuantity(recvQtyInput, 1);
    const qtyToAdd =
      explicitQtyOverride !== undefined
        ? explicitQtyOverride
        : res.baseUnitsQty > 1
          ? res.baseUnitsQty * (manualParsed ?? 1)
          : manualParsed ?? 1;

    if (!qtyToAdd || qtyToAdd <= 0) {
      Alert.alert('كمية غير صالحة', 'يرجى إدخال كمية موجبة صالحة.');
      return;
    }

    const newLine: WarehouseReceivingLineInput = {
      productId: res.product.id,
      barcode: res.product.barcode,
      rawBarcode: rawCode.trim(),
      productName: res.product.name,
      baseUnitsQty: Number(qtyToAdd.toFixed(3)),
      unitResolved: true,
      location: receivingLocation,
      ...(recvBatchInput.trim() ? { batchNumber: recvBatchInput.trim() } : {}),
      ...(recvExpiryInput.trim() ? { expiryDate: recvExpiryInput.trim() } : {}),
    };

    setReceivingLines(prev => [newLine, ...prev]);
    setRecvBarcodeInput('');
    setRecvQtyInput('1');
    setRecvBatchInput('');
    setRecvExpiryInput('');
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  const handleSubmitReceiving = async () => {
    if (receivingLines.length === 0) {
      Alert.alert('تنبيه', 'أضف صنفاً واحداً على الأقل قبل إرسال الاستلام.');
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
      Alert.alert('تم الحفظ', 'تم تسجيل مسودة الاستلام لإرسالها واعتمادها في الحاسوب.');
    } catch (err) {
      Alert.alert('خطأ', err instanceof Error ? err.message : 'تعذر حفظ مسودة الاستلام');
    }
  };

  const handlePickTransferCode = (rawCode: string, explicitPackUnits?: number) => {
    const res = resolveWarehouseScanToBaseUnits(rawCode, productsByBarcode, scaleConfig ?? undefined, {
      allowPriceScale: false,
    });
    if (!res.ok) {
      Alert.alert('تعذر المسح', res.message);
      return;
    }
    setTrfProduct(res.product);
    setTrfBarcodeInput(res.product.barcode);
    const units = explicitPackUnits ?? res.baseUnitsQty;
    setTrfQtyInput(String(units));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  const handleSubmitTransfer = async () => {
    const targetProduct = trfProduct || productsByBarcode[trfBarcodeInput.trim()];
    const cleanBc = (targetProduct?.barcode || trfBarcodeInput).trim();
    const qty = parseManualQuantity(trfQtyInput, 0);
    if (!cleanBc || !qty || qty <= 0) {
      Alert.alert('بيانات ناقصة', 'حدد الصنف وكمية التحويل (بوحدات البيع الأساسية) أولاً.');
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
      Alert.alert('تم الحفظ', 'تم تسجيل طلب التحويل المخزني وبانتظار اعتماد المدير.');
    } catch (err) {
      Alert.alert('خطأ', err instanceof Error ? err.message : 'تعذر تسجيل طلب التحويل');
    }
  };

  const handleRefreshPurchaseOrders = async () => {
    setIsLoadingPos(true);
    const res = await fetchMobilePurchaseOrders();
    setPurchaseOrders(res.purchaseOrders);
    setIsLoadingPos(false);
    if (!res.ok && res.error) {
      Alert.alert('أوامر الشراء', res.error);
    }
  };

  const handleRefreshExpiring = async () => {
    setIsLoadingExpiry(true);
    const res = await fetchMobileExpiringBatches({ days: 90, location: 'all' });
    setExpiringBatches(res.batches);
    setIsLoadingExpiry(false);
    if (!res.ok && res.error) {
      Alert.alert('رادار الصلاحية', res.error);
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

  const selectedPo = useMemo(
    () => purchaseOrders.find(p => p.id === selectedPoId) ?? null,
    [purchaseOrders, selectedPoId]
  );

  const showStockToUser = Boolean(
    scaleConfig?.allowStockLookup || scaleConfig?.allowExpectedStock
  );

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <View style={[styles.headerRow, { borderBottomColor: palette.border }]}>
        <View>
          <Text style={[styles.title, { color: palette.text }]}>المستودع والعمليات</Text>
          <Text style={[styles.subtitle, { color: palette.textMuted }]}>
            {isOnline ? '🟢 متصل' : '🟠 وضع أوفلاين'} • في الطابور: {pendingOutboxCount}
          </Text>
        </View>
        <TouchableOpacity
          style={[styles.syncBtn, { backgroundColor: palette.primary }]}
          onPress={() => void handleSyncOutboxNow()}
          disabled={isSyncingOutbox}
        >
          {isSyncingOutbox ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.syncBtnText}>مزامنة الآن</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* 4 Unified Warehouse Sub-Tabs */}
      <View style={[styles.subTabsRow, { backgroundColor: palette.surfaceMuted }]}>
        {(
          [
            { key: 'lookup', label: 'فحص' },
            { key: 'receiving', label: 'استلام PO' },
            { key: 'transfer', label: 'تحويل' },
            { key: 'expiry', label: 'الصلاحية' },
          ] as Array<{ key: WarehouseSection; label: string }>
        ).map(tab => {
          const active = section === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[
                styles.subTabBtn,
                active && { backgroundColor: palette.surface, borderColor: palette.primary },
              ]}
              onPress={() => setSection(tab.key)}
            >
              <Text
                style={[
                  styles.subTabText,
                  { color: active ? palette.primary : palette.textSecondary },
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {section === 'lookup' && (
        <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
          <View style={styles.searchBarRow}>
            <TextInput
              value={lookupQuery}
              onChangeText={setLookupQuery}
              onSubmitEditing={() => handleLookupCode(lookupQuery)}
              placeholder="ابحث بالاسم أو امسح باركود الصنف / العبوة..."
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                styles.flexInput,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TouchableOpacity
              style={[styles.camTriggerBtn, { backgroundColor: palette.primary }]}
              onPress={() => void handleOpenCamera('lookup')}
            >
              <Text style={styles.camTriggerText}>📷 مسح</Text>
            </TouchableOpacity>
          </View>

          {selectedProduct ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>{selectedProduct.name}</Text>
              <Text style={[styles.metaLine, { color: palette.textSecondary }]}>
                الباركود: {selectedProduct.barcode} • الوحدة: {selectedProduct.unitType || 'piece'} • الحد الأدنى:{' '}
                {selectedProduct.minStock ?? 5}
              </Text>
              <View style={styles.priceBadgeRow}>
                <View style={[styles.badgeBox, { backgroundColor: palette.emeraldSoftBg }]}>
                  <Text style={[styles.badgeLabel, { color: palette.emeraldSoftText }]}>سعر البيع</Text>
                  <Text style={[styles.badgeVal, { color: palette.emeraldSoftText }]}>
                    {formatDzdCents(selectedProduct.sellPriceCents)}
                  </Text>
                </View>
                {selectedProduct.wholesalePriceCents ? (
                  <View style={[styles.badgeBox, { backgroundColor: palette.primarySoftBg }]}>
                    <Text style={[styles.badgeLabel, { color: palette.primarySoftText }]}>سعر الجملة</Text>
                    <Text style={[styles.badgeVal, { color: palette.primarySoftText }]}>
                      {formatDzdCents(selectedProduct.wholesalePriceCents)}
                    </Text>
                  </View>
                ) : null}
              </View>

              {selectedProduct.expirySummary?.activeBatchCount ? (
                <Text style={[styles.metaLine, { color: palette.amberSoftText }]}>
                  أقرب صلاحية: {selectedProduct.expirySummary.nearestExpiry || '—'} (
                  {selectedProduct.expirySummary.activeBatchCount} دفعة سارية)
                </Text>
              ) : null}

              {showStockToUser ? (
                <Text style={[styles.metaLine, { color: palette.text }]}>
                  رصيد المحل: {selectedProduct.shopStock ?? '—'} | المستودع:{' '}
                  {selectedProduct.warehouseStock ?? '—'}
                </Text>
              ) : (
                <Text style={[styles.metaLine, { color: palette.textMuted }]}>
                  إظهار الرصيد الدفتري معطل من إعدادات الإدارة.
                </Text>
              )}

              {Array.isArray(selectedProduct.packTiers) && selectedProduct.packTiers.length > 0 ? (
                <Text style={[styles.metaLine, { color: palette.textSecondary }]}>
                  العبوات:{' '}
                  {selectedProduct.packTiers
                    .map(t => `${t.label || 'عبوة'} ×${t.units} (${t.barcode})`)
                    .join(' • ')}
                </Text>
              ) : null}

              <TouchableOpacity
                style={[styles.primaryActionBtn, { backgroundColor: palette.primary }]}
                onPress={openEditRequestModal}
              >
                <Text style={styles.primaryActionText}>✏️ طلب تعديل سعر بيع أو باركود بديل</Text>
              </TouchableOpacity>
            </View>
          ) : unknownScannedCode ? (
            <View style={[styles.card, { backgroundColor: palette.amberSoftBg, borderColor: palette.border }]}>
              <Text style={[styles.cardTitle, { color: palette.amberSoftText }]}>
                صنف غير مسجل: {unknownScannedCode}
              </Text>
              <TouchableOpacity
                style={[styles.primaryActionBtn, { backgroundColor: palette.primary }]}
                onPress={() => {
                  recordGhostItem({ barcode: unknownScannedCode, notes: 'تم رصده من فحص المستودع' });
                  setUnknownScannedCode(null);
                  void refreshOutboxCount();
                  Alert.alert('تم الحفظ', 'أُرسل الصنف المجهول إلى تبويب المراجعة في الحاسوب.');
                }}
              >
                <Text style={styles.primaryActionText}>👻 حفظ كصنف غير معرف</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {visibleLookupResults.map(item => (
            <TouchableOpacity
              key={String(item.id)}
              style={[styles.listRow, { backgroundColor: palette.surface, borderColor: palette.border }]}
              onPress={() => {
                setSelectedProduct(item);
                setUnknownScannedCode(null);
              }}
            >
              <Text style={[styles.rowTitle, { color: palette.text }]}>{item.name}</Text>
              <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                {item.barcode} • {formatDzdCents(item.sellPriceCents)}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {section === 'receiving' && (
        <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
          <View style={styles.rowBetween}>
            <Text style={[styles.sectionHeading, { color: palette.text }]}>أوامر الشراء المفتوحة</Text>
            <TouchableOpacity
              style={[styles.smallBtn, { backgroundColor: palette.primarySoftBg }]}
              onPress={() => void handleRefreshPurchaseOrders()}
              disabled={isLoadingPos}
            >
              <Text style={[styles.smallBtnText, { color: palette.primarySoftText }]}>
                {isLoadingPos ? 'جاري التحميل...' : '🔄 تحديث'}
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll}>
            <TouchableOpacity
              style={[
                styles.chipBtn,
                { borderColor: selectedPoId === null ? palette.primary : palette.border },
              ]}
              onPress={() => setSelectedPoId(null)}
            >
              <Text style={[styles.chipText, { color: palette.text }]}>استلام مباشر</Text>
            </TouchableOpacity>
            {purchaseOrders.map(po => (
              <TouchableOpacity
                key={po.id}
                style={[
                  styles.chipBtn,
                  { borderColor: selectedPoId === po.id ? palette.primary : palette.border },
                ]}
                onPress={() => setSelectedPoId(po.id)}
              >
                <Text style={[styles.chipText, { color: palette.text }]}>
                  {po.orderNumber} ({po.supplierName || 'مورد'})
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {selectedPo && selectedPo.items.length > 0 ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.cardSubTitle, { color: palette.textSecondary }]}>
                بنود أمر الشراء ({selectedPo.status}):
              </Text>
              {selectedPo.items.slice(0, 12).map((it, idx) => (
                <Text key={`${it.productId ?? it.barcode ?? idx}`} style={[styles.rowSub, { color: palette.text }]}>
                  • {it.productName || it.barcode} — المطلوب: {it.qty} | المستلم: {it.receivedQty ?? 0}
                </Text>
              ))}
            </View>
          ) : null}

          <View style={styles.locationRow}>
            {(['warehouse', 'shop'] as const).map(loc => {
              const active = receivingLocation === loc;
              return (
                <TouchableOpacity
                  key={loc}
                  style={[
                    styles.locBtn,
                    {
                      borderColor: active ? palette.primary : palette.border,
                      backgroundColor: active ? palette.primarySoftBg : palette.surface,
                    },
                  ]}
                  onPress={() => setReceivingLocation(loc)}
                >
                  <Text style={{ color: active ? palette.primarySoftText : palette.text, fontWeight: '700' }}>
                    {loc === 'warehouse' ? '🏬 المستودع' : '🏪 المحل'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.searchBarRow}>
            <TextInput
              value={recvBarcodeInput}
              onChangeText={setRecvBarcodeInput}
              placeholder="باركود الصنف أو الكرتون..."
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                styles.flexInput,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TouchableOpacity
              style={[styles.camTriggerBtn, { backgroundColor: palette.primary }]}
              onPress={() => void handleOpenCamera('receiving')}
            >
              <Text style={styles.camTriggerText}>📷 مسح</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.qtyRow}>
            <TextInput
              value={recvQtyInput}
              onChangeText={setRecvQtyInput}
              keyboardType="decimal-pad"
              placeholder="الكمية (وحدات)"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                styles.qtyInput,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TextInput
              value={recvBatchInput}
              onChangeText={setRecvBatchInput}
              placeholder="رقم الدفعة (اختياري)"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                styles.flexInput,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
          </View>

          <FefoDatePicker value={recvExpiryInput} onChange={setRecvExpiryInput} />

          <TouchableOpacity
            style={[styles.secondaryActionBtn, { borderColor: palette.primary }]}
            onPress={() => handleAddReceivingCode(recvBarcodeInput)}
          >
            <Text style={{ color: palette.primary, fontWeight: '700' }}>+ إضافة السطر بالوحدات الأساسية</Text>
          </TouchableOpacity>

          {receivingLines.map((line, index) => (
            <View
              key={`${line.barcode}-${index}`}
              style={[styles.listRow, { backgroundColor: palette.surface, borderColor: palette.border }]}
            >
              <Text style={[styles.rowTitle, { color: palette.text }]}>
                {line.productName || line.barcode} — {line.baseUnitsQty} وحدة
              </Text>
              <Text style={[styles.rowSub, { color: palette.textMuted }]}>
                الموقع: {line.location === 'warehouse' ? 'المستودع' : 'المحل'}
                {line.batchNumber ? ` • دفعة: ${line.batchNumber}` : ''}
                {line.expiryDate ? ` • صلاحية: ${line.expiryDate}` : ''}
              </Text>
            </View>
          ))}

          <TextInput
            value={recvNotesInput}
            onChangeText={setRecvNotesInput}
            placeholder="ملاحظات الاستلام..."
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
            ]}
          />

          <TouchableOpacity
            style={[styles.primaryActionBtn, { backgroundColor: palette.emerald }]}
            onPress={() => void handleSubmitReceiving()}
          >
            <Text style={styles.primaryActionText}>📤 إرسال مسودة الاستلام ({receivingLines.length})</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {section === 'transfer' && (
        <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
          <View style={styles.locationRow}>
            <TouchableOpacity
              style={[
                styles.locBtn,
                {
                  borderColor: transferDirection === 'warehouse_to_shop' ? palette.primary : palette.border,
                  backgroundColor:
                    transferDirection === 'warehouse_to_shop' ? palette.primarySoftBg : palette.surface,
                },
              ]}
              onPress={() => setTransferDirection('warehouse_to_shop')}
            >
              <Text style={{ color: palette.text, fontWeight: '700' }}>🏬 المستودع ⇐ 🏪 المحل</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[
                styles.locBtn,
                {
                  borderColor: transferDirection === 'shop_to_warehouse' ? palette.primary : palette.border,
                  backgroundColor:
                    transferDirection === 'shop_to_warehouse' ? palette.primarySoftBg : palette.surface,
                },
              ]}
              onPress={() => setTransferDirection('shop_to_warehouse')}
            >
              <Text style={{ color: palette.text, fontWeight: '700' }}>🏪 المحل ⇐ 🏬 المستودع</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.searchBarRow}>
            <TextInput
              value={trfBarcodeInput}
              onChangeText={setTrfBarcodeInput}
              onSubmitEditing={() => handlePickTransferCode(trfBarcodeInput)}
              placeholder="باركود الصنف أو الكرتون..."
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                styles.flexInput,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TouchableOpacity
              style={[styles.camTriggerBtn, { backgroundColor: palette.primary }]}
              onPress={() => void handleOpenCamera('transfer')}
            >
              <Text style={styles.camTriggerText}>📷 مسح</Text>
            </TouchableOpacity>
          </View>

          {trfProduct ? (
            <View style={[styles.card, { backgroundColor: palette.surface, borderColor: palette.border }]}>
              <Text style={[styles.rowTitle, { color: palette.text }]}>{trfProduct.name}</Text>
              <View style={styles.qtyRow}>
                <TouchableOpacity
                  style={[styles.smallBtn, { backgroundColor: palette.primarySoftBg }]}
                  onPress={() => setTrfQtyInput(String((parseManualQuantity(trfQtyInput, 0) ?? 0) + 1))}
                >
                  <Text style={{ color: palette.primarySoftText, fontWeight: '700' }}>+1 وحدة</Text>
                </TouchableOpacity>
                {trfProduct.unitsPerPack && trfProduct.unitsPerPack > 1 ? (
                  <TouchableOpacity
                    style={[styles.smallBtn, { backgroundColor: palette.primarySoftBg }]}
                    onPress={() =>
                      setTrfQtyInput(
                        String((parseManualQuantity(trfQtyInput, 0) ?? 0) + (trfProduct.unitsPerPack || 1))
                      )
                    }
                  >
                    <Text style={{ color: palette.primarySoftText, fontWeight: '700' }}>
                      +1 كرتون ({trfProduct.unitsPerPack})
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          ) : null}

          <TextInput
            value={trfQtyInput}
            onChangeText={setTrfQtyInput}
            keyboardType="decimal-pad"
            placeholder="الكمية المحولة بالوحدات الأساسية"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
            ]}
          />
          <TextInput
            value={trfBatchInput}
            onChangeText={setTrfBatchInput}
            placeholder="رقم الدفعة (اختياري — وإلا يُطبّق FEFO تلقائياً)"
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
            ]}
          />
          <TextInput
            value={trfNotesInput}
            onChangeText={setTrfNotesInput}
            placeholder="سبب أو ملاحظة التحويل..."
            placeholderTextColor={palette.textMuted}
            style={[
              styles.input,
              { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
            ]}
          />

          <TouchableOpacity
            style={[styles.primaryActionBtn, { backgroundColor: palette.primary }]}
            onPress={() => void handleSubmitTransfer()}
          >
            <Text style={styles.primaryActionText}>🔁 إرسال طلب التحويل للمدير</Text>
          </TouchableOpacity>
        </ScrollView>
      )}

      {section === 'expiry' && (
        <View style={styles.flexOne}>
          <View style={[styles.radarFilters, { borderBottomColor: palette.border }]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.sectionHeading, { color: palette.text }]}>رادار الصلاحية FEFO</Text>
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: palette.primarySoftBg }]}
                onPress={() => void handleRefreshExpiring()}
                disabled={isLoadingExpiry}
              >
                <Text style={[styles.smallBtnText, { color: palette.primarySoftText }]}>
                  {isLoadingExpiry ? 'جاري التحديث...' : '🔄 تحديث'}
                </Text>
              </TouchableOpacity>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {EXPIRY_HORIZONS.map(h => {
                const active = expiryHorizonDays === h.days;
                return (
                  <TouchableOpacity
                    key={h.label}
                    style={[
                      styles.chipBtn,
                      {
                        borderColor: active ? palette.primary : palette.border,
                        backgroundColor: active ? palette.primarySoftBg : palette.surface,
                      },
                    ]}
                    onPress={() => setExpiryHorizonDays(h.days)}
                  >
                    <Text style={{ color: active ? palette.primarySoftText : palette.text, fontWeight: '700', fontSize: 12 }}>
                      {h.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <View style={styles.locationRow}>
              {(
                [
                  { k: 'all', label: 'الكل' },
                  { k: 'shop', label: 'المحل' },
                  { k: 'warehouse', label: 'المستودع' },
                ] as const
              ).map(loc => {
                const active = expiryLocation === loc.k;
                return (
                  <TouchableOpacity
                    key={loc.k}
                    style={[
                      styles.locBtn,
                      {
                        borderColor: active ? palette.primary : palette.border,
                        backgroundColor: active ? palette.primarySoftBg : palette.surface,
                      },
                    ]}
                    onPress={() => setExpiryLocation(loc.k)}
                  >
                    <Text style={{ color: active ? palette.primarySoftText : palette.text, fontWeight: '700', fontSize: 12 }}>
                      {loc.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          <FlatList
            data={filteredExpiringBatches}
            keyExtractor={item => String(item.id)}
            contentContainerStyle={styles.scrollBody}
            ListEmptyComponent={
              <Text style={[styles.emptyText, { color: palette.textMuted }]}>
                لا توجد دفعات ضمن هذا النطاق. اضغط «🔄 تحديث» لجلب الدفعات من الخادم.
              </Text>
            }
            renderItem={({ item }) => {
              const urgency = classifyExpiryUrgency(item.expiryDate);
              const badgeColor =
                urgency === 'expired'
                  ? palette.dangerSoftBg
                  : urgency === 'critical'
                    ? palette.amberSoftBg
                    : palette.primarySoftBg;
              const badgeTextColor =
                urgency === 'expired'
                  ? palette.dangerSoftText
                  : urgency === 'critical'
                    ? palette.amberSoftText
                    : palette.primarySoftText;

              return (
                <View style={[styles.listRow, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.rowTitle, { color: palette.text }]}>
                      {item.productName || item.barcode || `#${item.productId}`}
                    </Text>
                    <View style={[styles.urgencyPill, { backgroundColor: badgeColor }]}>
                      <Text style={{ color: badgeTextColor, fontSize: 11, fontWeight: '700' }}>
                        {item.expiryDate}
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.rowSub, { color: palette.textSecondary }]}>
                    الدفعة: {item.batchNumber || '—'} • الكمية: {(item.quantityCents / 100).toFixed(2)} •{' '}
                    {item.location === 'warehouse' ? 'المستودع' : 'المحل'}
                  </Text>
                </View>
              );
            }}
          />
        </View>
      )}

      {/* Camera Modal shared cleanly across Warehouse sub-tabs via useActiveCamera */}
      <Modal
        visible={cameraModalOpen}
        animationType="slide"
        onRequestClose={() => setCameraModalOpen(false)}
      >
        <View style={styles.cameraModal}>
          {cameraActive && (
            <CameraView
              facing="back"
              enableTorch={torchEnabled}
              onBarcodeScanned={({ data }) => {
                const code = (data || '').trim();
                const now = Date.now();
                if (!code || (code === lastScanRef.current.code && now - lastScanRef.current.at < 1500)) {
                  return;
                }
                lastScanRef.current = { code, at: now };
                setCameraModalOpen(false);
                if (cameraPurpose === 'lookup') {
                  setLookupQuery(code);
                  handleLookupCode(code);
                } else if (cameraPurpose === 'receiving') {
                  setRecvBarcodeInput(code);
                  handleAddReceivingCode(code);
                } else {
                  handlePickTransferCode(code);
                }
              }}
              style={StyleSheet.absoluteFill}
            />
          )}
          <View style={styles.cameraOverlay}>
            <TouchableOpacity
              style={styles.cameraActionBtn}
              onPress={() => setTorchEnabled(v => !v)}
            >
              <Text style={styles.cameraActionText}>{torchEnabled ? '🔦 إطفاء الفلاش' : '🔦 تشغيل الفلاش'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.cameraActionBtn, { backgroundColor: '#dc2626' }]}
              onPress={() => setCameraModalOpen(false)}
            >
              <Text style={styles.cameraActionText}>إغلاق الكاميرا</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Product Edit Request Modal */}
      <Modal
        visible={editModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setEditModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>
              طلب تعديل سعر / باركود: {selectedProduct?.name}
            </Text>
            <TextInput
              value={editSellPrice}
              onChangeText={setEditSellPrice}
              keyboardType="numeric"
              placeholder="سعر البيع المقترح (د.ج)"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TextInput
              value={editWholesalePrice}
              onChangeText={setEditWholesalePrice}
              keyboardType="numeric"
              placeholder="سعر الجملة المقترح (اختياري)"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TextInput
              value={editAltBarcode}
              onChangeText={setEditAltBarcode}
              placeholder="إضافة باركود بديل (اختياري)"
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <TextInput
              value={editNotes}
              onChangeText={setEditNotes}
              placeholder="ملاحظة للمدير..."
              placeholderTextColor={palette.textMuted}
              style={[
                styles.input,
                { color: palette.text, borderColor: palette.inputBorder, backgroundColor: palette.inputBg },
              ]}
            />
            <View style={styles.rowBetween}>
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: palette.surfaceMuted }]}
                onPress={() => setEditModalOpen(false)}
              >
                <Text style={{ color: palette.text, fontWeight: '700' }}>إلغاء</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: palette.primary }]}
                onPress={() => void handleSubmitEditRequest()}
              >
                <Text style={{ color: '#fff', fontWeight: '700' }}>إرسال الطلب</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flexOne: { flex: 1 },
  flexInput: { flex: 1 },
  headerRow: {
    flexDirection: RTL_ROW,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  title: { fontSize: 18, fontWeight: '800', textAlign: 'right' },
  subtitle: { fontSize: 12, textAlign: 'right', marginTop: 2 },
  syncBtn: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10 },
  syncBtnText: { color: '#fff', fontWeight: '700', fontSize: 12 },
  subTabsRow: {
    flexDirection: RTL_ROW,
    margin: 12,
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  subTabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  subTabText: { fontSize: 12, fontWeight: '700' },
  scrollBody: { paddingHorizontal: 14, paddingBottom: 32, gap: 10 },
  searchBarRow: { flexDirection: RTL_ROW, gap: 8, alignItems: 'center' },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    textAlign: 'right',
  },
  qtyInput: { width: 125, textAlign: 'center' },
  qtyRow: { flexDirection: RTL_ROW, gap: 8, alignItems: 'center' },
  camTriggerBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 10 },
  camTriggerText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  card: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '800', textAlign: 'right' },
  cardSubTitle: { fontSize: 13, fontWeight: '700', textAlign: 'right' },
  metaLine: { fontSize: 12, textAlign: 'right', lineHeight: 18 },
  priceBadgeRow: { flexDirection: RTL_ROW, gap: 8 },
  badgeBox: { flex: 1, borderRadius: 10, padding: 8, alignItems: 'center' },
  badgeLabel: { fontSize: 11, fontWeight: '600' },
  badgeVal: { fontSize: 15, fontWeight: '800', marginTop: 2 },
  primaryActionBtn: { borderRadius: 10, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  primaryActionText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  secondaryActionBtn: {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  listRow: { borderWidth: 1, borderRadius: 10, padding: 10, gap: 4 },
  rowTitle: { fontSize: 14, fontWeight: '700', textAlign: 'right' },
  rowSub: { fontSize: 12, textAlign: 'right' },
  rowBetween: { flexDirection: RTL_ROW, justifyContent: 'space-between', alignItems: 'center' },
  sectionHeading: { fontSize: 14, fontWeight: '800' },
  smallBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 },
  smallBtnText: { fontSize: 12, fontWeight: '700' },
  chipsScroll: { maxHeight: 44 },
  chipBtn: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginHorizontal: 4,
  },
  chipText: { fontSize: 12, fontWeight: '700' },
  locationRow: { flexDirection: RTL_ROW, gap: 8 },
  locBtn: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 9, alignItems: 'center' },
  radarFilters: { paddingHorizontal: 14, paddingBottom: 10, borderBottomWidth: 1, gap: 8 },
  urgencyPill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999 },
  emptyText: { textAlign: 'center', marginTop: 24, fontSize: 13 },
  cameraModal: { flex: 1, backgroundColor: '#000', justifyContent: 'flex-end' },
  cameraOverlay: {
    flexDirection: RTL_ROW,
    justifyContent: 'space-around',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  cameraActionBtn: {
    backgroundColor: '#4f46e5',
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 10,
  },
  cameraActionText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: { borderWidth: 1, borderRadius: 14, padding: 16, gap: 10 },
});
