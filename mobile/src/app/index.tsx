import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Platform,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, Camera } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import * as Haptics from 'expo-haptics';
import { getMobilePalette } from '@/constants/theme';
import { useInventoryStore } from '../store/inventoryStore';
import { useCatalogStore, type CatalogProduct } from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems, sendLiveBarcodeScan } from '../services/syncService';
import { isEffectivelyOnline, useNetworkStatusStore } from '../services/networkMonitor';
import { formatDzdCents, parseManualQuantity } from '../utils/money';
import { useActiveCamera } from '../hooks/useActiveCamera';
import { RTL_ROW } from '../utils/rtl';

const ZOOM_PRESETS: Array<{ label: string; value: number }> = [
  { label: '1x', value: 0 },
  { label: '1.5x', value: 0.25 },
  { label: '2x', value: 0.5 },
];

type ReticleFlash = 'idle' | 'success' | 'ghost' | 'error';

export default function ScannerScreen() {
  const [torchEnabled, setTorchEnabled] = useState(false);
  const resetTorch = useCallback(() => setTorchEnabled(false), []);
  const { cameraActive } = useActiveCamera({
    keepAwakeTag: 'younespos-scanner-audit',
    onDeactivate: resetTorch,
  });
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const cameraRef = useRef<CameraView | null>(null);

  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanMode, setScanMode] = useState<'audit' | 'live'>('audit');
  const [scanPaused, setScanPaused] = useState(false);
  const [cameraZoom, setCameraZoom] = useState<number>(0);
  const [reticleFlash, setReticleFlash] = useState<ReticleFlash>('idle');
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [statusBanner, setStatusBanner] = useState<{
    text: string;
    tone: 'success' | 'error' | 'warning';
  } | null>(null);
  const [lastScannedProduct, setLastScannedProduct] = useState<{
    name: string;
    barcode: string;
    price?: string;
    itemId?: string;
    expectedStock?: number | null;
    isUnknown?: boolean;
  } | null>(null);
  const [isSendingLive, setIsSendingLive] = useState(false);
  const [isPushing, setIsPushing] = useState(false);

  // Manual entry & FTS5 search modal
  const [showManualModal, setShowManualModal] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualSearchResults, setManualSearchResults] = useState<CatalogProduct[]>([]);

  // Session create/switch modal
  const [showSessionModal, setShowSessionModal] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [newSessionZone, setNewSessionZone] = useState('');
  const [newSessionLocation, setNewSessionLocation] = useState<'shop' | 'warehouse'>('shop');
  const [newSessionMode, setNewSessionMode] = useState<'blind' | 'assisted'>('blind');

  // Prompt quantity one-hand modal (scanInputMode === 'prompt_qty')
  const [promptTarget, setPromptTarget] = useState<{
    barcode: string;
    canonicalBarcode: string;
    name: string;
    price?: string;
    initialQty: string;
    rawBarcode?: string;
    unitResolved?: boolean;
    packLabel?: string;
  } | null>(null);
  const [promptQtyText, setPromptQtyText] = useState('1');

  // Ghost item capture modal
  const [ghostTarget, setGhostTarget] = useState<{ barcode: string } | null>(null);
  const [ghostName, setGhostName] = useState('');
  const [ghostPriceDzd, setGhostPriceDzd] = useState('');
  const [ghostQtyText, setGhostQtyText] = useState('1');
  const [ghostNotes, setGhostNotes] = useState('');
  const [ghostImageBase64, setGhostImageBase64] = useState<string | null>(null);

  // Dual cooldown refs: 350ms global between different codes, 1200ms same-barcode cooldown
  const lastBarcodeRef = useRef<string>('');
  const lastSameTimeRef = useRef<number>(0);
  const lastAnyTimeRef = useRef<number>(0);

  const scannedItems = useInventoryStore(state => state.scannedItems);
  const sessions = useInventoryStore(state => state.sessions);
  const activeSessionId = useInventoryStore(state => state.activeSessionId);
  const scanInputMode = useInventoryStore(state => state.scanInputMode);
  const lastUndoSnapshot = useInventoryStore(state => state.lastUndoSnapshot);
  const addItem = useInventoryStore(state => state.addItem);
  const adjustItemDelta = useInventoryStore(state => state.adjustItemDelta);
  const undoLastScan = useInventoryStore(state => state.undoLastScan);
  const setScanInputMode = useInventoryStore(state => state.setScanInputMode);
  const openAuditSession = useInventoryStore(state => state.openAuditSession);
  const setActiveSession = useInventoryStore(state => state.setActiveSession);
  const recordGhostItem = useInventoryStore(state => state.recordGhostItem);

  const resolveScannedBarcode = useCatalogStore(state => state.resolveScannedBarcode);
  const searchCatalog = useCatalogStore(state => state.searchCatalog);
  const scaleConfig = useSettingsStore(state => state.scaleConfig);
  const authError = useSettingsStore(state => state.authError);
  const networkStatus = useNetworkStatusStore();
  const isOnline = isEffectivelyOnline(networkStatus);

  const activeSession = activeSessionId
    ? (sessions.find(s => s.id === activeSessionId) ?? null)
    : null;
  const openSessions = sessions.filter(s => s.status === 'open');
  const showAssistedExpected = Boolean(
    scaleConfig?.allowExpectedStock && activeSession?.countMode === 'assisted'
  );

  const anyModalOpen =
    showManualModal || showSessionModal || Boolean(promptTarget) || Boolean(ghostTarget);

  const flashReticle = (state: ReticleFlash) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setReticleFlash(state);
    flashTimerRef.current = setTimeout(() => {
      setReticleFlash('idle');
    }, 650);
  };

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  const updateManualBarcodeInput = (val: string) => {
    setManualBarcode(val);
    if (val.trim().length < 2) {
      setManualSearchResults([]);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const term = manualBarcode.trim();
    if (!showManualModal || term.length < 2) {
      return;
    }
    void searchCatalog(term, 8).then(rows => {
      if (!cancelled) setManualSearchResults(rows);
    });
    return () => {
      cancelled = true;
    };
  }, [manualBarcode, showManualModal, searchCatalog]);

  const requestCameraPermission = async () => {
    try {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    } catch {
      setHasPermission(false);
    }
  };

  useEffect(() => {
    let active = true;
    void Camera.requestCameraPermissionsAsync()
      .then(({ status }) => {
        if (active) setHasPermission(status === 'granted');
      })
      .catch(() => {
        if (active) setHasPermission(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const triggerHaptic = (kind: 'success' | 'error') => {
    try {
      void Haptics.notificationAsync(
        kind === 'success'
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Error
      );
    } catch {
      // ignore when haptics unsupported
    }
  };

  const resolveWithStoreScale = (barcode: string) =>
    resolveScannedBarcode(
      barcode,
      scaleConfig
        ? {
            weightPrefixes: scaleConfig.weightPrefixes,
            pricePrefixes: scaleConfig.pricePrefixes,
            validateChecksum: scaleConfig.validateChecksum,
            priceDivisor: scaleConfig.priceDivisor,
          }
        : undefined
    );

  const getExpectedStockForLocation = (prod?: CatalogProduct): number | null => {
    if (!showAssistedExpected || !prod) return null;
    if (activeSession?.location === 'warehouse') {
      return typeof prod.warehouseStock === 'number' ? prod.warehouseStock : null;
    }
    return typeof prod.shopStock === 'number' ? prod.shopStock : null;
  };

  const processBarcode = async (data: string) => {
    const cleanBarcode = (data || '').trim();
    if (!cleanBarcode) return;

    const resolved = resolveWithStoreScale(cleanBarcode);
    const catalogProd = resolved?.product;
    const canonicalBarcode = catalogProd?.barcode || cleanBarcode;
    const prodName = catalogProd?.name || 'صنف غير مسجل بالكتالوج';
    const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
    const currency = scaleConfig?.currency || 'DZD';
    const priceText =
      priceCents !== undefined && Number.isFinite(priceCents)
        ? formatDzdCents(priceCents, currency)
        : undefined;
    const expectedStock = getExpectedStockForLocation(catalogProd);
    const unitResolved = Boolean(resolved && (resolved.isScale || resolved.packLabel));

    if (scanMode === 'live') {
      setLastScannedProduct({
        name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
        barcode: cleanBarcode,
        price: priceText,
      });
      setIsSendingLive(true);
      const res = await sendLiveBarcodeScan(cleanBarcode);
      setIsSendingLive(false);
      if (res.productName) {
        setLastScannedProduct(prev => ({
          name: res.productName!,
          barcode: cleanBarcode,
          price: prev?.price,
        }));
      }
      if (!res.ok) {
        flashReticle('error');
        triggerHaptic('error');
        setStatusBanner({ text: res.message, tone: 'error' });
      } else if (res.found === false) {
        flashReticle('ghost');
        triggerHaptic('error');
        setStatusBanner({ text: res.message, tone: 'warning' });
      } else {
        flashReticle('success');
        triggerHaptic('success');
        setStatusBanner({ text: res.message, tone: 'success' });
      }
      return;
    }

    const addedQty = resolved?.qty && resolved.qty > 0 ? resolved.qty : 1;

    if (scanInputMode === 'prompt_qty') {
      setPromptTarget({
        barcode: cleanBarcode,
        canonicalBarcode,
        name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
        price: priceText,
        initialQty: String(addedQty),
        rawBarcode: cleanBarcode,
        unitResolved,
        packLabel: resolved?.packLabel,
      });
      setPromptQtyText(String(addedQty));
      flashReticle(catalogProd ? 'success' : 'ghost');
      triggerHaptic('success');
      return;
    }

    addItem(canonicalBarcode, addedQty, {
      sessionId: activeSession?.id ?? null,
      location: activeSession?.location ?? 'shop',
      rawBarcode: cleanBarcode,
      unitResolved,
      ...(resolved?.packLabel ? { packLabel: resolved.packLabel } : {}),
    });

    const latestItem = useInventoryStore
      .getState()
      .scannedItems.find(
        i =>
          !i.isSynced &&
          !i.deadLetterReason &&
          i.barcode === canonicalBarcode &&
          (i.sessionId ?? null) === (activeSession?.id ?? null)
      );

    setLastScannedProduct({
      name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
      barcode: canonicalBarcode,
      price: priceText,
      itemId: latestItem?.id,
      expectedStock,
      isUnknown: !catalogProd,
    });

    flashReticle(catalogProd ? 'success' : 'ghost');
    triggerHaptic('success');
    const qtyLabel = resolved?.isScale ? `${addedQty} كغ` : `+${addedQty}`;
    setStatusBanner({
      text: catalogProd
        ? `✅ تم تسجيل: ${prodName} (${qtyLabel})`
        : `👻 باركود غير معرف (${cleanBarcode}) — أضيف (${qtyLabel})`,
      tone: catalogProd ? 'success' : 'warning',
    });
  };

  const handleBarCodeScanned = async ({ data }: { type: string; data: string }) => {
    if (scanPaused || isSendingLive || !cameraActive || anyModalOpen) return;
    const now = Date.now();
    const cleanBarcode = (data || '').trim();
    if (!cleanBarcode) return;

    // Prevent machine-gun bursts on unrelated barcodes (350ms) and duplicate bouncing (1200ms)
    if (now - lastAnyTimeRef.current < 350) return;
    if (cleanBarcode === lastBarcodeRef.current && now - lastSameTimeRef.current < 1200) {
      return;
    }

    lastAnyTimeRef.current = now;
    lastBarcodeRef.current = cleanBarcode;
    lastSameTimeRef.current = now;

    await processBarcode(cleanBarcode);
  };

  const confirmPromptQty = () => {
    if (!promptTarget) return;
    const parsed = parseManualQuantity(promptQtyText, Number(promptTarget.initialQty) || 1);
    if (parsed === null || parsed <= 0) {
      Alert.alert('كمية غير صالحة', 'أدخل كمية صحيحة أكبر من 0.');
      return;
    }
    addItem(promptTarget.canonicalBarcode, parsed, {
      sessionId: activeSession?.id ?? null,
      location: activeSession?.location ?? 'shop',
      rawBarcode: promptTarget.rawBarcode,
      unitResolved: promptTarget.unitResolved,
      ...(promptTarget.packLabel ? { packLabel: promptTarget.packLabel } : {}),
    });
    const latestItem = useInventoryStore
      .getState()
      .scannedItems.find(
        i =>
          !i.isSynced &&
          !i.deadLetterReason &&
          i.barcode === promptTarget.canonicalBarcode &&
          (i.sessionId ?? null) === (activeSession?.id ?? null)
      );
    setLastScannedProduct({
      name: promptTarget.name,
      barcode: promptTarget.canonicalBarcode,
      price: promptTarget.price,
      itemId: latestItem?.id,
    });
    setStatusBanner({
      text: `✅ تم حفظ ${promptTarget.name} (+${parsed})`,
      tone: 'success',
    });
    setPromptTarget(null);
  };

  const handleManualSubmit = async () => {
    const clean = manualBarcode.trim();
    if (!clean) {
      Alert.alert('تنبيه', 'يرجى إدخال رقم الباركود أولاً.');
      return;
    }

    if (scanMode === 'live') {
      await processBarcode(clean);
    } else {
      const parsedQty = parseManualQuantity(manualQty, 1);
      if (parsedQty === null) {
        Alert.alert('كمية غير صالحة', 'يرجى إدخال رقم صحيح أو عشري موجب (مثل 0 أو 1.250).');
        return;
      }
      const resolved = resolveWithStoreScale(clean);
      const catalogProd = resolved?.product;
      const canonicalBarcode = catalogProd?.barcode || clean;
      const isDefaultQty = manualQty.trim() === '' || manualQty.trim() === '1';
      const effectiveQty =
        !isDefaultQty || !resolved ? parsedQty : resolved.qty > 0 ? resolved.qty : parsedQty;
      const unitResolved = Boolean(resolved && (resolved.isScale || resolved.packLabel));

      addItem(canonicalBarcode, effectiveQty, {
        sessionId: activeSession?.id ?? null,
        location: activeSession?.location ?? 'shop',
        rawBarcode: clean,
        unitResolved,
        ...(resolved?.packLabel ? { packLabel: resolved.packLabel } : {}),
      });
      triggerHaptic('success');
      const currency = scaleConfig?.currency || 'DZD';
      const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
      const latestItem = useInventoryStore
        .getState()
        .scannedItems.find(
          i =>
            !i.isSynced &&
            !i.deadLetterReason &&
            i.barcode === canonicalBarcode &&
            (i.sessionId ?? null) === (activeSession?.id ?? null)
        );
      setLastScannedProduct({
        name: resolved?.packLabel
          ? `${catalogProd?.name || clean} (${resolved.packLabel})`
          : catalogProd?.name || 'صنف غير مسجل بالكتالوج',
        barcode: canonicalBarcode,
        price:
          priceCents !== undefined && Number.isFinite(priceCents)
            ? formatDzdCents(priceCents, currency)
            : undefined,
        itemId: latestItem?.id,
        expectedStock: getExpectedStockForLocation(catalogProd),
        isUnknown: !catalogProd,
      });
      setStatusBanner({
        text: `✅ تم إدخال ${clean} يدوياً (${effectiveQty})`,
        tone: 'success',
      });
    }

    setManualBarcode('');
    setManualQty('1');
    setManualSearchResults([]);
    setShowManualModal(false);
  };

  const handleOpenNewSession = () => {
    const sess = openAuditSession({
      name:
        newSessionName.trim() ||
        `جرد ${newSessionLocation === 'warehouse' ? 'المستودع' : 'المحل'} ${new Date().toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })}`,
      zone: newSessionZone.trim() || undefined,
      location: newSessionLocation,
      countMode: scaleConfig?.allowExpectedStock ? newSessionMode : 'blind',
    });
    setNewSessionName('');
    setNewSessionZone('');
    setShowSessionModal(false);
    setStatusBanner({
      text: `📋 تم تفعيل جلسة "${sess.name}" (${sess.location === 'warehouse' ? 'المستودع' : 'المحل'})`,
      tone: 'success',
    });
  };

  const openGhostModalForBarcode = (barcode: string) => {
    setGhostTarget({ barcode });
    setGhostName('');
    setGhostPriceDzd('');
    setGhostQtyText('1');
    setGhostNotes('');
    setGhostImageBase64(null);
  };

  const captureGhostThumbnail = async () => {
    try {
      const pic = await cameraRef.current?.takePictureAsync({
        base64: false,
        quality: 0.7,
      });
      if (pic?.uri) {
        const resized = await ImageManipulator.manipulateAsync(
          pic.uri,
          [{ resize: { width: 640 } }],
          { compress: 0.6, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );
        if (resized?.base64) {
          setGhostImageBase64(`data:image/jpeg;base64,${resized.base64}`);
          return;
        }
      }
      Alert.alert('تنبيه', 'تعذر التقاط صورة في هذا الجهاز.');
    } catch {
      Alert.alert('تنبيه', 'تعذر التقاط الصورة بالكاميرا حالياً.');
    }
  };

  const handleSaveGhostItem = () => {
    if (!ghostTarget) return;
    const priceDzdNum = ghostPriceDzd.trim() ? Number(ghostPriceDzd.replace(',', '.')) : undefined;
    const qtyNum = parseManualQuantity(ghostQtyText, 1);
    recordGhostItem({
      barcode: ghostTarget.barcode,
      sessionId: activeSession?.id ?? null,
      suggestedName: ghostName.trim() || undefined,
      suggestedPriceCents:
        priceDzdNum !== undefined && Number.isFinite(priceDzdNum) && priceDzdNum >= 0
          ? Math.round(priceDzdNum * 100)
          : undefined,
      countedQuantity: qtyNum ?? 1,
      imageBase64: ghostImageBase64 || undefined,
      notes: ghostNotes.trim() || undefined,
    });
    setStatusBanner({
      text: `👻 تم حفظ الصنف غير المعرف (${ghostTarget.barcode}) للمعالجة في الحاسوب`,
      tone: 'warning',
    });
    setGhostTarget(null);
  };

  const handleHudDelta = (delta: number) => {
    if (!lastScannedProduct?.itemId) return;
    const ok = adjustItemDelta(lastScannedProduct.itemId, delta);
    if (ok) {
      triggerHaptic('success');
    }
  };

  const handleHudUndo = () => {
    const ok = undoLastScan();
    if (ok) {
      triggerHaptic('success');
      setStatusBanner({ text: '↩️ تم التراجع عن آخر مسح/تعديل', tone: 'warning' });
    }
  };

  const handleSyncNow = async () => {
    if (isPushing) return;
    setIsPushing(true);
    const res = await pushUnsyncedItems({ ignoreBackoff: true });
    setIsPushing(false);
    if (res.ok) {
      Alert.alert(
        'مزامنة الجرد',
        res.syncedCount > 0
          ? `تمت مزامنة ${res.syncedCount} عنصر بنجاح.`
          : 'تمت مزامنة البيانات المعلقة بنجاح.'
      );
    } else {
      Alert.alert('فشل المزامنة', res.error || 'تعذر الاتصال بالخادم.');
    }
  };

  const pendingCount =
    scannedItems.filter(i => !i.isSynced).length +
    (useInventoryStore.getState().ghostItems ?? []).filter(g => g.status === 'pending').length;
  const activeHudItem = lastScannedProduct?.itemId
    ? scannedItems.find(i => i.id === lastScannedProduct.itemId)
    : undefined;

  const bannerColors =
    statusBanner?.tone === 'error'
      ? {
          bg: palette.dangerSoftBg,
          border: palette.dangerSoftBorder,
          text: palette.dangerSoftText,
        }
      : statusBanner?.tone === 'warning'
        ? {
            bg: palette.amberSoftBg,
            border: palette.border,
            text: palette.amberSoftText,
          }
        : {
            bg: palette.emeraldSoftBg,
            border: palette.emeraldSoftBorder,
            text: palette.emeraldSoftText,
          };

  const reticleBorderColor =
    reticleFlash === 'success'
      ? '#10b981'
      : reticleFlash === 'ghost'
        ? '#f59e0b'
        : reticleFlash === 'error'
          ? '#ef4444'
          : scanPaused
            ? '#f59e0b'
            : '#4f46e5';

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <View
        style={{
          flexDirection: RTL_ROW,
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: 14,
          marginBottom: 4,
        }}
      >
        <Text style={[styles.header, { color: palette.text, marginBottom: 0 }]}>
          {scanMode === 'live' ? 'ماسح الكاشير المباشر' : 'ماسح الجرد الاحترافي'}
        </Text>
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 999,
            backgroundColor: isOnline ? palette.emeraldSoftBg : palette.amberSoftBg,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: '700',
              color: isOnline ? palette.emeraldSoftText : palette.amberSoftText,
            }}
          >
            {isOnline ? '🟢 متصل' : '🟠 أوفلاين'}
          </Text>
        </View>
      </View>

      {authError && (
        <View
          style={{
            marginHorizontal: 16,
            marginBottom: 6,
            padding: 8,
            borderRadius: 10,
            borderWidth: 1,
            backgroundColor:
              authError.status === 'revoked' ? palette.dangerSoftBg : palette.amberSoftBg,
            borderColor:
              authError.status === 'revoked' ? palette.dangerSoftBorder : palette.border,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: '700',
              textAlign: 'right',
              color:
                authError.status === 'revoked' ? palette.dangerSoftText : palette.amberSoftText,
            }}
          >
            {authError.message}
          </Text>
        </View>
      )}

      {/* Main mode switch: Audit vs Live POS */}
      <View
        style={[
          styles.modeSwitchContainer,
          { backgroundColor: palette.surfaceMuted, flexDirection: RTL_ROW },
        ]}
      >
        <TouchableOpacity
          style={[styles.modeButton, scanMode === 'audit' && styles.modeButtonActive]}
          onPress={() => {
            setScanMode('audit');
            setStatusBanner(null);
          }}
        >
          <Text
            style={[
              styles.modeButtonText,
              { color: palette.textSecondary },
              scanMode === 'audit' && styles.modeButtonTextActive,
            ]}
          >
            جرد مستمر (تخزين)
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.modeButton, scanMode === 'live' && styles.modeButtonActiveLive]}
          onPress={() => {
            setScanMode('live');
            setStatusBanner(null);
          }}
        >
          <Text
            style={[
              styles.modeButtonText,
              { color: palette.textSecondary },
              scanMode === 'live' && styles.modeButtonTextActive,
            ]}
          >
            كاشير فوري
          </Text>
        </TouchableOpacity>
      </View>

      {/* Audit Session + Input Mode Row (Audit Mode only) */}
      {scanMode === 'audit' && (
        <View style={[styles.sessionRow, { flexDirection: RTL_ROW }]}>
          <TouchableOpacity
            style={[
              styles.sessionPill,
              {
                backgroundColor: palette.surface,
                borderColor: activeSession ? palette.primarySoftBorder : palette.border,
              },
            ]}
            onPress={() => setShowSessionModal(true)}
          >
            <Text style={[styles.sessionPillText, { color: palette.text }]} numberOfLines={1}>
              {activeSession
                ? `${activeSession.location === 'warehouse' ? '📦 المستودع' : '🏪 المحل'}: ${activeSession.name}`
                : '➕ اختر أو ابدأ جلسة جرد (افتراضي: المحل)'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.inputModeBtn,
              {
                backgroundColor:
                  scanInputMode === 'prompt_qty' ? palette.primarySoftBg : palette.surfaceMuted,
                borderColor:
                  scanInputMode === 'prompt_qty' ? palette.primarySoftBorder : palette.border,
              },
            ]}
            onPress={() =>
              setScanInputMode(scanInputMode === 'accumulate' ? 'prompt_qty' : 'accumulate')
            }
          >
            <Text
              style={[
                styles.inputModeText,
                {
                  color:
                    scanInputMode === 'prompt_qty'
                      ? palette.primarySoftText
                      : palette.textSecondary,
                },
              ]}
            >
              {scanInputMode === 'accumulate' ? 'تراكمي +1' : 'سؤال عن الكمية'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Interactive HUD Card */}
      {lastScannedProduct && (
        <View
          style={[
            styles.hudCard,
            { backgroundColor: palette.surface, borderColor: palette.border },
          ]}
        >
          <View style={[styles.hudHeaderRow, { flexDirection: RTL_ROW }]}>
            <Text style={[styles.hudTitle, { color: palette.text, flex: 1 }]} numberOfLines={1}>
              {lastScannedProduct.name}
            </Text>
            {activeHudItem ? (
              <Text style={[styles.hudCountBadge, { color: palette.primary }]}>
                العدّ: {activeHudItem.quantity}
              </Text>
            ) : null}
          </View>
          <View style={[styles.hudDetailsRow, { flexDirection: RTL_ROW }]}>
            <Text style={[styles.hudBarcode, { color: palette.textMuted }]}>
              {lastScannedProduct.barcode}
            </Text>
            {typeof lastScannedProduct.expectedStock === 'number' ? (
              <Text style={{ fontSize: 11, fontWeight: '700', color: palette.amberSoftText }}>
                المتوقع: {lastScannedProduct.expectedStock}
              </Text>
            ) : null}
            {lastScannedProduct.price ? (
              <Text style={[styles.hudPrice, { color: palette.emerald }]}>
                {lastScannedProduct.price}
              </Text>
            ) : null}
          </View>
          {scanMode === 'audit' && activeHudItem && (
            <View style={[styles.hudQuickRow, { flexDirection: RTL_ROW }]}>
              {[1, 5, 10].map(delta => (
                <TouchableOpacity
                  key={delta}
                  style={[
                    styles.deltaChip,
                    {
                      backgroundColor: palette.primarySoftBg,
                      borderColor: palette.primarySoftBorder,
                    },
                  ]}
                  onPress={() => handleHudDelta(delta)}
                >
                  <Text style={[styles.deltaChipText, { color: palette.primarySoftText }]}>
                    +{delta}
                  </Text>
                </TouchableOpacity>
              ))}
              {lastScannedProduct.isUnknown && (
                <TouchableOpacity
                  style={[
                    styles.deltaChip,
                    { backgroundColor: palette.amberSoftBg, borderColor: palette.border },
                  ]}
                  onPress={() => openGhostModalForBarcode(lastScannedProduct.barcode)}
                >
                  <Text style={[styles.deltaChipText, { color: palette.amberSoftText }]}>
                    📸 تسجيل صنف جديد
                  </Text>
                </TouchableOpacity>
              )}
              {lastUndoSnapshot && (
                <TouchableOpacity
                  style={[
                    styles.deltaChip,
                    { backgroundColor: palette.dangerSoftBg, borderColor: palette.dangerSoftBorder },
                  ]}
                  onPress={handleHudUndo}
                >
                  <Text style={[styles.deltaChipText, { color: palette.dangerSoftText }]}>
                    ↩️ تراجع
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}
        </View>
      )}

      {statusBanner && (
        <View
          style={[
            styles.banner,
            {
              backgroundColor: bannerColors.bg,
              borderColor: bannerColors.border,
            },
          ]}
        >
          <Text style={[styles.bannerText, { color: bannerColors.text }]}>
            {statusBanner.text}
          </Text>
        </View>
      )}

      {/* Camera Viewfinder with Darkened Mask, Zoom & Reticle Flash */}
      <View style={styles.cameraContainer}>
        {hasPermission === null ? (
          <View style={styles.permissionBox}>
            <ActivityIndicator size="large" color={palette.primary} />
            <Text style={[styles.centerText, { color: palette.text }]}>
              جاري طلب إذن استخدام الكاميرا...
            </Text>
          </View>
        ) : hasPermission === false ? (
          <View style={styles.permissionBox}>
            <Text style={[styles.centerText, { color: palette.text }]}>
              تعذر الوصول إلى الكاميرا. امنح الإذن أو استخدم الإدخال اليدوي أدناه.
            </Text>
            <TouchableOpacity
              style={[styles.permBtn, { backgroundColor: palette.primary }]}
              onPress={() => void requestCameraPermission()}
            >
              <Text style={styles.manualEntryText}>طلب إذن الكاميرا</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.manualEntryBtnStatic}
              onPress={() => setShowManualModal(true)}
            >
              <Text style={styles.manualEntryText}>⌨️ إدخال وبحث يدوي</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            {cameraActive && (
              <CameraView
                ref={cameraRef}
                facing="back"
                zoom={cameraZoom}
                enableTorch={torchEnabled}
                onBarcodeScanned={
                  scanPaused || isSendingLive || anyModalOpen ? undefined : handleBarCodeScanned
                }
                barcodeScannerSettings={{
                  barcodeTypes: [
                    'ean13',
                    'ean8',
                    'upc_a',
                    'upc_e',
                    'qr',
                    'code128',
                    'code39',
                    'itf14',
                  ],
                }}
                style={StyleSheet.absoluteFill}
              />
            )}

            <View style={styles.maskLayer}>
              <View style={styles.maskDim}>
                <View style={[styles.topControls, { flexDirection: RTL_ROW }]}>
                  <TouchableOpacity
                    style={[styles.chipBtn, torchEnabled && styles.chipBtnActive]}
                    onPress={() => setTorchEnabled(prev => !prev)}
                  >
                    <Text style={styles.chipText}>
                      {torchEnabled ? '🔦 إيقاف الفلاش' : '🔦 الفلاش'}
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.chipBtn, scanPaused && styles.chipBtnWarning]}
                    onPress={() => setScanPaused(prev => !prev)}
                  >
                    <Text style={styles.chipText}>
                      {scanPaused ? '▶️ استئناف' : '⏸️ إيقاف مؤقت'}
                    </Text>
                  </TouchableOpacity>
                </View>

                <View style={[styles.zoomRow, { flexDirection: RTL_ROW }]}>
                  {ZOOM_PRESETS.map(preset => (
                    <TouchableOpacity
                      key={preset.label}
                      style={[
                        styles.zoomChip,
                        cameraZoom === preset.value && styles.zoomChipActive,
                      ]}
                      onPress={() => setCameraZoom(preset.value)}
                    >
                      <Text style={styles.chipText}>{preset.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.maskMiddleRow}>
                <View style={styles.maskSide} />
                <View
                  style={[
                    styles.reticle,
                    { borderColor: reticleBorderColor },
                    reticleFlash === 'success' && { backgroundColor: 'rgba(16,185,129,0.16)' },
                    reticleFlash === 'ghost' && { backgroundColor: 'rgba(245,158,11,0.16)' },
                    reticleFlash === 'error' && { backgroundColor: 'rgba(239,68,68,0.18)' },
                  ]}
                />
                <View style={styles.maskSide} />
              </View>

              <View style={styles.maskDimBottom}>
                <TouchableOpacity
                  style={styles.manualEntryBtn}
                  onPress={() => setShowManualModal(true)}
                >
                  <Text style={styles.manualEntryText}>⌨️ إدخال وبحث بالاسم أو الباركود</Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}
      </View>

      {/* Manual Barcode & FTS5 Product Search Modal */}
      <Modal
        visible={showManualModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowManualModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalContent, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              إدخال باركود أو بحث باسم الصنف
            </Text>
            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              placeholder="اكتب الباركود أو اسم المنتج (عربي/فرنسي)..."
              placeholderTextColor="#94a3b8"
              value={manualBarcode}
              onChangeText={updateManualBarcodeInput}
              keyboardType="default"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => void handleManualSubmit()}
              autoFocus
            />

            {manualSearchResults.length > 0 && (
              <FlatList
                data={manualSearchResults}
                keyExtractor={(p, idx) => `${p.barcode}-${idx}`}
                style={styles.searchResultsList}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <TouchableOpacity
                    style={[
                      styles.searchResultRow,
                      { borderBottomColor: palette.border, flexDirection: RTL_ROW },
                    ]}
                    onPress={() => {
                      setManualBarcode(item.barcode);
                      setManualSearchResults([]);
                    }}
                  >
                    <Text
                      style={{ color: palette.text, fontSize: 13, fontWeight: '600', flex: 1 }}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text style={{ color: palette.textMuted, fontSize: 11, fontFamily: 'monospace' }}>
                      {item.barcode}
                    </Text>
                  </TouchableOpacity>
                )}
              />
            )}

            {scanMode === 'audit' && (
              <View style={[styles.qtyRow, { flexDirection: RTL_ROW }]}>
                <Text style={[styles.qtyLabel, { color: palette.text }]}>الكمية / الوزن:</Text>
                <TextInput
                  style={[
                    styles.modalInput,
                    styles.qtyInput,
                    {
                      borderColor: palette.inputBorder,
                      backgroundColor: palette.inputBg,
                      color: palette.text,
                    },
                  ]}
                  value={manualQty}
                  onChangeText={setManualQty}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor="#94a3b8"
                />
              </View>
            )}
            <View style={[styles.modalActions, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalSubmitBtn]}
                onPress={() => void handleManualSubmit()}
              >
                <Text style={styles.modalBtnText}>إضافة</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalCancelBtn,
                  { backgroundColor: palette.surfaceMuted },
                ]}
                onPress={() => setShowManualModal(false)}
              >
                <Text style={[styles.modalBtnText, { color: palette.textSecondary }]}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Audit Session Selector / Creator Modal */}
      <Modal
        visible={showSessionModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowSessionModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalContent, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>إدارة جلسة الجرد</Text>

            {openSessions.length > 0 && (
              <View style={{ marginBottom: 10 }}>
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: palette.textMuted,
                    textAlign: 'right',
                    marginBottom: 6,
                  }}
                >
                  الجلسات المفتوحة حالياً:
                </Text>
                {openSessions.slice(0, 4).map(sess => (
                  <TouchableOpacity
                    key={sess.id}
                    style={[
                      styles.sessionOptionRow,
                      {
                        backgroundColor:
                          sess.id === activeSessionId
                            ? palette.primarySoftBg
                            : palette.surfaceMuted,
                        borderColor:
                          sess.id === activeSessionId ? palette.primarySoftBorder : palette.border,
                        flexDirection: RTL_ROW,
                      },
                    ]}
                    onPress={() => {
                      setActiveSession(sess.id);
                      setShowSessionModal(false);
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: palette.text }}>
                      {sess.location === 'warehouse' ? '📦' : '🏪'} {sess.name}
                    </Text>
                    <Text style={{ fontSize: 11, color: palette.textMuted }}>
                      {sess.id === activeSessionId ? 'نشطة' : 'تفعيل'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              placeholder="اسم الجلسة الجديدة (مثلاً: جرد الرف A)"
              placeholderTextColor="#94a3b8"
              value={newSessionName}
              onChangeText={setNewSessionName}
            />
            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              placeholder="المنطقة / الممر (اختياري)"
              placeholderTextColor="#94a3b8"
              value={newSessionZone}
              onChangeText={setNewSessionZone}
            />

            <View style={[styles.qtyRow, { flexDirection: RTL_ROW }]}>
              {(['shop', 'warehouse'] as const).map(loc => (
                <TouchableOpacity
                  key={loc}
                  style={[
                    styles.choicePill,
                    {
                      backgroundColor:
                        newSessionLocation === loc ? palette.primary : palette.surfaceMuted,
                    },
                  ]}
                  onPress={() => setNewSessionLocation(loc)}
                >
                  <Text
                    style={{
                      color: newSessionLocation === loc ? '#fff' : palette.text,
                      fontWeight: '700',
                      fontSize: 13,
                    }}
                  >
                    {loc === 'warehouse' ? '📦 المستودع' : '🏪 المحل'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {scaleConfig?.allowExpectedStock && (
              <View style={[styles.qtyRow, { flexDirection: RTL_ROW }]}>
                {(['blind', 'assisted'] as const).map(mode => (
                  <TouchableOpacity
                    key={mode}
                    style={[
                      styles.choicePill,
                      {
                        backgroundColor:
                          newSessionMode === mode ? palette.emerald : palette.surfaceMuted,
                      },
                    ]}
                    onPress={() => setNewSessionMode(mode)}
                  >
                    <Text
                      style={{
                        color: newSessionMode === mode ? '#fff' : palette.text,
                        fontWeight: '700',
                        fontSize: 12,
                      }}
                    >
                      {mode === 'assisted' ? 'مساعد (يعرض المتوقع)' : 'أعمى (افتراضي)'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            <View style={[styles.modalActions, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalSubmitBtn]}
                onPress={handleOpenNewSession}
              >
                <Text style={styles.modalBtnText}>فتح وتفعيل الجلسة</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: palette.surfaceMuted }]}
                onPress={() => setShowSessionModal(false)}
              >
                <Text style={[styles.modalBtnText, { color: palette.textSecondary }]}>إغلاق</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* One-Hand Prompt Quantity Modal (when scanInputMode === 'prompt_qty') */}
      <Modal
        visible={Boolean(promptTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setPromptTarget(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalContent, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]} numberOfLines={2}>
              {promptTarget?.name}
            </Text>
            <Text
              style={{
                textAlign: 'center',
                fontSize: 12,
                color: palette.textMuted,
                marginBottom: 8,
                fontFamily: 'monospace',
              }}
            >
              {promptTarget?.barcode}
            </Text>
            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                  fontSize: 20,
                  fontWeight: 'bold',
                },
              ]}
              value={promptQtyText}
              onChangeText={setPromptQtyText}
              keyboardType="decimal-pad"
              autoFocus
            />
            <View style={[styles.qtyRow, { flexDirection: RTL_ROW }]}>
              {[1, 5, 10, 24].map(n => (
                <TouchableOpacity
                  key={n}
                  style={[
                    styles.deltaChip,
                    { backgroundColor: palette.primarySoftBg, borderColor: palette.primarySoftBorder },
                  ]}
                  onPress={() =>
                    setPromptQtyText(prev =>
                      String(Math.max(1, (parseFloat(prev.replace(',', '.')) || 0) + n))
                    )
                  }
                >
                  <Text style={[styles.deltaChipText, { color: palette.primarySoftText }]}>+{n}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={[styles.modalActions, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalSubmitBtn]}
                onPress={confirmPromptQty}
              >
                <Text style={styles.modalBtnText}>حفظ الكمية</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: palette.surfaceMuted }]}
                onPress={() => setPromptTarget(null)}
              >
                <Text style={[styles.modalBtnText, { color: palette.textSecondary }]}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Unknown / Ghost Item Capture Modal */}
      <Modal
        visible={Boolean(ghostTarget)}
        transparent
        animationType="slide"
        onRequestClose={() => setGhostTarget(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalContent, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              👻 تسجيل صنف غير معرف ({ghostTarget?.barcode})
            </Text>

            <TouchableOpacity
              style={[
                styles.choicePill,
                { backgroundColor: palette.primarySoftBg, marginBottom: 10, alignSelf: 'center' },
              ]}
              onPress={() => void captureGhostThumbnail()}
            >
              <Text style={{ color: palette.primarySoftText, fontWeight: '700', fontSize: 13 }}>
                {ghostImageBase64 ? '🔄 إعادة التقاط صورة' : '📸 التقاط صورة للمنتج (اختياري)'}
              </Text>
            </TouchableOpacity>

            {ghostImageBase64 && (
              <Image
                source={{ uri: ghostImageBase64 }}
                style={{ width: 90, height: 90, borderRadius: 10, alignSelf: 'center', marginBottom: 8 }}
              />
            )}

            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              placeholder="الاسم المقترح للمنتج..."
              placeholderTextColor="#94a3b8"
              value={ghostName}
              onChangeText={setGhostName}
            />
            <View style={[styles.qtyRow, { flexDirection: RTL_ROW }]}>
              <TextInput
                style={[
                  styles.modalInput,
                  styles.qtyInput,
                  {
                    borderColor: palette.inputBorder,
                    backgroundColor: palette.inputBg,
                    color: palette.text,
                    flex: 1,
                  },
                ]}
                placeholder="السعر (دج)"
                placeholderTextColor="#94a3b8"
                value={ghostPriceDzd}
                onChangeText={setGhostPriceDzd}
                keyboardType="decimal-pad"
              />
              <TextInput
                style={[
                  styles.modalInput,
                  styles.qtyInput,
                  {
                    borderColor: palette.inputBorder,
                    backgroundColor: palette.inputBg,
                    color: palette.text,
                    flex: 1,
                  },
                ]}
                placeholder="الكمية المحصاة"
                placeholderTextColor="#94a3b8"
                value={ghostQtyText}
                onChangeText={setGhostQtyText}
                keyboardType="decimal-pad"
              />
            </View>
            <TextInput
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
              placeholder="ملاحظات إضافية..."
              placeholderTextColor="#94a3b8"
              value={ghostNotes}
              onChangeText={setGhostNotes}
            />
            <View style={[styles.modalActions, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalSubmitBtn]}
                onPress={handleSaveGhostItem}
              >
                <Text style={styles.modalBtnText}>حفظ للمعالجة</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: palette.surfaceMuted }]}
                onPress={() => setGhostTarget(null)}
              >
                <Text style={[styles.modalBtnText, { color: palette.textSecondary }]}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <View
        style={[
          styles.footer,
          {
            backgroundColor: palette.surface,
            borderTopWidth: 1,
            borderTopColor: palette.border,
            flexDirection: RTL_ROW,
          },
        ]}
      >
        {scanMode === 'audit' ? (
          <>
            <Text style={[styles.status, { color: palette.textSecondary }]}>
              بانتظار المزامنة: {pendingCount}
            </Text>
            <TouchableOpacity
              style={[
                styles.syncNowBtn,
                { backgroundColor: palette.primary },
                (pendingCount === 0 || isPushing) && styles.btnDisabled,
              ]}
              onPress={() => void handleSyncNow()}
              disabled={pendingCount === 0 || isPushing}
            >
              {isPushing ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.syncNowText}>مزامنة الآن</Text>
              )}
            </TouchableOpacity>
          </>
        ) : (
          <Text style={[styles.status, { color: palette.textSecondary }]}>
            الوضع الفوري: يرسل المسح مباشرةً لشاشة الكاشير
          </Text>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  permissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  centerText: { textAlign: 'center', fontSize: 15, lineHeight: 22 },
  permBtn: { paddingHorizontal: 22, paddingVertical: 12, borderRadius: 12 },
  header: {
    fontSize: 18,
    fontWeight: 'bold',
    textAlign: 'center',
    paddingTop: 6,
    paddingBottom: 6,
  },
  modeSwitchContainer: {
    marginHorizontal: 16,
    marginBottom: 6,
    borderRadius: 12,
    padding: 4,
    gap: 6,
  },
  modeButton: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeButtonActive: { backgroundColor: '#4f46e5' },
  modeButtonActiveLive: { backgroundColor: '#059669' },
  modeButtonText: { fontSize: 13, fontWeight: '700' },
  modeButtonTextActive: { color: '#fff' },
  sessionRow: {
    marginHorizontal: 16,
    marginBottom: 6,
    gap: 6,
    alignItems: 'center',
  },
  sessionPill: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  sessionPillText: { fontSize: 11, fontWeight: '700', textAlign: 'right' },
  inputModeBtn: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  inputModeText: { fontSize: 11, fontWeight: '700' },
  hudCard: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  hudHeaderRow: { alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  hudTitle: { fontSize: 13, fontWeight: 'bold', textAlign: 'right' },
  hudCountBadge: { fontSize: 12, fontWeight: 'bold' },
  hudDetailsRow: {
    justifyContent: 'space-between',
    marginTop: 4,
  },
  hudBarcode: { fontSize: 11, fontFamily: 'monospace' },
  hudPrice: { fontSize: 12, fontWeight: 'bold' },
  hudQuickRow: {
    marginTop: 8,
    gap: 6,
    flexWrap: 'wrap',
    justifyContent: 'flex-start',
  },
  deltaChip: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  deltaChipText: { fontSize: 12, fontWeight: '700' },
  banner: {
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  bannerText: { fontSize: 11, textAlign: 'center', fontWeight: '600' },
  cameraContainer: { flex: 1, position: 'relative' },
  maskLayer: { ...StyleSheet.absoluteFill, flexDirection: 'column' },
  maskDim: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.48)',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 14,
    gap: 10,
  },
  maskMiddleRow: { flexDirection: 'row', height: 170 },
  maskSide: { flex: 1, backgroundColor: 'rgba(2, 6, 23, 0.48)' },
  maskDimBottom: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.48)',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 16,
  },
  topControls: {
    gap: 10,
    paddingHorizontal: 16,
  },
  zoomRow: {
    gap: 8,
  },
  zoomChip: {
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
  },
  zoomChipActive: { backgroundColor: '#4f46e5' },
  chipBtn: {
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
  },
  chipBtnActive: { backgroundColor: '#d97706' },
  chipBtnWarning: { backgroundColor: '#059669' },
  chipText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  reticle: {
    width: 260,
    height: 170,
    borderWidth: 2.5,
    borderColor: '#4f46e5',
    borderRadius: 16,
    backgroundColor: 'transparent',
  },
  manualEntryBtn: {
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 24,
  },
  manualEntryBtnStatic: {
    backgroundColor: '#334155',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
  },
  manualEntryText: { color: '#fff', fontSize: 13, fontWeight: 'bold' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: {
    borderRadius: 16,
    padding: 20,
    elevation: 5,
  },
  modalTitle: { fontSize: 16, fontWeight: 'bold', marginBottom: 12, textAlign: 'center' },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    fontSize: 14,
    marginBottom: 10,
    textAlign: 'center',
  },
  searchResultsList: {
    maxHeight: 150,
    marginBottom: 10,
  },
  searchResultRow: {
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderBottomWidth: 1,
    alignItems: 'center',
    gap: 8,
  },
  sessionOptionRow: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 6,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  choicePill: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 10,
  },
  qtyRow: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginBottom: 10,
  },
  qtyLabel: { fontSize: 14, fontWeight: 'bold' },
  qtyInput: { width: 100, marginBottom: 0 },
  modalActions: { gap: 10, marginTop: 8 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  modalSubmitBtn: { backgroundColor: '#4f46e5' },
  modalCancelBtn: {},
  modalBtnText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  footer: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  status: { fontSize: 13, fontWeight: '600' },
  syncNowBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    minWidth: 110,
    alignItems: 'center',
  },
  syncNowText: { color: '#fff', fontSize: 13, fontWeight: 'bold' },
  btnDisabled: { opacity: 0.45 },
});
