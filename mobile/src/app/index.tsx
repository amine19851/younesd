import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Camera, CameraView } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';

import { WelcomePairingCard } from '@/components/onboarding/WelcomePairingCard';
import { HardwareScannerWedge } from '@/components/scanner/HardwareScannerWedge';
import {
  ScannerHudCard,
  type LastScannedHudState,
} from '@/components/scanner/ScannerHudCard';
import {
  AuditSessionSheet,
  GhostItemSheet,
  ManualSearchSheet,
  PromptQuantitySheet,
  type PromptTargetState,
} from '@/components/scanner/ScannerModals';
import { ScannerTopHeader } from '@/components/scanner/ScannerTopHeader';
import {
  isBarcodeWithinActiveRoi,
  ScannerViewfinder,
  type BarcodeScanBounds,
  type ReticleFlash,
} from '@/components/scanner/ScannerViewfinder';
import { useActiveCamera } from '@/hooks/useActiveCamera';
import { useAppPalette } from '@/hooks/useAppPalette';
import { useNetworkStatusStore } from '@/services/networkMonitor';
import {
  exchangePairingCode,
  fetchActivePosTerminals,
  fetchMobileExpiringBatches,
  fetchMobilePurchaseOrders,
  pullMobileConfig,
  pushUnsyncedItems,
  sendLiveBarcodeScan,
  type ActivePosTerminalInfo,
} from '@/services/syncService';
import { useCatalogStore, type CatalogProduct } from '@/store/catalogStore';
import { useInventoryStore } from '@/store/inventoryStore';
import { showMobileToast } from '@/store/outboxUiStore';
import { useSettingsStore } from '@/store/settingsStore';
import { AppButton, AppInput, BottomSheet } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { formatDzdCents, parseManualQuantity } from '@/utils/money';
import { isPairingQrString, parseMobileQrPayload } from '@/utils/pairingQr';
import { RTL_ROW } from '@/utils/rtl';
import { playScanFeedbackSound } from '@/utils/scanSound';

