import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { Camera, CameraView } from 'expo-camera';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useActiveCamera } from '@/hooks/useActiveCamera';
import { useAppPalette } from '@/hooks/useAppPalette';
import { useNetworkStatusStore } from '@/services/networkMonitor';
import {
  flushPendingOcrQueue,
  sendPhoneOcrInvoice,
  type PhoneOcrExtractedLine,
} from '@/services/syncService';
import { useOcrQueueStore } from '@/store/ocrQueueStore';
import { showMobileToast } from '@/store/outboxUiStore';
import { useSettingsStore } from '@/store/settingsStore';
import {
  AppButton,
  AppCard,
  AppIcon,
  AppInput,
  AppText,
  SegmentedControl,
  StatusBadge,
} from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { playScanFeedbackSound } from '@/utils/scanSound';
import { RTL_ROW } from '@/utils/rtl';

const MAX_OCR_CAPTURE_PAGES = 5;

export default function MobileOcrScreen() {
  const palette = useAppPalette();
  const cameraRef = useRef<CameraView | null>(null);

  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [mode, setMode] = useState<'camera' | 'text'>('camera');
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [invoiceText, setInvoiceText] = useState('');
  const [capturedPages, setCapturedPages] = useState<Array<{ uri: string; base64: string }>>([]);
  const [isAddingExtraPage, setIsAddingExtraPage] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [stageLabel, setStageLabel] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{
    ok: boolean;
    message: string;
    draftId?: number;
    supplierName?: string;
    productCount?: number;
    productsPreview?: PhoneOcrExtractedLine[];
    duplicateInvoiceWarning?: string;
    itemsSumMismatch?: boolean;
  } | null>(null);

  const authError = useSettingsStore(s => s.authError);
  const pendingDrafts = useOcrQueueStore(s => s.pendingDrafts);
  const enqueueOcrDraft = useOcrQueueStore(s => s.enqueueOcrDraft);
  const removeOcrDraft = useOcrQueueStore(s => s.removeOcrDraft);
  const resetOcrDraftForRetry = useOcrQueueStore(s => s.resetOcrDraftForRetry);
  const isOnline = useNetworkStatusStore(s => s.isConnected && s.isInternetReachable !== false);
  const initialPermRequestedRef = useRef(false);

  const showingPreview = capturedPages.length > 0 && !isAddingExtraPage;
  const latestPreviewUri = capturedPages[capturedPages.length - 1]?.uri ?? null;

  const resetTorch = useCallback(() => setTorchEnabled(false), []);
  const { cameraActive } = useActiveCamera({
    enabled: mode === 'camera' && !showingPreview,
    keepAwakeTag: 'younespos-ocr-invoice',
    onDeactivate: resetTorch,
  });

  const effectiveCameraReady = cameraActive && cameraReady;
  useEffect(() => {
    if (!cameraActive) return;
    return () => {
      setCameraReady(false);
    };
  }, [cameraActive]);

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

  const compressInvoiceImage = async (uri: string): Promise<{ uri: string; base64: string }> => {
    const manipulated = await ImageManipulator.manipulateAsync(uri, [{ resize: { width: 1600 } }], {
      compress: 0.78,
      format: ImageManipulator.SaveFormat.JPEG,
      base64: true,
    });
    if (!manipulated.base64) {
      throw new Error('تعذر ضغط بيانات الصورة.');
    }
    return { uri: manipulated.uri, base64: manipulated.base64 };
  };

  const handleCapturePreview = async () => {
    if (!cameraRef.current || !effectiveCameraReady || isProcessing) return;
    if (capturedPages.length >= MAX_OCR_CAPTURE_PAGES) {
      showMobileToast({
        message: `الحد الأقصى للفاتورة الواحدة هو ${MAX_OCR_CAPTURE_PAGES} صفحات.`,
        tone: 'warning',
      });
      return;
    }
    setIsProcessing(true);
    setStageLabel('1/2 جاري التقاط وتحسين وضوح الفاتورة...');
    setLastResult(null);
    try {
      // skipProcessing: true avoids double 48MP Bitmap decode/rotate in Android Java Heap (OOM);
      // ImageManipulator then performs single-pass EXIF-aware downscale to 1600px.
      const photo = await cameraRef.current.takePictureAsync({
        quality: 0.85,
        skipProcessing: true,
      });
      if (!photo?.uri) {
        setLastResult({ ok: false, message: 'تعذر التقاط الصورة، حاول مرة أخرى.' });
        return;
      }
      const compressed = await compressInvoiceImage(photo.uri);
      setCapturedPages(prev => [...prev, compressed]);
      setIsAddingExtraPage(false);
      playScanFeedbackSound('success');
      triggerHaptic('success');
      showMobileToast({
        message: `تم التقاط الصفحة (${capturedPages.length + 1}/${MAX_OCR_CAPTURE_PAGES}) — راجعها أو أضف صفحة أخرى`,
        tone: 'info',
      });
    } catch (err) {
      setLastResult({
        ok: false,
        message: err instanceof Error ? err.message : 'حدث خطأ أثناء التقاط الصورة.',
      });
    } finally {
      setStageLabel(null);
      setIsProcessing(false);
    }
  };

  const handlePickFromGallery = async () => {
    if (isProcessing) return;
    if (capturedPages.length >= MAX_OCR_CAPTURE_PAGES) {
      showMobileToast({
        message: `الحد الأقصى للفاتورة الواحدة هو ${MAX_OCR_CAPTURE_PAGES} صفحات.`,
        tone: 'warning',
      });
      return;
    }
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showMobileToast({ message: 'إذن الوصول إلى المعرض غير ممنوح.', tone: 'warning' });
        return;
      }
      const remainingSlots = Math.max(1, MAX_OCR_CAPTURE_PAGES - capturedPages.length);
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.9,
        allowsMultipleSelection: remainingSlots > 1,
        selectionLimit: remainingSlots,
      });
      const selectedAssets = (picked.assets ?? [])
        .filter(a => Boolean(a?.uri))
        .slice(0, remainingSlots);
      if (picked.canceled || selectedAssets.length === 0) return;
      setIsProcessing(true);
      const compressedPages: Array<{ uri: string; base64: string }> = [];
      for (let i = 0; i < selectedAssets.length; i += 1) {
        setStageLabel(
          selectedAssets.length > 1
            ? `جاري ضغط صور الفاتورة (${i + 1}/${selectedAssets.length})...`
            : 'جاري ضغط صورة الفاتورة المختارة...'
        );
        compressedPages.push(await compressInvoiceImage(selectedAssets[i]!.uri));
      }
      setCapturedPages(prev => [...prev, ...compressedPages].slice(0, MAX_OCR_CAPTURE_PAGES));
      setIsAddingExtraPage(false);
      setLastResult(null);
      playScanFeedbackSound('success');
      triggerHaptic('success');
    } catch (err) {
      setLastResult({
        ok: false,
        message: err instanceof Error ? err.message : 'تعذر قراءة الصورة من المعرض.',
      });
    } finally {
      setStageLabel(null);
      setIsProcessing(false);
    }
  };

  const confirmDiscardQueueDraft = (draftId: string) => {
    Alert.alert(
      'حذف فاتورة من الطابور',
      'هل أنت متأكد من حذف هذه الفاتورة المعلّقة نهائياً قبل إرسالها للحاسوب؟',
      [
        { text: 'إلغاء', style: 'cancel' },
        {
          text: 'حذف',
          style: 'destructive',
          onPress: () => {
            removeOcrDraft(draftId);
            triggerHaptic('warning');
            showMobileToast({ message: 'تم حذف الفاتورة من الطابور.', tone: 'info' });
          },
        },
      ]
    );
  };

  const handleFlushQueuedOcr = async () => {
    if (isProcessing || pendingDrafts.length === 0) return;
    if (!isOnline) {
      showMobileToast({
        message: 'لا يوجد اتصال حالياً — ستُرسل الفواتير المعلّقة تلقائياً فور عودة Wi-Fi.',
        tone: 'warning',
      });
      return;
    }
    setIsProcessing(true);
    setStageLabel(`جاري إرسال ${pendingDrafts.length} فاتورة من طابور الأوفلاين...`);
    try {
      const res = await flushPendingOcrQueue();
      if (res.sentCount > 0) {
        triggerHaptic('success');
        if (res.lastResult) {
          setLastResult({
            ok: true,
            message: res.lastResult.message,
            draftId: res.lastResult.draftId,
            supplierName: res.lastResult.supplierName,
            productCount: res.lastResult.productCount,
            productsPreview: res.lastResult.productsPreview,
          });
        }
        showMobileToast({
          message:
            res.remainingCount === 0
              ? `تم إرسال وتحليل ${res.sentCount} فاتورة معلّقة بنجاح`
              : `تم إرسال ${res.sentCount} وبقي ${res.remainingCount} في الطابور`,
          tone: 'success',
        });
      } else if (res.error) {
        playScanFeedbackSound('error');
        triggerHaptic('error');
        showMobileToast({ message: res.error, tone: 'danger' });
      }
    } finally {
      setStageLabel(null);
      setIsProcessing(false);
    }
  };

  const handleSendCompressedImage = async () => {
    if (capturedPages.length === 0 || isProcessing) return;
    const allBase64 = capturedPages.map(p => p.base64);
    const firstBase64 = allBase64[0]!;
    if (!isOnline) {
      const queued = enqueueOcrDraft({
        mode: 'image',
        imageBase64: firstBase64,
        ...(allBase64.length > 1 ? { imagesBase64: allBase64 } : {}),
        mimeType: 'image/jpeg',
      });
      if (queued.ok) {
        playScanFeedbackSound('warning');
        triggerHaptic('success');
        setCapturedPages([]);
        setIsAddingExtraPage(false);
        setLastResult({
          ok: true,
          message: `تم حفظ الفاتورة (${allBase64.length} صفحة) في طابور الإرسال التلقائي — ستُرفع للحاسوب فور عودة Wi-Fi.`,
        });
        showMobileToast({
          message: 'حُفظت الفاتورة في طابور الأوفلاين — يمكنك تصوير الفاتورة التالية الآن',
          tone: 'info',
        });
      } else {
        playScanFeedbackSound('error');
        triggerHaptic('error');
        showMobileToast({ message: queued.error || 'تعذر الحفظ في الطابور', tone: 'danger' });
      }
      return;
    }
    setIsProcessing(true);
    setStageLabel(
      allBase64.length > 1
        ? `2/2 جاري إرسال وتحليل ${allBase64.length} صفحات للفاتورة بالذكاء الاصطناعي...`
        : '2/2 جاري إرسال الفاتورة واستخراج الأصناف بالذكاء الاصطناعي...'
    );
    setLastResult(null);
    try {
      const res = await sendPhoneOcrInvoice({
        ...(allBase64.length > 1
          ? { images: allBase64.map(img => ({ image: img, mimeType: 'image/jpeg' })) }
          : { imageBase64: firstBase64 }),
        mimeType: 'image/jpeg',
        autoDiscoverLan: true,
      });
      if (res.ok) {
        setLastResult({
          ok: true,
          message: res.message,
          draftId: res.draftId,
          supplierName: res.supplierName,
          productCount: res.productCount,
          productsPreview: res.productsPreview,
          duplicateInvoiceWarning: res.duplicateInvoiceWarning,
          itemsSumMismatch: res.itemsSumMismatch,
        });
        playScanFeedbackSound('checkout');
        triggerHaptic('success');
        showMobileToast({ message: 'تم تحليل الفاتورة وإرسالها للحاسوب بنجاح', tone: 'success' });
        setCapturedPages([]);
        setIsAddingExtraPage(false);
      } else if (res.networkFailure) {
        const queued = enqueueOcrDraft({
          mode: 'image',
          imageBase64: firstBase64,
          ...(allBase64.length > 1 ? { imagesBase64: allBase64 } : {}),
          mimeType: 'image/jpeg',
        });
        playScanFeedbackSound('warning');
        triggerHaptic('warning');
        if (queued.ok) {
          setCapturedPages([]);
          setIsAddingExtraPage(false);
          setLastResult({
            ok: false,
            message: 'تعذر الوصول للخادم الآن — تم حفظ الفاتورة في طابور الأوفلاين لإرسالها تلقائياً.',
          });
          showMobileToast({
            message: 'انقطع الاتصال — حُفظت الفاتورة تلقائياً في الطابور',
            tone: 'warning',
          });
        } else {
          setLastResult({ ok: false, message: res.message });
        }
      } else {
        setLastResult({ ok: false, message: res.message });
        triggerHaptic('error');
      }
    } finally {
      setStageLabel(null);
      setIsProcessing(false);
    }
  };

  const handleSendText = async () => {
    if (isProcessing || !invoiceText.trim()) return;
    if (!isOnline) {
      const queued = enqueueOcrDraft({ mode: 'text', text: invoiceText.trim() });
      if (queued.ok) {
        triggerHaptic('success');
        setInvoiceText('');
        setLastResult({
          ok: true,
          message: 'تم حفظ نص الفاتورة في طابور الأوفلاين — سيُرسل للحاسوب فور عودة Wi-Fi.',
        });
        showMobileToast({ message: 'حُفظ نص الفاتورة في طابور الإرسال التلقائي', tone: 'info' });
      } else {
        triggerHaptic('error');
        showMobileToast({ message: queued.error || 'تعذر الحفظ في الطابور', tone: 'danger' });
      }
      return;
    }
    setIsProcessing(true);
    setStageLabel('جاري تحليل نص الفاتورة وإرساله للحاسوب...');
    setLastResult(null);
    try {
      const res = await sendPhoneOcrInvoice({ text: invoiceText, autoDiscoverLan: true });
      if (res.ok) {
        setLastResult({
          ok: true,
          message: res.message,
          draftId: res.draftId,
          supplierName: res.supplierName,
          productCount: res.productCount,
          productsPreview: res.productsPreview,
        });
        playScanFeedbackSound('checkout');
        triggerHaptic('success');
        showMobileToast({ message: 'تم إرسال مسودة الفاتورة إلى الحاسوب', tone: 'success' });
        setInvoiceText('');
      } else if (res.networkFailure) {
        const queued = enqueueOcrDraft({ mode: 'text', text: invoiceText.trim() });
        playScanFeedbackSound('warning');
        triggerHaptic('warning');
        if (queued.ok) {
          setInvoiceText('');
          setLastResult({
            ok: false,
            message: 'انقطع الاتصال — تم حفظ النص في طابور الأوفلاين لإرساله تلقائياً.',
          });
        } else {
          setLastResult({ ok: false, message: res.message });
        }
      } else {
        setLastResult({ ok: false, message: res.message });
        triggerHaptic('error');
      }
    } finally {
      setStageLabel(null);
      setIsProcessing(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <View
        style={[
          styles.header,
          { backgroundColor: palette.surface, borderBottomColor: palette.border },
        ]}
      >
        <View style={[styles.headerRow, { flexDirection: RTL_ROW }]}>
          <View style={styles.flexOne}>
            <AppText variant="title">مسح فواتير الموردين</AppText>
            <AppText variant="caption" tone="muted">
              تصوير الفاتورة وإرسال مسودة الشراء مباشرة إلى الحاسوب
            </AppText>
          </View>
          <StatusBadge
            label={isOnline ? 'متصل' : 'أوفلاين'}
            tone={isOnline ? 'emerald' : 'amber'}
            dot
          />
        </View>

        {authError ? (
          <AppCard variant="danger" style={styles.bannerCard}>
            <AppText variant="captionBold" style={{ color: palette.dangerSoftText }}>
              {authError.message}
            </AppText>
          </AppCard>
        ) : null}

        <SegmentedControl
          value={mode}
          onChange={setMode}
          options={[
            { value: 'camera', label: 'تصوير / معرض', icon: 'camera' },
            { value: 'text', label: 'إدخال نصي', icon: 'edit' },
          ]}
        />

        {stageLabel ? (
          <AppCard variant="primary" style={styles.bannerCard}>
            <View style={[styles.stageRow, { flexDirection: RTL_ROW }]}>
              <ActivityIndicator size="small" color={palette.primary} />
              <AppText variant="captionBold" tone="primary" style={styles.flexOne}>
                {stageLabel}
              </AppText>
            </View>
          </AppCard>
        ) : null}

        {pendingDrafts.length > 0 ? (
          <AppCard variant="amber" accentColor={palette.amber} style={styles.bannerCard}>
            <View style={[styles.queueRow, { flexDirection: RTL_ROW }]}>
              <View style={styles.flexOne}>
                <AppText variant="captionBold" style={{ color: palette.amberSoftText }}>
                  طابور الأوفلاين: {pendingDrafts.length} فاتورة بانتظار الإرسال
                </AppText>
              </View>
              <AppButton
                label="إرسال الكل"
                icon="sync"
                variant="primary"
                compact
                loading={isProcessing}
                onPress={() => void handleFlushQueuedOcr()}
              />
            </View>
            <View style={styles.queueDraftsList}>
              {pendingDrafts.map((draft, idx) => (
                <View
                  key={draft.id}
                  style={[
                    styles.queueDraftItem,
                    {
                      flexDirection: RTL_ROW,
                      borderColor: draft.permanentFailed
                        ? palette.dangerSoftBorder
                        : palette.amberSoftBorder,
                      backgroundColor: palette.surface,
                    },
                  ]}
                >
                  <View style={styles.flexOne}>
                    <AppText variant="micro" numberOfLines={1}>
                      #{idx + 1} •{' '}
                      {draft.mode === 'text'
                        ? 'فاتورة نصية'
                        : draft.imagesBase64 && draft.imagesBase64.length > 1
                          ? `فاتورة مصوّرة (${draft.imagesBase64.length} صفحات)`
                          : 'فاتورة مصوّرة'}
                    </AppText>
                    {draft.lastError ? (
                      <AppText
                        variant="micro"
                        tone={draft.permanentFailed ? 'danger' : 'muted'}
                        numberOfLines={1}
                      >
                        {draft.permanentFailed ? 'توقف: ' : ''}
                        {draft.lastError}
                      </AppText>
                    ) : null}
                  </View>
                  {draft.permanentFailed ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="إعادة محاولة إرسال الفاتورة"
                      onPress={() => {
                        resetOcrDraftForRetry(draft.id);
                        void handleFlushQueuedOcr();
                      }}
                      style={styles.queueActionBtn}
                    >
                      <AppIcon name="refresh" size={18} color={palette.primary} />
                    </Pressable>
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="حذف الفاتورة من الطابور"
                    onPress={() => confirmDiscardQueueDraft(draft.id)}
                    style={styles.queueActionBtn}
                  >
                    <AppIcon name="delete" size={18} color={palette.danger} />
                  </Pressable>
                </View>
              ))}
            </View>
          </AppCard>
        ) : null}

        {lastResult ? (
          <AppCard
            variant={lastResult.ok ? 'default' : 'danger'}
            accentColor={lastResult.ok ? palette.emerald : palette.danger}
            style={styles.bannerCard}
          >
            <AppText
              variant="captionBold"
              style={{
                color: lastResult.ok ? palette.emeraldSoftText : palette.dangerSoftText,
              }}
            >
              {lastResult.message}
            </AppText>
            {lastResult.duplicateInvoiceWarning ? (
              <StatusBadge label={lastResult.duplicateInvoiceWarning} tone="danger" icon="warning" />
            ) : null}
            {lastResult.itemsSumMismatch ? (
              <StatusBadge
                label="تنبيه: يوجد فرق حسابي بين مجموع الأسطر والإجمالي — راجعها على الحاسوب"
                tone="amber"
                icon="warning"
              />
            ) : null}
            {lastResult.ok && lastResult.productsPreview && lastResult.productsPreview.length > 0 ? (
              <View style={styles.previewLinesWrap}>
                {lastResult.productsPreview.map((line, idx) => (
                  <View key={`${line.name}-${idx}`} style={[styles.previewLineRow, { flexDirection: RTL_ROW }]}>
                    <AppText variant="micro" numberOfLines={1} style={styles.flexOne}>
                      • {line.name}
                    </AppText>
                    {line.matchType ? (
                      <StatusBadge
                        label={line.matchType === 'new' ? 'جديد' : 'مطابق'}
                        tone={line.matchType === 'new' ? 'amber' : 'sky'}
                      />
                    ) : null}
                    {line.quantity !== undefined ? (
                      <StatusBadge label={`×${line.quantity}`} tone="primary" />
                    ) : null}
                    {line.unitPrice !== undefined ? (
                      <StatusBadge label={`${line.unitPrice} دج`} tone="emerald" />
                    ) : null}
                  </View>
                ))}
              </View>
            ) : null}
          </AppCard>
        ) : null}
      </View>

      {mode === 'camera' ? (
        <View style={styles.cameraArea}>
          {showingPreview && latestPreviewUri ? (
            <View style={styles.previewWrap}>
              <Image
                source={{ uri: latestPreviewUri }}
                style={styles.previewImg}
                resizeMode="contain"
              />
              {capturedPages.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={[styles.pagesStrip, { backgroundColor: palette.surface }]}
                  contentContainerStyle={[styles.pagesStripContent, { flexDirection: RTL_ROW }]}
                >
                  {capturedPages.map((pg, idx) => (
                    <View key={`${pg.uri}-${idx}`} style={styles.pageThumbWrap}>
                      <Image source={{ uri: pg.uri }} style={styles.pageThumbImg} />
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`حذف الصفحة ${idx + 1}`}
                        onPress={() =>
                          setCapturedPages(prev => prev.filter((_, i) => i !== idx))
                        }
                        style={styles.pageThumbRemove}
                      >
                        <AppIcon name="close" size={14} color="#ffffff" />
                      </Pressable>
                    </View>
                  ))}
                  {capturedPages.length < MAX_OCR_CAPTURE_PAGES ? (
                    <AppButton
                      label={`+ صفحة (${capturedPages.length}/${MAX_OCR_CAPTURE_PAGES})`}
                      icon="camera"
                      variant="soft"
                      compact
                      onPress={() => setIsAddingExtraPage(true)}
                    />
                  ) : null}
                </ScrollView>
              ) : null}
              <View style={[styles.previewDock, { flexDirection: RTL_ROW, backgroundColor: palette.surface, borderTopColor: palette.border }]}>
                <AppButton
                  label="مسح الكل"
                  icon="refresh"
                  variant="secondary"
                  disabled={isProcessing}
                  onPress={() => {
                    setCapturedPages([]);
                    setIsAddingExtraPage(false);
                  }}
                  style={styles.flexOne}
                />
                <AppButton
                  label={
                    isOnline
                      ? capturedPages.length > 1
                        ? `إرسال (${capturedPages.length} صفحات)`
                        : 'إرسال وتحليل'
                      : 'حفظ في الطابور'
                  }
                  icon="check"
                  variant="primary"
                  loading={isProcessing}
                  onPress={() => void handleSendCompressedImage()}
                  style={styles.flexTwo}
                />
              </View>
            </View>
          ) : hasPermission === false ? (
            <View style={styles.centerBox}>
              <AppIcon name="camera" size={38} color={palette.primary} />
              <AppText variant="section" align="center">
                إذن الكاميرا مطلوب لتصوير الفواتير
              </AppText>
              <AppButton label="منح إذن الكاميرا" icon="camera" onPress={() => void requestCameraPermission()} />
              <AppButton
                label="اختيار صورة من المعرض"
                icon="gallery"
                variant="secondary"
                onPress={() => void handlePickFromGallery()}
              />
            </View>
          ) : (
            <View style={styles.cameraBox}>
              {cameraActive ? (
                <CameraView
                  ref={cameraRef}
                  facing="back"
                  enableTorch={torchEnabled}
                  onCameraReady={() => setCameraReady(true)}
                  onMountError={() => setCameraReady(false)}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}

              {/* Top Torch Control */}
              <View style={styles.cameraTopBar}>
                <Pressable
                  onPress={() => {
                    triggerHaptic('light');
                    setTorchEnabled(prev => !prev);
                  }}
                  style={[styles.torchPill, { flexDirection: RTL_ROW }]}
                >
                  <AppIcon
                    name={torchEnabled ? 'flashOn' : 'flashOff'}
                    size={17}
                    color={torchEnabled ? '#fde047' : '#ffffff'}
                  />
                  <AppText variant="captionBold" tone="inverse">
                    {torchEnabled ? 'إيقاف الفلاش' : 'إضاءة الفاتورة'}
                  </AppText>
                </Pressable>
              </View>

              {/* Document Framing Guide */}
              <View pointerEvents="none" style={styles.docGuideWrap}>
                <View style={styles.docGuideFrame}>
                  <AppText variant="micro" tone="inverse" align="center" style={styles.docHint}>
                    ضع الفاتورة داخل الإطار بوضوح
                  </AppText>
                </View>
              </View>

              {/* Bottom Shutter + Gallery Bar */}
              <View style={[styles.shutterBar, { flexDirection: RTL_ROW }]}>
                <AppButton
                  label="المعرض"
                  icon="gallery"
                  variant="secondary"
                  disabled={isProcessing}
                  onPress={() => void handlePickFromGallery()}
                  style={styles.flexOne}
                />
                <AppButton
                  label={effectiveCameraReady ? 'التقاط الفاتورة' : 'جاري تهيئة الكاميرا...'}
                  icon="camera"
                  variant="primary"
                  loading={isProcessing}
                  disabled={!effectiveCameraReady || isProcessing}
                  onPress={() => void handleCapturePreview()}
                  style={styles.flexTwo}
                />
              </View>
            </View>
          )}
        </View>
      ) : (
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.flexOne}
        >
          <ScrollView
            contentContainerStyle={styles.textForm}
            keyboardShouldPersistTaps="handled"
          >
            <AppCard style={styles.textCard}>
              <AppInput
                label="نص الفاتورة (لصق من واتساب أو كتابة الأصناف)"
                value={invoiceText}
                onChangeText={setInvoiceText}
                placeholder="مثال:&#10;حليب كونديا 1 لتر - 24 حبة - 110 دج&#10;سكر سيفيتال 1 كغ - 10 حبات - 90 دج"
                multiline
                style={styles.multilineInput}
              />
              <AppButton
                label={isOnline ? 'تحليل وإرسال للحاسوب' : 'حفظ النص في طابور الأوفلاين'}
                icon="check"
                variant="primary"
                fullWidth
                loading={isProcessing}
                disabled={!invoiceText.trim()}
                onPress={() => void handleSendText()}
              />
            </AppCard>
          </ScrollView>
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  flexTwo: {
    flex: 2,
  },
  header: {
    paddingHorizontal: Space.md,
    paddingTop: Space.xs,
    paddingBottom: Space.sm,
    borderBottomWidth: 1,
    gap: Space.xs + 2,
  },
  headerRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  bannerCard: {
    padding: 10,
    gap: 6,
  },
  queueRow: {
    alignItems: 'center',
    gap: 8,
  },
  queueDraftsList: {
    gap: 6,
  },
  queueDraftItem: {
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.sm,
    borderWidth: 1,
  },
  queueActionBtn: {
    width: TouchTarget.min,
    height: TouchTarget.min,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pagesStrip: {
    maxHeight: 80,
  },
  pagesStripContent: {
    paddingHorizontal: Space.md,
    paddingVertical: 8,
    alignItems: 'center',
    gap: 10,
  },
  pageThumbWrap: {
    width: 54,
    height: 62,
    borderRadius: Radii.sm,
    overflow: 'hidden',
    position: 'relative',
  },
  pageThumbImg: {
    width: '100%',
    height: '100%',
  },
  pageThumbRemove: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: 'rgba(220, 38, 38, 0.9)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewLinesWrap: {
    marginTop: 4,
    gap: 4,
  },
  previewLineRow: {
    alignItems: 'center',
    gap: 6,
  },
  stageRow: {
    alignItems: 'center',
    gap: 8,
  },
  cameraArea: {
    flex: 1,
  },
  cameraBox: {
    flex: 1,
    backgroundColor: '#090b10',
  },
  cameraTopBar: {
    position: 'absolute',
    top: Space.sm,
    right: Space.sm,
    zIndex: 10,
  },
  torchPill: {
    minHeight: TouchTarget.min,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    gap: 6,
  },
  docGuideWrap: {
    ...StyleSheet.absoluteFill,
    paddingHorizontal: Space.lg,
    paddingTop: 64,
    paddingBottom: 96,
    justifyContent: 'center',
  },
  docGuideFrame: {
    flex: 1,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: 'rgba(255,255,255,0.55)',
    borderRadius: Radii.lg,
    justifyContent: 'flex-end',
    paddingBottom: 12,
  },
  docHint: {
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: Radii.pill,
    overflow: 'hidden',
  },
  shutterBar: {
    position: 'absolute',
    left: Space.md,
    right: Space.md,
    bottom: Space.md,
    gap: 10,
    zIndex: 15,
  },
  previewWrap: {
    flex: 1,
    backgroundColor: '#090b10',
  },
  previewImg: {
    flex: 1,
    width: '100%',
  },
  previewDock: {
    padding: Space.md,
    borderTopWidth: 1,
    gap: 10,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Space.xl,
    gap: Space.sm,
  },
  textForm: {
    padding: Space.md,
  },
  textCard: {
    gap: Space.md,
  },
  multilineInput: {
    minHeight: 160,
    textAlignVertical: 'top',
  },
});
