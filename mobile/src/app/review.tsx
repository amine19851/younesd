import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { getOutboxStats } from '@/db';
import { useAppPalette } from '@/hooks/useAppPalette';
import { useNetworkStatusStore } from '@/services/networkMonitor';
import {
  fetchMobileSubmissions,
  pushUnsyncedItems,
  type MobileSubmissionsResult,
} from '@/services/syncService';
import { useCatalogStore } from '@/store/catalogStore';
import {
  useInventoryStore,
  type GhostItemRecord,
  type ScannedItem,
} from '@/store/inventoryStore';
import { showMobileToast, useOutboxUiStore } from '@/store/outboxUiStore';
import { useSettingsStore } from '@/store/settingsStore';
import { CatalogSyncProgressBanner } from '@/components/CatalogSyncProgressBanner';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  BottomSheet,
  EmptyState,
  StatusBadge,
} from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { playScanFeedbackSound } from '@/utils/scanSound';
import { formatDzdCents, parseManualQuantity } from '@/utils/money';
import { RTL_ALIGN, RTL_ROW } from '@/utils/rtl';

type ReviewTab = 'all' | 'unsynced' | 'synced' | 'ghosts' | 'office';

interface OfficeTimelineItem {
  key: string;
  kindLabel: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  statusTone: 'emerald' | 'danger' | 'amber' | 'sky' | 'neutral';
  refLabel?: string | null;
  notes?: string | null;
  createdAt: number;
}