export default function ScannerScreen() {
  const router = useRouter();
  const palette = useAppPalette();
  const cameraRef = useRef<CameraView | null>(null);

  const [torchEnabled, setTorchEnabled] = useState(false);
  const resetTorch = useCallback(() => setTorchEnabled(false), []);
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [scanMode, setScanMode] = useState<'audit' | 'live'>('audit');
  const [freeLocation, setFreeLocation] = useState<'shop' | 'warehouse'>('shop');
  const [scanPaused, setScanPaused] = useState(false);
  const [cameraZoom, setCameraZoom] = useState<number>(0);
  const [reticleFlash, setReticleFlash] = useState<ReticleFlash>('idle');
  const [isPushing, setIsPushing] = useState(false);
  const [lastScanned, setLastScanned] = useState<LastScannedHudState | null>(null);
  const [livePosTerminals, setLivePosTerminals] = useState<ActivePosTerminalInfo[]>([]);
  const [selectedTerminalId, setSelectedTerminalId] = useState<string | null>(null);
  const [isCheckingPosTerminals, setIsCheckingPosTerminals] = useState(false);
  const [hudQtyEditOpen, setHudQtyEditOpen] = useState(false);
  const [hudQtyEditText, setHudQtyEditText] = useState('');

  // Bottom sheets state
  const [showManualSheet, setShowManualSheet] = useState(false);
  const [manualBarcode, setManualBarcode] = useState('');
  const [manualQty, setManualQty] = useState('1');
  const [manualSearchResults, setManualSearchResults] = useState<CatalogProduct[]>([]);
  const [resolvedManualQuery, setResolvedManualQuery] = useState('');

  const [showSessionSheet, setShowSessionSheet] = useState(false);
  const [newSessionName, setNewSessionName] = useState('');
  const [newSessionZone, setNewSessionZone] = useState('');
  const [newSessionLocation, setNewSessionLocation] = useState<'shop' | 'warehouse'>('shop');
  const [newSessionMode, setNewSessionMode] = useState<'blind' | 'assisted'>('blind');

  const [promptTarget, setPromptTarget] = useState<PromptTargetState | null>(null);
  const [promptQtyText, setPromptQtyText] = useState('1');
  const [promptUnitMode, setPromptUnitMode] = useState<'units' | 'packs'>('units');

  const [ghostTarget, setGhostTarget] = useState<{ barcode: string; itemId?: string } | null>(null);
  const [ghostCameraPreviewMode, setGhostCameraPreviewMode] = useState(false);
  const [ghostName, setGhostName] = useState('');
  const [ghostPriceDzd, setGhostPriceDzd] = useState('');
  const [ghostQtyText, setGhostQtyText] = useState('1');
  const [ghostNotes, setGhostNotes] = useState('');
  const [ghostImageBase64, setGhostImageBase64] = useState<string | null>(null);
  const [isCapturingGhost, setIsCapturingGhost] = useState(false);

  // Cooldowns + Frame-Release Absence Gate (240ms gap required before re-accepting same barcode) + Live FIFO queue
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastBarcodeRef = useRef<string>('');
  const lastSameTimeRef = useRef<number>(0);
  const lastSameFrameSeenAtRef = useRef<number>(0);
  const lastAnyTimeRef = useRef<number>(0);
  const liveQueueRef = useRef<string[]>([]);
  const liveDrainingRef = useRef(false);

  // Atomic Zustand selectors
  const scannedItems = useInventoryStore(s => s.scannedItems);
  const ghostItems = useInventoryStore(s => s.ghostItems);
  const sessions = useInventoryStore(s => s.sessions);
  const activeSessionId = useInventoryStore(s => s.activeSessionId);
  const scanInputMode = useInventoryStore(s => s.scanInputMode);
  const lastUndoSnapshot = useInventoryStore(s => s.lastUndoSnapshot);
  const addItem = useInventoryStore(s => s.addItem);
  const adjustItemDelta = useInventoryStore(s => s.adjustItemDelta);
  const setQuantityExact = useInventoryStore(s => s.setQuantityExact);
  const undoLastScan = useInventoryStore(s => s.undoLastScan);
  const setScanInputMode = useInventoryStore(s => s.setScanInputMode);
  const openAuditSession = useInventoryStore(s => s.openAuditSession);
  const setActiveSession = useInventoryStore(s => s.setActiveSession);
  const recordGhostItem = useInventoryStore(s => s.recordGhostItem);

  const resolveScannedBarcode = useCatalogStore(s => s.resolveScannedBarcode);
  const searchCatalog = useCatalogStore(s => s.searchCatalog);
  const isCatalogHydrated = useCatalogStore(s => s.isHydrated);

  const serverUrl = useSettingsStore(s => s.serverUrl);
  const apiToken = useSettingsStore(s => s.apiToken);
  const isSettingsHydrated = useSettingsStore(s => s.isHydrated);
  const scaleConfig = useSettingsStore(s => s.scaleConfig);
  const authError = useSettingsStore(s => s.authError);
  const scanSoundEnabled = useSettingsStore(s => s.scanSoundEnabled);
  const setScanSoundEnabled = useSettingsStore(s => s.setScanSoundEnabled);
  const skippedOnboarding = useSettingsStore(s => s.skippedOnboarding);
  const setSkippedOnboarding = useSettingsStore(s => s.setSkippedOnboarding);

  const isOnline = useNetworkStatusStore(s => s.isConnected && s.isInternetReachable !== false);
  const initialPermRequestedRef = useRef(false);

  const isPaired = Boolean(serverUrl && apiToken);
  const showOnboarding = isSettingsHydrated && !isPaired && !skippedOnboarding;

  const anySheetOpen =
    showManualSheet ||
    showSessionSheet ||
    hudQtyEditOpen ||
    Boolean(promptTarget) ||
    (Boolean(ghostTarget) && !ghostCameraPreviewMode);

  // Keep CameraView mounted while sheets open (pausing barcode processing in JS instead)
  // so Android Camera2 & MLKit BarcodeScanner are not torn down/re-allocated on every scan.
  // Hardware camera unmounts cleanly on tab blur, backgrounding, onboarding, 60s idle, or explicit pause.
  const { cameraActive, isScreenFocused, isThermalStandby, wakeCamera, recordCameraActivity } =
    useActiveCamera({
      enabled: !showOnboarding && !scanPaused,
      idleTimeoutMs: 60_000,
      keepAwakeTag: 'younespos-scanner-audit',
      onDeactivate: resetTorch,
    });

  const activeSession = useMemo(
    () => (activeSessionId ? (sessions.find(s => s.id === activeSessionId) ?? null) : null),
    [activeSessionId, sessions]
  );
  const openSessions = useMemo(() => sessions.filter(s => s.status === 'open'), [sessions]);
  const effectiveLocation: 'shop' | 'warehouse' = activeSession?.location ?? freeLocation;
  const showAssistedExpected = Boolean(
    scaleConfig?.allowExpectedStock && activeSession?.countMode === 'assisted'
  );

  const pendingCount = useMemo(
    () =>
      scannedItems.filter(i => !i.isSynced).length +
      ghostItems.filter(g => g.status === 'pending').length,
    [scannedItems, ghostItems]
  );

  const lastScannedItemId = lastScanned?.itemId;
  const activeHudItem = useMemo(
    () => (lastScannedItemId ? scannedItems.find(i => i.id === lastScannedItemId) : undefined),
    [lastScannedItemId, scannedItems]
  );

  const flashReticle = useCallback((state: ReticleFlash) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setReticleFlash(state);
    flashTimerRef.current = setTimeout(() => setReticleFlash('idle'), 600);
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    };
  }, []);

  // Re-check permission whenever screen regains focus without re-running on hasPermission state transitions
  useFocusEffect(
    useCallback(() => {
      let active = true;
      void Camera.getCameraPermissionsAsync()
        .then(async res => {
          if (!active) return;
          if (res.status === 'granted') {
            setHasPermission(true);
          } else if (res.canAskAgain && !initialPermRequestedRef.current) {
            initialPermRequestedRef.current = true;
            const req = await Camera.requestCameraPermissionsAsync();
            if (active) setHasPermission(req.status === 'granted');
          } else {
            setHasPermission(false);
          }
        })
        .catch(() => {
          if (active) setHasPermission(false);
        });
      return () => {
        active = false;
      };
    }, [])
  );

  const requestCameraPermission = async () => {
    try {
      const { status } = await Camera.requestCameraPermissionsAsync();
      setHasPermission(status === 'granted');
    } catch {
      setHasPermission(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const term = (manualBarcode || '').trim();
    if (!showManualSheet || term.length < 2) {
      return;
    }
    const timer = setTimeout(() => {
      void searchCatalog(term, 10)
        .then(rows => {
          if (!cancelled) {
            setManualSearchResults(rows);
            setResolvedManualQuery(term);
          }
        })
        .catch(() => {
          if (!cancelled) setResolvedManualQuery(term);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [manualBarcode, showManualSheet, searchCatalog]);

  const isSearchingManual =
    showManualSheet &&
    manualBarcode.trim().length >= 2 &&
    resolvedManualQuery !== manualBarcode.trim();

  const resolveWithStoreScale = useCallback(
    (barcode: string) =>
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
      ),
    [resolveScannedBarcode, scaleConfig]
  );

  const getExpectedStock = useCallback(
    (prod?: CatalogProduct): number | null => {
      if (!showAssistedExpected || !prod) return null;
      if (effectiveLocation === 'warehouse') {
        return typeof prod.warehouseStock === 'number' ? prod.warehouseStock : null;
      }
      return typeof prod.shopStock === 'number' ? prod.shopStock : null;
    },
    [showAssistedExpected, effectiveLocation]
  );

  const selectedTerminalRef = useRef<string | null>(null);
  useEffect(() => {
    selectedTerminalRef.current = selectedTerminalId;
  }, [selectedTerminalId]);

  const drainLiveQueue = useCallback(async () => {
    if (liveDrainingRef.current) return;
    liveDrainingRef.current = true;
    try {
      while (liveQueueRef.current.length > 0) {
        const nextCode = liveQueueRef.current.shift();
        if (!nextCode) continue;
        const res = await sendLiveBarcodeScan(nextCode, {
          autoDiscoverLan: true,
          requireActivePos: true,
          ...(selectedTerminalRef.current ? { terminalId: selectedTerminalRef.current } : {}),
        });
        if (res.productName) {
          setLastScanned(prev => ({
            name: res.productName!,
            barcode: nextCode,
            price: prev?.price,
          }));
        }
        if (!res.ok) {
          flashReticle('error');
          playScanFeedbackSound('error');
          triggerHaptic('error');
          showMobileToast({ message: res.message, tone: 'danger' });
        } else if (res.found === false) {
          flashReticle('ghost');
          showMobileToast({ message: res.message, tone: 'warning' });
        } else {
          showMobileToast({ message: res.message, tone: 'success', durationMs: 1600 });
        }
      }
    } finally {
      liveDrainingRef.current = false;
    }
  }, [flashReticle]);

  const activeSessionIdVal = activeSession?.id ?? null;

  const findLatestUnsyncedId = useCallback(
    (canonicalBarcode: string) =>
      useInventoryStore
        .getState()
        .scannedItems.find(
          i =>
            !i.isSynced &&
            !i.deadLetterReason &&
            i.barcode === canonicalBarcode &&
            (i.sessionId ?? null) === activeSessionIdVal &&
            (i.location ?? 'shop') === effectiveLocation
        )?.id,
    [activeSessionIdVal, effectiveLocation]
  );

  const processBarcode = useCallback(
    async (data: string) => {
      const cleanBarcode = (data || '').trim();
      if (!cleanBarcode) return;

      // Universal QR recognition: scanning a Desktop pairing QR directly in the main viewfinder
      // immediately executes secure pairing instead of recording JSON as a ghost barcode!
      if (isPairingQrString(cleanBarcode)) {
        const parsedQr = parseMobileQrPayload(cleanBarcode);
        if (parsedQr.kind === 'pairing_v2') {
          setScanPaused(true);
          try {
            showMobileToast({
              message: 'تم التعرف على رمز الاقتران — جاري ربط الهاتف...',
              tone: 'info',
            });
            const exRes = await exchangePairingCode({
              serverUrl: parsedQr.serverUrl,
              pairingCode: parsedQr.pairingCode,
              ...(parsedQr.deviceId ? { deviceId: parsedQr.deviceId } : {}),
              ...(parsedQr.deviceName ? { deviceName: parsedQr.deviceName } : {}),
            });
            if (exRes.ok && exRes.token) {
              const devId = exRes.deviceId || parsedQr.deviceId || '';
              // Sequential config -> catalog -> warehouse sync avoids 4-way memory/SQLite spikes
              await pullMobileConfig({
                serverUrl: parsedQr.serverUrl,
                apiToken: exRes.token,
                deviceId: devId,
              }).catch(() => null);
              const pullRes = await useCatalogStore
                .getState()
                .pullCatalog(parsedQr.serverUrl, exRes.token, devId, {
                  fullSync: true,
                  restartFromZero: true,
                });
              await fetchMobilePurchaseOrders().catch(() => null);
              await fetchMobileExpiringBatches({ days: 90, location: 'all' }).catch(() => null);
              flashReticle('success');
              triggerHaptic('success');
              showMobileToast({
                message: pullRes.success
                  ? `تم ربط الهاتف بنجاح وسحب ${pullRes.count} صنف`
                  : 'تم ربط الهاتف بالحاسوب بنجاح',
                tone: 'success',
              });
            } else {
              flashReticle('error');
              triggerHaptic('error');
              showMobileToast({ message: exRes.message, tone: 'danger' });
            }
          } catch (err) {
            flashReticle('error');
            triggerHaptic('error');
            showMobileToast({
              message: err instanceof Error ? err.message : 'حدث خطأ أثناء الاقتران وسحب الكتالوج',
              tone: 'danger',
            });
          } finally {
            setScanPaused(false);
          }
          return;
        }
        if (parsedQr.kind === 'rejected') {
          flashReticle('error');
          triggerHaptic('warning');
          showMobileToast({ message: parsedQr.message, tone: 'warning' });
          return;
        }
      }

      const resolved =
        resolveWithStoreScale(cleanBarcode) ??
        (await useCatalogStore.getState().resolveScannedBarcodeAsync(
          cleanBarcode,
          scaleConfig
            ? {
                weightPrefixes: scaleConfig.weightPrefixes,
                pricePrefixes: scaleConfig.pricePrefixes,
                validateChecksum: scaleConfig.validateChecksum,
                priceDivisor: scaleConfig.priceDivisor,
              }
            : undefined
        ));
      const catalogProd = resolved?.product;
      const canonicalBarcode = catalogProd?.barcode || cleanBarcode;
      const prodName = catalogProd?.name || 'صنف غير مسجل بالكتالوج';
      const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
      const currency = scaleConfig?.currency || 'DZD';
      const priceText =
        priceCents !== undefined && Number.isFinite(priceCents)
          ? formatDzdCents(priceCents, currency)
          : undefined;
      const expectedStock = getExpectedStock(catalogProd);
      const unitResolved = Boolean(resolved && (resolved.isScale || resolved.packLabel));
      const packUnits = resolved?.packLabel && resolved.qty > 1 ? resolved.qty : undefined;

      if (scanMode === 'live') {
        setLastScanned({
          name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
          barcode: cleanBarcode,
          price: priceText,
        });
        // Optimistic local feedback before LAN HTTP round-trip eliminates perceived lag
        flashReticle(catalogProd ? 'success' : 'ghost');
        playScanFeedbackSound(catalogProd ? 'success' : 'warning');
        triggerHaptic(catalogProd ? 'light' : 'warning');
        liveQueueRef.current.push(cleanBarcode);
        void drainLiveQueue();
        return;
      }

      const addedQty = resolved?.qty && resolved.qty > 0 ? resolved.qty : 1;

      if (scanInputMode === 'prompt_qty') {
        setPromptTarget({
          barcode: cleanBarcode,
          canonicalBarcode,
          name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
          price: priceText,
          initialQty: packUnits ? '1' : String(addedQty),
          packUnits,
          rawBarcode: cleanBarcode,
          unitResolved,
          packLabel: resolved?.packLabel,
          expectedStock,
          isUnknown: !catalogProd,
        });
        setPromptUnitMode(packUnits ? 'packs' : 'units');
        setPromptQtyText(packUnits ? '1' : String(addedQty));
        flashReticle(catalogProd ? 'success' : 'ghost');
        triggerHaptic('success');
        return;
      }

      addItem(canonicalBarcode, addedQty, {
        sessionId: activeSession?.id ?? null,
        location: effectiveLocation,
        rawBarcode: cleanBarcode,
        unitResolved,
        ...(resolved?.packLabel ? { packLabel: resolved.packLabel } : {}),
      });

      const itemId = findLatestUnsyncedId(canonicalBarcode);
      setLastScanned({
        name: resolved?.packLabel ? `${prodName} (${resolved.packLabel})` : prodName,
        barcode: canonicalBarcode,
        price: priceText,
        itemId,
        expectedStock,
        imageUrl: catalogProd?.imageUrl ?? null,
        isUnknown: !catalogProd,
      });

      flashReticle(catalogProd ? 'success' : 'ghost');
      playScanFeedbackSound(catalogProd ? 'success' : 'warning');
      triggerHaptic(catalogProd ? 'success' : 'warning');
      // Silence repetitive success toasts during rapid continuous accumulate scanning;
      // HUD card + green reticle flash + audio/haptic confirm found items immediately.
      if (!catalogProd) {
        const qtyLabel = resolved?.isScale ? `${addedQty} كغ` : `+${addedQty}`;
        showMobileToast({
          message: `صنف غير معرّف (${cleanBarcode}) — أضيف (${qtyLabel})`,
          tone: 'warning',
          durationMs: 2200,
        });
      }
    },
    [
      activeSession?.id,
      addItem,
      drainLiveQueue,
      effectiveLocation,
      findLatestUnsyncedId,
      flashReticle,
      getExpectedStock,
      resolveWithStoreScale,
      scaleConfig,
      scanInputMode,
      scanMode,
    ]
  );

  const handleBarCodeScanned = useCallback(
    ({ data, bounds }: { type: string; data: string; bounds?: BarcodeScanBounds }) => {
      if (scanPaused || !cameraActive || anySheetOpen || ghostCameraPreviewMode) return;
      if (!isBarcodeWithinActiveRoi(bounds)) return;
      const now = Date.now();
      const cleanBarcode = (data || '').trim();
      if (!cleanBarcode) return;
      // Guard against false unknown-product scans before SQLite catalog finishes cold-boot hydration
      if (!isCatalogHydrated && !isPairingQrString(cleanBarcode)) return;

      if (cleanBarcode === lastBarcodeRef.current) {
        const frameGapMs = now - lastSameFrameSeenAtRef.current;
        lastSameFrameSeenAtRef.current = now;
        if (frameGapMs < 240 || now - lastSameTimeRef.current < 520) {
          return;
        }
      } else {
        if (now - lastAnyTimeRef.current < 280) return;
        lastSameFrameSeenAtRef.current = now;
      }
      lastAnyTimeRef.current = now;
      lastBarcodeRef.current = cleanBarcode;
      lastSameTimeRef.current = now;
      recordCameraActivity();

      void processBarcode(cleanBarcode).catch(() => {
        flashReticle('error');
        playScanFeedbackSound('error');
      });
    },
    [
      anySheetOpen,
      cameraActive,
      flashReticle,
      ghostCameraPreviewMode,
      isCatalogHydrated,
      processBarcode,
      recordCameraActivity,
      scanPaused,
    ]
  );

  const handleHardwareWedgeScan = useCallback(
    (code: string) => {
      if (anySheetOpen || ghostCameraPreviewMode || showOnboarding) return;
      const clean = code.trim();
      if (!clean) return;
      if (!isCatalogHydrated && !isPairingQrString(clean)) return;
      recordCameraActivity();
      void processBarcode(clean).catch(() => {
        flashReticle('error');
        playScanFeedbackSound('error');
      });
    },
    [
      anySheetOpen,
      flashReticle,
      ghostCameraPreviewMode,
      isCatalogHydrated,
      processBarcode,
      recordCameraActivity,
      showOnboarding,
    ]
  );

  const handleOpenHudQtyEdit = () => {
    if (!activeHudItem) return;
    setHudQtyEditText(String(activeHudItem.quantity));
    setHudQtyEditOpen(true);
  };

  const handleConfirmHudQtyEdit = () => {
    if (!activeHudItem) return;
    const parsed = parseManualQuantity(hudQtyEditText, activeHudItem.quantity);
    if (parsed === null || parsed < 0) {
      showMobileToast({ message: 'أدخل رقماً صحيحاً أو عشرياً موجباً.', tone: 'danger' });
      return;
    }
    setQuantityExact(activeHudItem.id, parsed);
    playScanFeedbackSound('success');
    triggerHaptic('success');
    setHudQtyEditOpen(false);
  };

  const confirmPromptQty = () => {
    if (!promptTarget) return;
    const rawParsed = parseManualQuantity(promptQtyText, Number(promptTarget.initialQty) || 1);
    if (rawParsed === null || rawParsed <= 0) {
      showMobileToast({ message: 'أدخل كمية صحيحة أكبر من 0.', tone: 'danger' });
      return;
    }
    const finalBaseQty =
      promptTarget.packUnits && promptUnitMode === 'packs'
        ? Number((rawParsed * promptTarget.packUnits).toFixed(3))
        : rawParsed;

    addItem(promptTarget.canonicalBarcode, finalBaseQty, {
      sessionId: activeSession?.id ?? null,
      location: effectiveLocation,
      rawBarcode: promptTarget.rawBarcode,
      unitResolved: promptTarget.unitResolved,
      ...(promptTarget.packLabel ? { packLabel: promptTarget.packLabel } : {}),
    });
    const itemId = findLatestUnsyncedId(promptTarget.canonicalBarcode);
    setLastScanned({
      name: promptTarget.name,
      barcode: promptTarget.canonicalBarcode,
      price: promptTarget.price,
      itemId,
      expectedStock: promptTarget.expectedStock,
      isUnknown: promptTarget.isUnknown,
    });
    triggerHaptic('success');
    showMobileToast({
      message: `تم حفظ ${promptTarget.name} (+${finalBaseQty})`,
      tone: 'success',
    });
    setPromptTarget(null);
  };

  const handleManualSubmit = async () => {
    const clean = (manualBarcode || '').trim();
    if (!clean) {
      showMobileToast({ message: 'يرجى إدخال رقم الباركود أو اختيار صنف.', tone: 'warning' });
      return;
    }

    if (scanMode === 'live') {
      await processBarcode(clean);
    } else {
      const parsedQty = parseManualQuantity(manualQty, 1);
      if (parsedQty === null) {
        showMobileToast({ message: 'أدخل رقماً صحيحاً أو عشرياً موجباً.', tone: 'danger' });
        return;
      }
      const resolved =
        resolveWithStoreScale(clean) ??
        (await useCatalogStore.getState().resolveScannedBarcodeAsync(
          clean,
          scaleConfig
            ? {
                weightPrefixes: scaleConfig.weightPrefixes,
                pricePrefixes: scaleConfig.pricePrefixes,
                validateChecksum: scaleConfig.validateChecksum,
                priceDivisor: scaleConfig.priceDivisor,
              }
            : undefined
        ));
      const catalogProd = resolved?.product;
      const canonicalBarcode = catalogProd?.barcode || clean;
      const packMultiplier = resolved?.packLabel && resolved.qty > 1 ? resolved.qty : 1;
      const effectiveQty =
        resolved?.isScale && parsedQty === 1
          ? resolved.qty
          : Number((parsedQty * packMultiplier).toFixed(3));
      const unitResolved = Boolean(resolved && (resolved.isScale || resolved.packLabel));

      addItem(canonicalBarcode, effectiveQty, {
        sessionId: activeSession?.id ?? null,
        location: effectiveLocation,
        rawBarcode: clean,
        unitResolved,
        ...(resolved?.packLabel ? { packLabel: resolved.packLabel } : {}),
      });
      triggerHaptic('success');
      const currency = scaleConfig?.currency || 'DZD';
      const priceCents = resolved?.totalPriceCents ?? catalogProd?.sellPriceCents;
      const itemId = findLatestUnsyncedId(canonicalBarcode);
      setLastScanned({
        name: resolved?.packLabel
          ? `${catalogProd?.name || clean} (${resolved.packLabel})`
          : catalogProd?.name || 'صنف غير مسجل بالكتالوج',
        barcode: canonicalBarcode,
        price:
          priceCents !== undefined && Number.isFinite(priceCents)
            ? formatDzdCents(priceCents, currency)
            : undefined,
        itemId,
        expectedStock: getExpectedStock(catalogProd),
        isUnknown: !catalogProd,
      });
      showMobileToast({
        message: `تم تسجيل ${catalogProd?.name || clean} (+${effectiveQty})`,
        tone: 'success',
      });
    }

    setManualBarcode('');
    setManualQty('1');
    setManualSearchResults([]);
    setShowManualSheet(false);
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
    setShowSessionSheet(false);
    triggerHaptic('success');
    showMobileToast({
      message: `تم تفعيل جلسة "${sess.name}" (${sess.location === 'warehouse' ? 'المستودع' : 'المحل'})`,
      tone: 'success',
    });
  };

  const openGhostSheetForBarcode = (barcode: string) => {
    const existingItem = activeHudItem?.barcode === barcode ? activeHudItem : undefined;
    setGhostTarget({ barcode, itemId: existingItem?.id });
    setGhostName('');
    setGhostPriceDzd('');
    setGhostQtyText(existingItem ? String(existingItem.quantity) : '1');
    setGhostNotes('');
    setGhostImageBase64(null);
    setGhostCameraPreviewMode(false);
  };

  const captureGhostThumbnail = async () => {
    if (isCapturingGhost) return;
    setIsCapturingGhost(true);
    try {
      const pic = await cameraRef.current?.takePictureAsync({
        base64: false,
        quality: 0.7,
        skipProcessing: true,
      });
      if (pic?.uri) {
        const resized = await ImageManipulator.manipulateAsync(
          pic.uri,
          [{ resize: { width: 640 } }],
          { compress: 0.58, format: ImageManipulator.SaveFormat.JPEG, base64: true }
        );
        if (resized?.base64) {
          setGhostImageBase64(`data:image/jpeg;base64,${resized.base64}`);
          setGhostCameraPreviewMode(false);
          triggerHaptic('success');
          showMobileToast({ message: 'تم التقاط صورة العبوة بنجاح', tone: 'success' });
          return;
        }
      }
      showMobileToast({ message: 'تعذر التقاط صورة في هذا الجهاز.', tone: 'danger' });
      setGhostCameraPreviewMode(false);
    } catch {
      showMobileToast({ message: 'تعذر التقاط الصورة بالكاميرا حالياً.', tone: 'danger' });
      setGhostCameraPreviewMode(false);
    } finally {
      setIsCapturingGhost(false);
    }
  };

  const handleSaveGhostItem = () => {
    if (!ghostTarget) return;
    const priceDzdNum = ghostPriceDzd.trim() ? Number(ghostPriceDzd.replace(',', '.')) : undefined;
    const qtyNum = parseManualQuantity(ghostQtyText, 1) ?? 1;
    recordGhostItem({
      barcode: ghostTarget.barcode,
      sessionId: activeSession?.id ?? null,
      suggestedName: ghostName.trim() || undefined,
      suggestedPriceCents:
        priceDzdNum !== undefined && Number.isFinite(priceDzdNum) && priceDzdNum >= 0
          ? Math.round(priceDzdNum * 100)
          : undefined,
      countedQuantity: qtyNum,
      imageBase64: ghostImageBase64 || undefined,
      notes: ghostNotes.trim() || undefined,
    });
    // Keep local scannedItems quantity synchronized with the ghost item count
    if (ghostTarget.itemId) {
      setQuantityExact(ghostTarget.itemId, qtyNum);
    }
    triggerHaptic('success');
    showMobileToast({
      message: `تم حفظ الصنف غير المعرف (${ghostTarget.barcode}) للمعالجة في الحاسوب`,
      tone: 'warning',
    });
    setGhostTarget(null);
    setGhostCameraPreviewMode(false);
  };

  const handleHudDelta = (delta: number) => {
    if (!lastScanned?.itemId) return;
    if (adjustItemDelta(lastScanned.itemId, delta)) {
      triggerHaptic('light');
    }
  };

  const handleHudUndo = () => {
    const ok = undoLastScan();
    if (ok) {
      // Clear cooldown so user can immediately rescan the corrected barcode
      lastBarcodeRef.current = '';
      lastSameTimeRef.current = 0;
      triggerHaptic('warning');
      showMobileToast({ message: 'تم التراجع عن آخر مسح أو تعديل', tone: 'warning' });
    }
  };

  const handleSyncNow = async () => {
    if (isPushing) return;
    setIsPushing(true);
    const res = await pushUnsyncedItems({ ignoreBackoff: true, autoDiscoverLan: true });
    setIsPushing(false);
    if (res.ok) {
      triggerHaptic('success');
      showMobileToast({
        message:
          res.syncedCount > 0
            ? `تمت مزامنة ${res.syncedCount} عنصر مع الحاسوب بنجاح`
            : 'كل البيانات متزامنة مع الحاسوب',
        tone: 'success',
      });
    } else {
      triggerHaptic('error');
      showMobileToast({
        message: res.error || 'تعذر الاتصال بالخادم — محفوظ محلياً بأمان',
        tone: 'danger',
      });
    }
  };

  const refreshLivePosTerminals = useCallback(async () => {
    if (!isPaired || !isOnline) {
      setLivePosTerminals([]);
      return;
    }
    setIsCheckingPosTerminals(true);
    try {
      const res = await fetchActivePosTerminals();
      setLivePosTerminals(res.ok ? res.terminals : []);
    } finally {
      setIsCheckingPosTerminals(false);
    }
  }, [isOnline, isPaired]);

  useEffect(() => {
    if (scanMode !== 'live') return;
    let active = true;
    void fetchActivePosTerminals()
      .then(res => {
        if (active) {
          setLivePosTerminals(res.ok ? res.terminals : []);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [scanMode, isOnline, isPaired]);

  const handleChangeScanMode = (nextMode: 'audit' | 'live') => {
    if (nextMode === 'live' && !isOnline) {
      Alert.alert(
        'وضع الكاشير الفوري يتطلب Wi-Fi',
        'الهاتف غير متصل بالخادم حالياً. هل تريد الانتقال لوضع الكاشير الفوري على أي حال؟',
        [
          { text: 'إلغاء', style: 'cancel' },
          { text: 'انتقال', onPress: () => setScanMode('live') },
        ]
      );
      return;
    }
    setScanMode(nextMode);
  };

  if (showOnboarding) {
    return (
      <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
        <WelcomePairingCard
          onStartQrPairing={() => router.push({ pathname: '/settings', params: { autoScanQr: '1' } })}
          onContinueOffline={() => setSkippedOnboarding(true)}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <ScannerTopHeader
        isOnline={isOnline}
        pendingCount={pendingCount}
        isPushing={isPushing}
        authError={authError}
        scanMode={scanMode}
        onChangeScanMode={handleChangeScanMode}
        activeSession={activeSession}
        freeLocation={freeLocation}
        onToggleFreeLocation={() =>
          setFreeLocation(prev => (prev === 'shop' ? 'warehouse' : 'shop'))
        }
        scanInputMode={scanInputMode}
        onToggleScanInputMode={() =>
          setScanInputMode(scanInputMode === 'accumulate' ? 'prompt_qty' : 'accumulate')
        }
        onOpenSessionSheet={() => setShowSessionSheet(true)}
        onSyncNow={() => void handleSyncNow()}
        onOpenSettings={() => router.push('/settings')}
        livePosTerminals={livePosTerminals}
        selectedTerminalId={selectedTerminalId}
        onSelectTerminal={setSelectedTerminalId}
        isCheckingPosTerminals={isCheckingPosTerminals}
        onRefreshPosTerminals={() => void refreshLivePosTerminals()}
        scanSoundEnabled={scanSoundEnabled}
        onToggleScanSound={() => setScanSoundEnabled(!scanSoundEnabled)}
      />

      <HardwareScannerWedge
        enabled={isScreenFocused && !anySheetOpen && !ghostCameraPreviewMode && !showOnboarding}
        onScan={handleHardwareWedgeScan}
      />

      <ScannerViewfinder
        cameraRef={cameraRef}
        hasPermission={hasPermission}
        cameraActive={cameraActive}
        scanningActive={cameraActive && !scanPaused && !anySheetOpen && !ghostCameraPreviewMode}
        cameraZoom={cameraZoom}
        onChangeZoom={setCameraZoom}
        torchEnabled={torchEnabled}
        onToggleTorch={() => setTorchEnabled(prev => !prev)}
        scanPaused={scanPaused}
        onTogglePause={() => setScanPaused(prev => !prev)}
        isThermalStandby={isThermalStandby}
        onWakeCamera={wakeCamera}
        reticleFlash={reticleFlash}
        onBarcodeScanned={handleBarCodeScanned}
        onRequestPermission={() => void requestCameraPermission()}
        onOpenManual={() => setShowManualSheet(true)}
        ghostPreviewMode={ghostCameraPreviewMode}
        isCapturingGhost={isCapturingGhost}
        onCaptureGhostPhoto={() => void captureGhostThumbnail()}
        onCancelGhostPhoto={() => setGhostCameraPreviewMode(false)}
        bottomOverlay={
          <ScannerHudCard
            lastScanned={lastScanned}
            activeHudItem={activeHudItem}
            scanMode={scanMode}
            serverUrl={serverUrl}
            hasUndo={Boolean(lastUndoSnapshot)}
            onAdjustDelta={handleHudDelta}
            onPressQuantity={handleOpenHudQtyEdit}
            onUndo={handleHudUndo}
            onOpenGhostCapture={openGhostSheetForBarcode}
            onOpenManual={() => setShowManualSheet(true)}
          />
        }
      />

      <ManualSearchSheet
        visible={showManualSheet}
        onClose={() => setShowManualSheet(false)}
        scanMode={scanMode}
        manualBarcode={manualBarcode}
        onChangeManualBarcode={val => {
          setManualBarcode(val);
          if (val.trim().length < 2) setManualSearchResults([]);
        }}
        manualQty={manualQty}
        onChangeManualQty={setManualQty}
        searchResults={manualSearchResults}
        isSearching={isSearchingManual}
        currency={scaleConfig?.currency || 'DZD'}
        onPickCatalogProduct={prod => {
          setManualBarcode(prod.barcode || '');
          setManualSearchResults([]);
        }}
        onSubmit={() => void handleManualSubmit()}
      />

      <AuditSessionSheet
        visible={showSessionSheet}
        onClose={() => setShowSessionSheet(false)}
        openSessions={openSessions}
        activeSessionId={activeSessionId}
        allowExpectedStock={Boolean(scaleConfig?.allowExpectedStock)}
        onSelectSession={setActiveSession}
        newSessionName={newSessionName}
        onChangeNewSessionName={setNewSessionName}
        newSessionZone={newSessionZone}
        onChangeNewSessionZone={setNewSessionZone}
        newSessionLocation={newSessionLocation}
        onChangeNewSessionLocation={setNewSessionLocation}
        newSessionMode={newSessionMode}
        onChangeNewSessionMode={setNewSessionMode}
        onCreateSession={handleOpenNewSession}
      />

      <PromptQuantitySheet
        target={promptTarget}
        qtyText={promptQtyText}
        onChangeQtyText={setPromptQtyText}
        unitMode={promptUnitMode}
        onChangeUnitMode={setPromptUnitMode}
        onCancel={() => setPromptTarget(null)}
        onConfirm={confirmPromptQty}
      />

      <GhostItemSheet
        visible={Boolean(ghostTarget) && !ghostCameraPreviewMode}
        barcode={ghostTarget?.barcode || ''}
        ghostName={ghostName}
        onChangeGhostName={setGhostName}
        ghostPriceDzd={ghostPriceDzd}
        onChangeGhostPriceDzd={setGhostPriceDzd}
        ghostQtyText={ghostQtyText}
        onChangeGhostQtyText={setGhostQtyText}
        ghostNotes={ghostNotes}
        onChangeGhostNotes={setGhostNotes}
        ghostImageBase64={ghostImageBase64}
        onClearImage={() => setGhostImageBase64(null)}
        onOpenCameraPreview={() => setGhostCameraPreviewMode(true)}
        onClose={() => {
          setGhostTarget(null);
          setGhostCameraPreviewMode(false);
        }}
        onSave={handleSaveGhostItem}
      />
      <BottomSheet
        visible={hudQtyEditOpen}
        onClose={() => setHudQtyEditOpen(false)}
        title="تعديل الكمية مباشرة"
        subtitle={lastScanned?.name || activeHudItem?.barcode || ''}
        footer={
          <View style={[styles.qtyEditFooter, { flexDirection: RTL_ROW }]}>
            <AppButton
              label="إلغاء"
              variant="secondary"
              onPress={() => setHudQtyEditOpen(false)}
              style={styles.flexOne}
            />
            <AppButton
              label="حفظ الكمية"
              icon="check"
              variant="primary"
              onPress={handleConfirmHudQtyEdit}
              style={styles.flexTwo}
            />
          </View>
        }
      >
        <AppInput
          label="الكمية الإجمالية الجديدة"
          value={hudQtyEditText}
          onChangeText={setHudQtyEditText}
          keyboardType="decimal-pad"
          ltr
          mono
          autoFocus
          selectTextOnFocus
          placeholder="0"
        />
      </BottomSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  qtyEditFooter: {
    gap: 10,
  },
  flexOne: {
    flex: 1,
  },
  flexTwo: {
    flex: 2,
  },
});