export default function ReviewScreen() {
  const palette = useAppPalette();

  // Atomic Zustand selectors
  const scannedItems = useInventoryStore(s => s.scannedItems);
  const sessions = useInventoryStore(s => s.sessions);
  const activeSessionId = useInventoryStore(s => s.activeSessionId);
  const ghostItems = useInventoryStore(s => s.ghostItems);
  const submitActiveSession = useInventoryStore(s => s.submitActiveSession);
  const clearSyncedItems = useInventoryStore(s => s.clearSyncedItems);
  const updateQuantity = useInventoryStore(s => s.updateQuantity);
  const setQuantityExact = useInventoryStore(s => s.setQuantityExact);
  const removeItem = useInventoryStore(s => s.removeItem);
  const retryDeadLetterItem = useInventoryStore(s => s.retryDeadLetterItem);

  const serverUrl = useSettingsStore(s => s.serverUrl);
  const apiToken = useSettingsStore(s => s.apiToken);
  const deviceId = useSettingsStore(s => s.deviceId);
  const scaleConfig = useSettingsStore(s => s.scaleConfig);
  const authError = useSettingsStore(s => s.authError);
  const ensureUniqueDeviceId = useSettingsStore(s => s.ensureUniqueDeviceId);
  const isConfigured = Boolean(serverUrl && apiToken);

  const isOnline = useNetworkStatusStore(s => s.isConnected && s.isInternetReachable !== false);
  const outboxRevision = useOutboxUiStore(s => s.outboxRevision);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);

  useEffect(() => {
    let active = true;
    void getOutboxStats()
      .then(stats => {
        if (active) setPendingOutboxCount(stats?.pending ?? 0);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [outboxRevision, scannedItems.length, ghostItems.length]);

  const findProduct = useCatalogStore(s => s.findProduct);
  const findProductAsync = useCatalogStore(s => s.findProductAsync);
  const pullCatalog = useCatalogStore(s => s.pullCatalog);
  const isCatalogLoading = useCatalogStore(s => s.isLoading);
  const syncCursorSince = useCatalogStore(s => s.syncCursorSince);
  const lastUpdated = useCatalogStore(s => s.lastUpdated);
  const catalogProductCount = useCatalogStore(s => s.catalogProductCount);
  const catalogBarcodeCount = useCatalogStore(s => s.catalogBarcodeCount);

  const hasCachedCatalog = Boolean(syncCursorSince) && catalogBarcodeCount > 0;
  const currency = scaleConfig?.currency || 'DZD';

  const [isPushing, setIsPushing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<ReviewTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSessionFilter, setSelectedSessionFilter] = useState<string>('all');
  const [editingItem, setEditingItem] = useState<ScannedItem | null>(null);
  const [editingQtyText, setEditingQtyText] = useState('');
  const [submissions, setSubmissions] = useState<MobileSubmissionsResult | null>(null);
  const [isLoadingSubmissions, setIsLoadingSubmissions] = useState(false);
  const [isRefreshingPull, setIsRefreshingPull] = useState(false);
  const [sqliteProductsByBarcode, setSqliteProductsByBarcode] = useState<
    Record<string, import('../store/catalogStore').CatalogProduct>
  >({});

  // Hydrate catalog product details from SQLite for scanned items outside the 5,000-item hot RAM slice
  useEffect(() => {
    let active = true;
    const missingBarcodes = Array.from(
      new Set(
        scannedItems
          .map(i => i.barcode?.trim())
          .filter(
            (bc): bc is string =>
              Boolean(bc) && !findProduct(bc) && !sqliteProductsByBarcode[bc]
          )
      )
    ).slice(0, 60);
    if (missingBarcodes.length === 0) return;
    void Promise.all(
      missingBarcodes.map(async bc => [bc, await findProductAsync(bc).catch(() => undefined)] as const)
    ).then(entries => {
      if (!active) return;
      const found: Record<string, import('../store/catalogStore').CatalogProduct> = {};
      for (const [bc, prod] of entries) {
        if (prod) found[bc] = prod;
      }
      if (Object.keys(found).length > 0) {
        setSqliteProductsByBarcode(prev => ({ ...prev, ...found }));
      }
    });
    return () => {
      active = false;
    };
  }, [scannedItems, findProduct, findProductAsync, sqliteProductsByBarcode]);

  const refreshOfficeSubmissions = useCallback(async () => {
    if (!isConfigured) return;
    setIsLoadingSubmissions(true);
    try {
      const res = await fetchMobileSubmissions(40);
      if (res.ok) {
        setSubmissions(res);
      }
    } finally {
      setIsLoadingSubmissions(false);
    }
  }, [isConfigured]);

  const handlePullRefresh = useCallback(async () => {
    if (!isConfigured || !isOnline) {
      showMobileToast({ message: 'لا يوجد اتصال بالخادم حالياً للتحديث.', tone: 'warning' });
      return;
    }
    setIsRefreshingPull(true);
    try {
      await refreshOfficeSubmissions();
    } finally {
      setIsRefreshingPull(false);
    }
  }, [isConfigured, isOnline, refreshOfficeSubmissions]);

  useFocusEffect(
    useCallback(() => {
      if (!isConfigured || !isOnline) return;
      let active = true;
      void fetchMobileSubmissions(40)
        .then(res => {
          if (active && res.ok) {
            setSubmissions(res);
          }
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }, [isConfigured, isOnline])
  );

  const countStatusByEventId = useMemo(() => {
    const map = new Map<string, 'pending' | 'approved' | 'rejected'>();
    for (const row of submissions?.counts ?? []) {
      if (row.event_id && !map.has(row.event_id)) {
        map.set(row.event_id, row.status);
      }
    }
    return map;
  }, [submissions]);

  const countStatusByKey = useMemo(() => {
    const map = new Map<string, 'pending' | 'approved' | 'rejected'>();
    for (const row of submissions?.counts ?? []) {
      const key = `${row.barcode}::${row.location}`;
      if (!map.has(key)) {
        map.set(key, row.status);
      }
    }
    return map;
  }, [submissions]);

  const ghostStatusByBarcode = useMemo(() => {
    const map = new Map<string, 'pending' | 'resolved' | 'dismissed'>();
    for (const row of submissions?.ghosts ?? []) {
      if (!map.has(row.barcode)) {
        map.set(row.barcode, row.status);
      }
    }
    return map;
  }, [submissions]);

  const officeTimeline = useMemo<OfficeTimelineItem[]>(() => {
    if (!submissions) return [];
    const items: OfficeTimelineItem[] = [];

    for (const r of submissions.receipts) {
      items.push({
        key: `receipt-${r.id}`,
        kindLabel: 'استلام بضاعة',
        title: r.po_id ? `أمر شراء #${r.po_id}` : `استلام #${r.id}`,
        subtitle: r.location === 'warehouse' ? 'المستودع' : 'المحل',
        statusLabel:
          r.status === 'approved'
            ? 'معتمد ✅'
            : r.status === 'rejected'
              ? 'مرفوض ❌'
              : 'بانتظار المكتب',
        statusTone:
          r.status === 'approved' ? 'emerald' : r.status === 'rejected' ? 'danger' : 'sky',
        refLabel: r.resulting_document_id ? `سند #${r.resulting_document_id}` : null,
        notes: r.notes,
        createdAt: r.created_at || 0,
      });
    }

    for (const t of submissions.transfers) {
      items.push({
        key: `transfer-${t.id}`,
        kindLabel: 'تحويل مخزون',
        title: `باركود ${t.barcode} (×${t.requested_quantity})`,
        subtitle: `${t.from_location === 'warehouse' ? 'المستودع' : 'المحل'} ← ${t.to_location === 'warehouse' ? 'المستودع' : 'المحل'}`,
        statusLabel:
          t.status === 'approved'
            ? 'معتمد ✅'
            : t.status === 'rejected'
              ? 'مرفوض ❌'
              : 'بانتظار المكتب',
        statusTone:
          t.status === 'approved' ? 'emerald' : t.status === 'rejected' ? 'danger' : 'sky',
        refLabel: t.resulting_ledger_ref ? `مرجع ${t.resulting_ledger_ref}` : null,
        notes: t.notes,
        createdAt: t.created_at || 0,
      });
    }

    for (const e of submissions.productEdits) {
      const details: string[] = [];
      if (typeof e.proposed_sell_price_cents === 'number') {
        details.push(`سعر مقترح: ${formatDzdCents(e.proposed_sell_price_cents, currency)}`);
      }
      if (e.proposed_additional_barcode) {
        details.push(`باركود إضافي: ${e.proposed_additional_barcode}`);
      }
      items.push({
        key: `edit-${e.id}`,
        kindLabel: 'تعديل صنف',
        title: `باركود ${e.barcode}`,
        subtitle: details.join(' • ') || 'اقتراح تحديث بطاقة الصنف',
        statusLabel:
          e.status === 'approved'
            ? 'معتمد ✅'
            : e.status === 'rejected'
              ? 'مرفوض ❌'
              : 'بانتظار المكتب',
        statusTone:
          e.status === 'approved' ? 'emerald' : e.status === 'rejected' ? 'danger' : 'sky',
        notes: e.notes,
        createdAt: e.created_at || 0,
      });
    }

    for (const o of submissions.ocrDrafts) {
      items.push({
        key: `ocr-${o.id}`,
        kindLabel: 'فاتورة OCR',
        title: o.supplier_name || `مسودة فاتورة #${o.id}`,
        subtitle: `${o.product_count} صنف مستخرج`,
        statusLabel:
          o.status === 'imported'
            ? 'تم استيرادها ✅'
            : o.status === 'dismissed'
              ? 'مُغلقة'
              : 'بانتظار المكتب',
        statusTone:
          o.status === 'imported' ? 'emerald' : o.status === 'dismissed' ? 'neutral' : 'sky',
        createdAt: o.created_at || 0,
      });
    }

    return items.sort((a, b) => b.createdAt - a.createdAt);
  }, [currency, submissions]);

  const unsyncedItems = useMemo(() => scannedItems.filter(i => !i.isSynced), [scannedItems]);
  const syncedItems = useMemo(() => scannedItems.filter(i => i.isSynced), [scannedItems]);
  const pendingGhostItems = useMemo(
    () => ghostItems.filter(g => g.status === 'pending'),
    [ghostItems]
  );

  const activeSession = useMemo(
    () => (activeSessionId ? (sessions.find(s => s.id === activeSessionId) ?? null) : null),
    [activeSessionId, sessions]
  );
  const sessionItemCount = useMemo(
    () =>
      activeSession ? scannedItems.filter(i => i.sessionId === activeSession.id).length : 0,
    [activeSession, scannedItems]
  );

  const displayedItems = useMemo(() => {
    let base =
      activeFilter === 'unsynced'
        ? unsyncedItems
        : activeFilter === 'synced'
          ? syncedItems
          : scannedItems;
    if (selectedSessionFilter !== 'all') {
      base =
        selectedSessionFilter === 'free'
          ? base.filter(i => !i.sessionId)
          : base.filter(i => i.sessionId === selectedSessionFilter);
    }
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return base;
    return base.filter(item => {
      const prod = findProduct(item.barcode) ?? sqliteProductsByBarcode[item.barcode];
      return (
        item.barcode.toLowerCase().includes(needle) ||
        (prod?.name ? prod.name.toLowerCase().includes(needle) : false)
      );
    });
  }, [
    activeFilter,
    findProduct,
    scannedItems,
    searchQuery,
    selectedSessionFilter,
    sqliteProductsByBarcode,
    syncedItems,
    unsyncedItems,
  ]);

  const totalPendingToPush = Math.max(
    unsyncedItems.length + pendingGhostItems.length,
    pendingOutboxCount
  );

  const handleSync = async () => {
    if (!isConfigured) {
      showMobileToast({ message: 'يرجى ربط الخادم في تبويب الإعدادات أولاً.', tone: 'warning' });
      return;
    }
    if (isPushing) return;
    setIsPushing(true);
    const res = await pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true });
    setIsPushing(false);
    if (res.ok) {
      void refreshOfficeSubmissions();
      playScanFeedbackSound('checkout');
      triggerHaptic('success');
      showMobileToast({
        message:
          res.syncedCount > 0
            ? `تمت مزامنة ${res.syncedCount} عنصر مع الحاسوب بنجاح`
            : 'كل القراءات والجلسات متزامنة مع الحاسوب',
        tone: 'success',
      });
    } else {
      playScanFeedbackSound('error');
      triggerHaptic('error');
      showMobileToast({
        message: res.error || 'تعذر إرسال البيانات — تبقى محفوظة محلياً',
        tone: 'danger',
      });
    }
  };

  const handleSubmitAndSyncSession = () => {
    if (!activeSession) return;
    Alert.alert(
      'إرسال وإنهاء الجلسة',
      `هل تريد إغلاق جلسة "${activeSession.name}" (${activeSession.location === 'warehouse' ? 'المستودع' : 'المحل'}) وإرسال ${sessionItemCount} صنف للمراجعة على الحاسوب؟`,
      [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: 'إرسال وإنهاء',
          onPress: async () => {
            const submitted = submitActiveSession();
            if (!submitted) return;
            if (!isConfigured) {
              showMobileToast({
                message: 'تم إنهاء الجلسة محلياً — ستُرفع فور ربط الخادم',
                tone: 'warning',
              });
              return;
            }
            setIsPushing(true);
            const res = await pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true });
            setIsPushing(false);
            if (res.ok) {
              void refreshOfficeSubmissions();
              playScanFeedbackSound('checkout');
              triggerHaptic('success');
              showMobileToast({
                message: `أُرسلت جلسة "${submitted.name}" بنجاح إلى المكتب`,
                tone: 'success',
              });
            } else {
              playScanFeedbackSound('error');
              triggerHaptic('error');
              showMobileToast({
                message: `أُغلقت محلياً لكن تعذرت المزامنة: ${res.error || 'خطأ شبكة'}`,
                tone: 'warning',
              });
            }
          },
        },
      ]
    );
  };

  const handlePullCatalog = async (fullSync = false) => {
    if (!serverUrl || !apiToken) {
      showMobileToast({ message: 'يرجى إعداد الخادم والرمز في الإعدادات أولاً.', tone: 'warning' });
      return;
    }
    const res = await pullCatalog(serverUrl, apiToken, deviceId || ensureUniqueDeviceId(), {
      fullSync,
    });
    if (res.success) {
      playScanFeedbackSound('success');
      triggerHaptic('success');
      const mode = useCatalogStore.getState().lastSyncMode;
      showMobileToast({
        message:
          mode === 'delta'
            ? res.count > 0
              ? `تم تحديث ${res.count} صنف عبر المزامنة السريعة`
              : 'الكتالوج محدّث بالفعل'
            : `تم سحب وتحديث ${res.count} صنف بالكامل للعمل أوفلاين`,
        tone: 'success',
      });
    } else {
      playScanFeedbackSound('error');
      triggerHaptic('error');
      showMobileToast({ message: res.error || 'فشل سحب الكتالوج', tone: 'danger' });
    }
  };

  const confirmDelete = useCallback(
    (item: ScannedItem) => {
      Alert.alert('تأكيد الحذف', `هل تريد حذف قراءة الباركود (${item.barcode})؟`, [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: 'حذف',
          style: 'destructive',
          onPress: () => {
            removeItem(item.id);
            playScanFeedbackSound('warning');
            triggerHaptic('warning');
            showMobileToast({ message: 'تم حذف السطر من قائمة الجرد', tone: 'info' });
          },
        },
      ]);
    },
    [removeItem]
  );

  const handleDecrement = useCallback(
    (item: ScannedItem) => {
      const step = Number.isInteger(item.quantity) ? 1 : 0.1;
      const next = Number((item.quantity - step).toFixed(3));
      if (next <= 0) {
        confirmDelete(item);
        return;
      }
      triggerHaptic('light');
      updateQuantity(item.id, next);
    },
    [confirmDelete, updateQuantity]
  );

  const openEditSheet = useCallback((item: ScannedItem) => {
    setEditingItem(item);
    setEditingQtyText(String(item.quantity));
  }, []);

  const submitEditQty = () => {
    if (!editingItem) return;
    const parsed = parseManualQuantity(editingQtyText, editingItem.quantity);
    if (parsed === null) {
      showMobileToast({ message: 'أدخل رقماً صحيحاً أو عشرياً موجباً.', tone: 'danger' });
      return;
    }
    setQuantityExact(editingItem.id, parsed);
    triggerHaptic('success');
    setEditingItem(null);
  };

  const renderScannedItem = useCallback(
    ({ item }: { item: ScannedItem }) => {
      const catalogItem = findProduct(item.barcode) ?? sqliteProductsByBarcode[item.barcode];
      const prodName = catalogItem?.name || 'صنف غير مدرج بالكتالوج';
      const priceText =
        catalogItem?.sellPriceCents !== undefined && Number.isFinite(catalogItem.sellPriceCents)
          ? formatDzdCents(catalogItem.sellPriceCents, currency)
          : null;

      const officeStatus = item.isSynced
        ? (countStatusByEventId.get(item.id) ??
          countStatusByKey.get(`${item.barcode}::${item.location ?? 'shop'}`))
        : undefined;
      const syncStatusLabel = item.deadLetterReason
        ? 'معزول'
        : !item.isSynced
          ? 'معلق'
          : officeStatus === 'approved'
            ? 'معتمد ✅'
            : officeStatus === 'rejected'
              ? 'مرفوض ❌'
              : officeStatus === 'pending'
                ? 'بانتظار المكتب'
                : 'متزامن';
      const syncStatusTone = item.deadLetterReason
        ? 'danger'
        : !item.isSynced
          ? 'amber'
          : officeStatus === 'approved'
            ? 'emerald'
            : officeStatus === 'rejected'
              ? 'danger'
              : officeStatus === 'pending'
                ? 'sky'
                : 'emerald';

      return (
        <AppCard
          accentColor={
            syncStatusTone === 'danger'
              ? palette.danger
              : syncStatusTone === 'amber'
                ? palette.amber
                : syncStatusTone === 'sky'
                  ? palette.sky
                  : palette.emerald
          }
          style={styles.itemCard}
        >
          <View style={[styles.itemTop, { flexDirection: RTL_ROW }]}>
            <View style={[styles.itemDetails, { alignItems: RTL_ALIGN }]}>
              <AppText variant="bodyBold" numberOfLines={1}>
                {prodName}
              </AppText>
              <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
                <AppText variant="mono" tone="muted">
                  {item.barcode}
                </AppText>
                <StatusBadge
                  label={item.location === 'warehouse' ? 'المستودع' : 'المحل'}
                  tone={item.location === 'warehouse' ? 'sky' : 'neutral'}
                />
                {item.packLabel ? <StatusBadge label={item.packLabel} tone="primary" /> : null}
                {priceText ? <StatusBadge label={priceText} tone="emerald" /> : null}
                <StatusBadge label={syncStatusLabel} tone={syncStatusTone} />
              </View>
            </View>
          </View>

          {item.deadLetterReason ? (
            <View
              style={[
                styles.deadLetterRow,
                {
                  flexDirection: RTL_ROW,
                  backgroundColor: palette.dangerSoftBg,
                  borderColor: palette.dangerSoftBorder,
                },
              ]}
            >
              <AppText
                variant="caption"
                style={{ flex: 1, color: palette.dangerSoftText }}
                numberOfLines={2}
              >
                {item.deadLetterReason}
              </AppText>
              <AppButton
                label="إعادة المحاولة"
                variant="soft"
                compact
                onPress={() => retryDeadLetterItem(item.id)}
              />
            </View>
          ) : null}

          {/* Ergonomic >=44dp Stepper Row with separated Delete button */}
          <View style={[styles.controlsBar, { flexDirection: RTL_ROW, borderTopColor: palette.border }]}>
            <View style={[styles.stepperGroup, { flexDirection: RTL_ROW }]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="زيادة الكمية"
                onPress={() => {
                  triggerHaptic('light');
                  updateQuantity(item.id, item.quantity + 1);
                }}
                style={[
                  styles.stepBtn,
                  { backgroundColor: palette.primarySoftBg, borderColor: palette.primarySoftBorder },
                ]}
              >
                <AppIcon name="add" size={20} color={palette.primary} />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="تعديل الكمية يدوياً"
                onPress={() => openEditSheet(item)}
                style={[
                  styles.qtyReadout,
                  { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                ]}
              >
                <AppText variant="section" tone="primary" tabularNums align="center">
                  {item.quantity}
                </AppText>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="إنقاص الكمية"
                onPress={() => handleDecrement(item)}
                style={[
                  styles.stepBtn,
                  { backgroundColor: palette.surfaceMuted, borderColor: palette.borderStrong },
                ]}
              >
                <AppIcon name="remove" size={20} color={palette.text} />
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="حذف السطر"
              onPress={() => confirmDelete(item)}
              style={[
                styles.deleteBtn,
                { backgroundColor: palette.dangerSoftBg, borderColor: palette.dangerSoftBorder },
              ]}
            >
              <AppIcon name="delete" size={19} color={palette.danger} />
            </Pressable>
          </View>
        </AppCard>
      );
    },
    [
      confirmDelete,
      countStatusByEventId,
      countStatusByKey,
      currency,
      findProduct,
      handleDecrement,
      openEditSheet,
      palette,
      retryDeadLetterItem,
      sqliteProductsByBarcode,
      updateQuantity,
    ]
  );

  const renderGhostItem = useCallback(
    ({ item }: { item: GhostItemRecord }) => {
      const officeGhostStatus =
        item.status !== 'pending' ? ghostStatusByBarcode.get(item.barcode) : undefined;
      const ghostBadgeLabel =
        item.status === 'pending'
          ? 'بانتظار الرفع'
          : officeGhostStatus === 'resolved'
            ? 'تمت الإضافة ✅'
            : officeGhostStatus === 'dismissed'
              ? 'مُغلق'
              : officeGhostStatus === 'pending'
                ? 'بانتظار المكتب'
                : 'مرفوع';
      const ghostBadgeTone =
        item.status === 'pending'
          ? 'amber'
          : officeGhostStatus === 'resolved'
            ? 'emerald'
            : officeGhostStatus === 'dismissed'
              ? 'neutral'
              : officeGhostStatus === 'pending'
                ? 'sky'
                : 'emerald';

      return (
        <AppCard
          accentColor={
            item.status === 'pending'
              ? palette.amber
              : officeGhostStatus === 'resolved'
                ? palette.emerald
                : palette.sky
          }
          style={styles.itemCard}
        >
          <View style={[styles.ghostRow, { flexDirection: RTL_ROW }]}>
            {item.imageBase64 ? (
              <Image source={{ uri: item.imageBase64 }} style={styles.ghostThumb} />
            ) : (
              <View style={[styles.ghostPlaceholder, { backgroundColor: palette.amberSoftBg }]}>
                <AppIcon name="addBox" size={22} color={palette.amber} />
              </View>
            )}
            <View style={[styles.itemDetails, { alignItems: RTL_ALIGN }]}>
              <AppText variant="bodyBold" numberOfLines={1}>
                {item.suggestedName || 'صنف غير مسمّى'}
              </AppText>
              <AppText variant="mono" tone="muted">
                {item.barcode}
              </AppText>
              <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
                <StatusBadge label={`الكمية: ${item.countedQuantity ?? 1}`} tone="primary" />
                {typeof item.suggestedPriceCents === 'number' ? (
                  <StatusBadge
                    label={formatDzdCents(item.suggestedPriceCents, currency)}
                    tone="emerald"
                  />
                ) : null}
                <StatusBadge label={ghostBadgeLabel} tone={ghostBadgeTone} />
              </View>
            </View>
          </View>
        </AppCard>
      );
    },
    [currency, ghostStatusByBarcode, palette.amber, palette.amberSoftBg, palette.emerald, palette.sky]
  );

  const renderOfficeItem = useCallback(
    ({ item }: { item: OfficeTimelineItem }) => (
      <AppCard style={styles.itemCard}>
        <View style={[styles.itemTop, { flexDirection: RTL_ROW }]}>
          <View style={[styles.itemDetails, { alignItems: RTL_ALIGN }]}>
            <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
              <StatusBadge label={item.kindLabel} tone="primary" />
              <StatusBadge label={item.statusLabel} tone={item.statusTone} />
              {item.refLabel ? <StatusBadge label={item.refLabel} tone="neutral" /> : null}
            </View>
            <AppText variant="bodyBold" numberOfLines={1}>
              {item.title}
            </AppText>
            <AppText variant="caption" tone="muted" numberOfLines={2}>
              {item.subtitle}
            </AppText>
            {item.notes ? (
              <AppText variant="micro" tone="muted" numberOfLines={2}>
                ملاحظة المكتب: {item.notes}
              </AppText>
            ) : null}
          </View>
        </View>
      </AppCard>
    ),
    []
  );

  const formattedLastUpdate = lastUpdated
    ? new Date(lastUpdated).toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: palette.surface, borderBottomColor: palette.border },
        ]}
      >
        <View style={[styles.headerRow, { flexDirection: RTL_ROW }]}>
          <View style={styles.flexOne}>
            <AppText variant="title">مراجعة ومزامنة الجرد</AppText>
            <AppText variant="caption" tone="muted">
              الكتالوج المحلي: {catalogProductCount} صنف
              {formattedLastUpdate ? ` • آخر تحديث ${formattedLastUpdate}` : ''}
            </AppText>
          </View>
          <StatusBadge
            label={isOnline ? 'متصل' : 'أوفلاين'}
            tone={isOnline ? 'emerald' : 'amber'}
            dot
          />
        </View>

        {/* KPI Sync Progress Hero Card (UI-PRO-1) */}
        <AppCard
          variant="elevated"
          accentColor={totalPendingToPush > 0 ? palette.amber : palette.emerald}
          style={styles.sessionBanner}
        >
          <View style={[styles.sessionRow, { flexDirection: RTL_ROW }]}>
            <View style={[styles.itemDetails, { alignItems: RTL_ALIGN }]}>
              <AppText variant="captionBold">
                {scannedItems.length > 0
                  ? `نسبة إنجاز المزامنة: ${Math.round((syncedItems.length / scannedItems.length) * 100)}%`
                  : 'جاهز لمراجعة الجرد والمزامنة'}
              </AppText>
              <AppText variant="micro" tone="muted">
                {totalPendingToPush > 0
                  ? `${totalPendingToPush} عملية بانتظار الرفع الفوري للحاسوب`
                  : 'جميع القراءات والطلبات متزامنة بالكامل'}
              </AppText>
            </View>
            <StatusBadge
              label={
                scannedItems.length > 0
                  ? `${Math.round((syncedItems.length / scannedItems.length) * 100)}%`
                  : '100%'
              }
              tone={totalPendingToPush > 0 ? 'amber' : 'emerald'}
            />
          </View>
        </AppCard>

        {/* 4 KPI Summary Cards */}
        <View style={[styles.kpiGrid, { flexDirection: RTL_ROW }]}>
          <View style={[styles.kpiBox, { backgroundColor: palette.surfaceMuted }]}>
            <AppText variant="section" tabularNums align="center">
              {scannedItems.length}
            </AppText>
            <AppText variant="micro" tone="muted" align="center">
              الإجمالي
            </AppText>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: palette.amberSoftBg }]}>
            <AppText variant="section" tone="amber" tabularNums align="center">
              {unsyncedItems.length}
            </AppText>
            <AppText variant="micro" style={{ color: palette.amberSoftText }} align="center">
              معلق
            </AppText>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: palette.emeraldSoftBg }]}>
            <AppText variant="section" tone="emerald" tabularNums align="center">
              {syncedItems.length}
            </AppText>
            <AppText variant="micro" style={{ color: palette.emeraldSoftText }} align="center">
              متزامن
            </AppText>
          </View>
          <View style={[styles.kpiBox, { backgroundColor: palette.primarySoftBg }]}>
            <AppText variant="section" tone="primary" tabularNums align="center">
              {pendingGhostItems.length}
            </AppText>
            <AppText variant="micro" style={{ color: palette.primarySoftText }} align="center">
              مجهول
            </AppText>
          </View>
        </View>

        {/* Active Session Banner */}
        {activeSession ? (
          <AppCard variant="primary" style={styles.sessionBanner}>
            <View style={[styles.sessionRow, { flexDirection: RTL_ROW }]}>
              <View style={[styles.itemDetails, { alignItems: RTL_ALIGN }]}>
                <AppText variant="captionBold" tone="primary">
                  الجلسة النشطة: {activeSession.name}
                </AppText>
                <AppText variant="micro" tone="muted">
                  {activeSession.location === 'warehouse' ? 'المستودع' : 'المحل'} • {sessionItemCount} صنف
                </AppText>
              </View>
              <AppButton
                label="إنهاء وإرسال"
                icon="check"
                variant="primary"
                compact
                onPress={handleSubmitAndSyncSession}
              />
            </View>
          </AppCard>
        ) : null}

        {authError ? (
          <AppCard variant="danger" style={styles.sessionBanner}>
            <AppText variant="captionBold" style={{ color: palette.dangerSoftText }}>
              {authError.message}
            </AppText>
          </AppCard>
        ) : null}

        {/* Horizontally scrollable RTL Filter Chips — never clips Arabic labels or badges on 360dp phones */}
        {activeFilter !== 'ghosts' && activeFilter !== 'office' ? (
          <View style={styles.searchFilterWrap}>
            <AppInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              icon="search"
              clearable
              placeholder="بحث في القراءات بالاسم أو الباركود..."
            />
            {sessions.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[styles.filterChipsRow, { flexDirection: RTL_ROW }]}
              >
                {[
                  { id: 'all', label: 'كل الجلسات' },
                  { id: 'free', label: 'جرد حر' },
                  ...sessions.slice(0, 6).map(s => ({ id: s.id, label: s.name })),
                ].map(opt => {
                  const active = selectedSessionFilter === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => {
                        triggerHaptic('selection');
                        setSelectedSessionFilter(opt.id);
                      }}
                      style={[
                        styles.sessionFilterChip,
                        {
                          backgroundColor: active ? palette.primarySoftBg : palette.surfaceMuted,
                          borderColor: active ? palette.primary : palette.border,
                        },
                      ]}
                    >
                      <AppText
                        variant="micro"
                        style={{
                          color: active ? palette.primarySoftText : palette.textSecondary,
                          fontWeight: active ? '700' : '500',
                        }}
                        numberOfLines={1}
                      >
                        {opt.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null}
          </View>
        ) : null}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[styles.filterChipsRow, { flexDirection: RTL_ROW }]}
        >
          {(
            [
              { value: 'all', label: 'الكل', badge: scannedItems.length },
              { value: 'unsynced', label: 'معلق', badge: unsyncedItems.length },
              { value: 'synced', label: 'متزامن', badge: syncedItems.length },
              { value: 'ghosts', label: 'مجهول', badge: pendingGhostItems.length },
              { value: 'office', label: 'قرارات المكتب', badge: officeTimeline.length },
            ] as Array<{ value: ReviewTab; label: string; badge: number }>
          ).map(opt => {
            const active = activeFilter === opt.value;
            return (
              <Pressable
                key={opt.value}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  if (!active) {
                    triggerHaptic('selection');
                    setActiveFilter(opt.value);
                  }
                }}
                style={[
                  styles.filterChip,
                  {
                    flexDirection: RTL_ROW,
                    backgroundColor: active ? palette.primary : palette.surfaceMuted,
                    borderColor: active ? palette.primary : palette.border,
                  },
                ]}
              >
                <AppText
                  variant={active ? 'captionBold' : 'caption'}
                  style={{ color: active ? '#ffffff' : palette.textSecondary }}
                >
                  {opt.label}
                </AppText>
                {opt.badge > 0 ? (
                  <View
                    style={[
                      styles.filterChipBadge,
                      {
                        backgroundColor: active
                          ? 'rgba(255,255,255,0.22)'
                          : palette.primarySoftBg,
                      },
                    ]}
                  >
                    <AppText
                      variant="micro"
                      tabularNums
                      style={{ color: active ? '#ffffff' : palette.primarySoftText }}
                    >
                      {opt.badge > 99 ? '99+' : opt.badge}
                    </AppText>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Main List */}
      {activeFilter === 'office' ? (
        <FlatList
          data={officeTimeline}
          keyExtractor={item => item.key}
          renderItem={renderOfficeItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshingPull || isLoadingSubmissions}
              onRefresh={() => void handlePullRefresh()}
              tintColor={palette.primary}
              colors={[palette.primary]}
            />
          }
          ListHeaderComponent={
            <AppButton
              label={isLoadingSubmissions ? 'جاري تحديث قرارات المكتب...' : 'تحديث قرارات المكتب الآن'}
              icon="refresh"
              variant="soft"
              compact
              fullWidth
              loading={isLoadingSubmissions}
              onPress={() => void refreshOfficeSubmissions()}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="review"
              title="لا توجد إرسالات مكتبية بعد"
              description="بعد إرسال استلام بضاعة أو تحويل مخزون أو تعديل سعر أو فاتورة OCR سيظهر قرار المكتب (معتمد / مرفوض) هنا مباشرة."
            />
          }
        />
      ) : activeFilter === 'ghosts' ? (
        <FlatList
          data={ghostItems}
          keyExtractor={item => item.id}
          renderItem={renderGhostItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshingPull}
              onRefresh={() => void handlePullRefresh()}
              tintColor={palette.primary}
              colors={[palette.primary]}
            />
          }
          ListEmptyComponent={
            <EmptyState
              icon="addBox"
              title="لا توجد أصناف مجهولة"
              description="أي باركود غير موجود في الكتالوج يتم تصويره وتسجيله سيظهر هنا قبل رفعه للحاسوب."
            />
          }
        />
      ) : (
        <FlatList
          data={displayedItems}
          keyExtractor={item => item.id}
          renderItem={renderScannedItem}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshingPull}
              onRefresh={() => void handlePullRefresh()}
              tintColor={palette.primary}
              colors={[palette.primary]}
            />
          }
          initialNumToRender={12}
          maxToRenderPerBatch={10}
          windowSize={7}
          ListEmptyComponent={
            <EmptyState
              icon="review"
              title="القائمة فارغة حالياً"
              description="ابدأ بمسح الباركود من تبويب «الماسح» وستظهر القراءات هنا تلقائياً حتى بدون إنترنت."
            />
          }
        />
      )}

      {/* Live Resumable Catalog Sync Progress Banner */}
      <View style={styles.bannerPad}>
        <CatalogSyncProgressBanner />
      </View>

      {/* Sticky Bottom Action Dock */}
      <View
        style={[
          styles.stickyDock,
          { backgroundColor: palette.surface, borderTopColor: palette.border },
        ]}
      >
        <View style={[styles.dockRow, { flexDirection: RTL_ROW }]}>
          <AppButton
            label={totalPendingToPush > 0 ? `مزامنة الآن (${totalPendingToPush})` : 'مزامنة الآن'}
            icon="sync"
            variant="primary"
            loading={isPushing}
            disabled={isPushing || totalPendingToPush === 0}
            onPress={() => void handleSync()}
            style={styles.flexTwo}
          />
          <AppButton
            label={hasCachedCatalog ? 'تحديث الكتالوج' : 'سحب الكتالوج'}
            icon="refresh"
            variant="secondary"
            loading={isCatalogLoading}
            onPress={() => void handlePullCatalog(!hasCachedCatalog)}
            style={styles.flexOne}
          />
        </View>
        {syncedItems.length > 0 ? (
          <AppButton
            label={`تنظيف القراءات المتزامنة (${syncedItems.length})`}
            icon="delete"
            variant="ghost"
            compact
            fullWidth
            onPress={() => {
              Alert.alert(
                'تنظيف القراءات المتزامنة',
                `سيتم إزالة ${syncedItems.length} سطر تم رفعه مسبقاً إلى الحاسوب من شاشة الهاتف فقط. هل تريد المتابعة؟`,
                [
                  { text: 'إلغاء', style: 'cancel' },
                  {
                    text: 'تنظيف الآن',
                    style: 'destructive',
                    onPress: () => {
                      clearSyncedItems();
                      triggerHaptic('success');
                      showMobileToast({
                        message: 'تم تنظيف السطور المتزامنة من القائمة',
                        tone: 'info',
                      });
                    },
                  },
                ]
              );
            }}
          />
        ) : null}
      </View>

      {/* Edit Quantity BottomSheet */}
      <BottomSheet
        visible={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        title="تعديل الكمية بدقة"
        subtitle={editingItem ? `الباركود: ${editingItem.barcode}` : undefined}
        footer={
          <View style={[styles.dockRow, { flexDirection: RTL_ROW }]}>
            <AppButton
              label="إلغاء"
              variant="secondary"
              onPress={() => setEditingItem(null)}
              style={styles.flexOne}
            />
            <AppButton
              label="حفظ الكمية"
              icon="check"
              variant="emerald"
              onPress={submitEditQty}
              style={styles.flexTwo}
            />
          </View>
        }
      >
        <AppInput
          label="الكمية الجديدة"
          value={editingQtyText}
          onChangeText={setEditingQtyText}
          keyboardType="decimal-pad"
          ltr
          mono
          autoFocus
        />
      </BottomSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Space.md,
    paddingTop: Space.xs,
    paddingBottom: Space.sm,
    borderBottomWidth: 1,
    gap: Space.xs + 2,
  },
  searchFilterWrap: {
    gap: 6,
  },
  sessionFilterChip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: Radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space.xs,
  },
  flexOne: {
    flex: 1,
  },
  flexTwo: {
    flex: 2,
  },
  kpiGrid: {
    gap: 8,
  },
  kpiBox: {
    flex: 1,
    borderRadius: Radii.md,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sessionBanner: {
    padding: 10,
  },
  sessionRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  listContent: {
    padding: Space.md,
    gap: Space.sm,
    paddingBottom: 24,
  },
  itemCard: {
    gap: 10,
  },
  itemTop: {
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemDetails: {
    flex: 1,
    gap: 4,
  },
  metaRow: {
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  deadLetterRow: {
    padding: 8,
    borderRadius: Radii.sm,
    borderWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
  controlsBar: {
    paddingTop: 10,
    borderTopWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  stepperGroup: {
    alignItems: 'center',
    gap: 8,
  },
  stepBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyReadout: {
    minWidth: 58,
    height: TouchTarget.min,
    borderRadius: Radii.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    borderRadius: Radii.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ghostRow: {
    alignItems: 'center',
    gap: 12,
  },
  ghostThumb: {
    width: 56,
    height: 56,
    borderRadius: Radii.md,
  },
  ghostPlaceholder: {
    width: 56,
    height: 56,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stickyDock: {
    paddingHorizontal: Space.md,
    paddingVertical: Space.sm,
    borderTopWidth: 1,
    gap: 6,
  },
  bannerPad: {
    paddingHorizontal: Space.md,
    paddingTop: 6,
  },
  dockRow: {
    gap: 8,
    alignItems: 'center',
  },
  filterChipsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    minHeight: 38,
    paddingHorizontal: 13,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  filterChipBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
