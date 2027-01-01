import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { CameraView, type BarcodeSettings } from 'expo-camera';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { useAppPalette } from '@/hooks/useAppPalette';
import { AppButton, AppIcon, AppText } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ROW } from '@/utils/rtl';

export type ReticleFlash = 'idle' | 'success' | 'ghost' | 'error';

const ZOOM_PRESETS: Array<{ label: string; value: number }> = [
  { label: '1x', value: 0 },
  { label: '1.5x', value: 0.25 },
  { label: '2x', value: 0.5 },
];

const BARCODE_TYPES = [
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'qr',
  'code128',
  'code39',
  'itf14',
] as const;

// Stable object reference so Expo CameraView never triggers redundant native prop updates on re-render
const BARCODE_SCANNER_SETTINGS: BarcodeSettings = {
  barcodeTypes: [...BARCODE_TYPES],
};

export interface BarcodeScanBounds {
  origin?: { x?: number; y?: number };
  size?: { width?: number; height?: number };
}

export function isBarcodeWithinActiveRoi(bounds?: BarcodeScanBounds): boolean {
  if (!bounds?.origin || !bounds?.size) return true;
  const y = Number(bounds.origin.y);
  const h = Number(bounds.size.height);
  if (!Number.isFinite(y) || !Number.isFinite(h)) return true;
  // Filter peripheral edge noise only when coordinates are normalized [0..1]
  if (y >= 0 && y <= 1 && h >= 0 && h <= 1) {
    const centerY = y + h / 2;
    return centerY >= 0.12 && centerY <= 0.88;
  }
  return true;
}

interface ScannerViewfinderProps {
  cameraRef: React.RefObject<CameraView | null>;
  hasPermission: boolean | null;
  cameraActive: boolean;
  scanningActive?: boolean;
  cameraZoom: number;
  onChangeZoom: (z: number) => void;
  torchEnabled: boolean;
  onToggleTorch: () => void;
  scanPaused: boolean;
  onTogglePause: () => void;
  isThermalStandby?: boolean;
  onWakeCamera?: () => void;
  reticleFlash: ReticleFlash;
  onBarcodeScanned?: (event: { type: string; data: string; bounds?: BarcodeScanBounds }) => void;
  onRequestPermission: () => void;
  onOpenManual: () => void;
  ghostPreviewMode: boolean;
  isCapturingGhost?: boolean;
  onCaptureGhostPhoto: () => void;
  onCancelGhostPhoto: () => void;
  bottomOverlay?: React.ReactNode;
}

export function ScannerViewfinder({
  cameraRef,
  hasPermission,
  cameraActive,
  scanningActive,
  cameraZoom,
  onChangeZoom,
  torchEnabled,
  onToggleTorch,
  scanPaused,
  onTogglePause,
  isThermalStandby = false,
  onWakeCamera,
  reticleFlash,
  onBarcodeScanned,
  onRequestPermission,
  onOpenManual,
  ghostPreviewMode,
  isCapturingGhost = false,
  onCaptureGhostPhoto,
  onCancelGhostPhoto,
  bottomOverlay,
}: ScannerViewfinderProps) {
  const palette = useAppPalette();
  const laserY = useSharedValue(10);
  const [cameraReady, setCameraReady] = useState(false);

  const effectiveScanningActive = scanningActive ?? (cameraActive && !scanPaused && !ghostPreviewMode);
  const effectiveCameraReady = cameraActive && cameraReady;

  useEffect(() => {
    if (!cameraActive) return;
    return () => {
      setCameraReady(false);
    };
  }, [cameraActive]);

  useEffect(() => {
    if (effectiveScanningActive) {
      laserY.set(12);
      laserY.set(
        withRepeat(
          withSequence(withTiming(154, { duration: 1350 }), withTiming(12, { duration: 1350 })),
          -1,
          false
        )
      );
    } else {
      cancelAnimation(laserY);
      laserY.set(84);
    }
    return () => {
      cancelAnimation(laserY);
    };
  }, [effectiveScanningActive, laserY]);

  const laserAnimStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: laserY.value }],
  }));

  const cornerColor =
    reticleFlash === 'success'
      ? '#10b981'
      : reticleFlash === 'ghost'
        ? '#f59e0b'
        : reticleFlash === 'error'
          ? '#ef4444'
          : scanPaused
            ? '#94a3b8'
            : '#818cf8';

  const reticleBg =
    reticleFlash === 'success'
      ? 'rgba(16, 185, 129, 0.18)'
      : reticleFlash === 'ghost'
        ? 'rgba(245, 158, 11, 0.18)'
        : reticleFlash === 'error'
          ? 'rgba(239, 68, 68, 0.22)'
          : 'transparent';

  if (hasPermission === null) {
    return (
      <View style={[styles.centerBox, { backgroundColor: palette.bg }]}>
        <ActivityIndicator size="large" color={palette.primary} />
        <AppText variant="bodyMedium" align="center">
          جاري التحقق من إذن الكاميرا...
        </AppText>
      </View>
    );
  }

  if (hasPermission === false) {
    return (
      <View style={[styles.centerBox, { backgroundColor: palette.bg }]}>
        <View
          style={[
            styles.permIcon,
            { backgroundColor: palette.primarySoftBg, borderColor: palette.primarySoftBorder },
          ]}
        >
          <AppIcon name="camera" size={32} color={palette.primary} />
        </View>
        <AppText variant="section" align="center">
          الكاميرا غير مفعّلة حالياً
        </AppText>
        <AppText variant="caption" tone="muted" align="center" style={styles.permSub}>
          امنح التطبيق إذن الكاميرا لمسح الباركود، أو استخدم البحث والإدخال اليدوي بالأسفل.
        </AppText>
        <AppButton label="منح إذن الكاميرا" icon="camera" onPress={onRequestPermission} />
        <AppButton
          label="إدخال وبحث يدوي"
          icon="keyboard"
          variant="secondary"
          onPress={onOpenManual}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {cameraActive ? (
        <CameraView
          ref={cameraRef}
          facing="back"
          autofocus="on"
          zoom={cameraZoom}
          enableTorch={torchEnabled}
          onCameraReady={() => setCameraReady(true)}
          onMountError={() => setCameraReady(false)}
          onBarcodeScanned={onBarcodeScanned}
          barcodeScannerSettings={BARCODE_SCANNER_SETTINGS}
          style={StyleSheet.absoluteFill}
        />
      ) : isThermalStandby ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="إيقاظ الكاميرا من وضع التوفير"
          onPress={() => {
            triggerHaptic('selection');
            onWakeCamera?.();
          }}
          style={[StyleSheet.absoluteFill, styles.pausedPlaceholder]}
        >
          <AppIcon name="camera" size={40} color="#818cf8" />
          <AppText variant="section" align="center" style={{ color: '#e2e8f0' }}>
            وضع توفير البطارية — اضغط لتشغيل الكاميرا
          </AppText>
          <AppText variant="caption" align="center" style={{ color: '#94a3b8' }}>
            أُغلقت العدسة تلقائياً بعد 60 ثانية من السكون لحماية الهاتف (الماسح السلكي/بلوتوث ما زال
            نشطاً)
          </AppText>
          <AppButton
            label="إيقاظ الكاميرا الآن"
            icon="play"
            variant="primary"
            onPress={() => {
              triggerHaptic('selection');
              onWakeCamera?.();
            }}
          />
        </Pressable>
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.pausedPlaceholder]}>
          <AppIcon name="pause" size={36} color="#94a3b8" />
          <AppText variant="section" align="center" style={{ color: '#e2e8f0' }}>
            الكاميرا في وضع التوفير المؤقت
          </AppText>
          <AppText variant="caption" align="center" style={{ color: '#94a3b8' }}>
            اضغط «استئناف» لتشغيل العدسة والمسح فوراً
          </AppText>
        </View>
      )}

      {/* Top Floating Controls */}
      <View style={styles.topOverlay}>
        <View style={[styles.controlsRow, { flexDirection: RTL_ROW }]}>
          <Pressable
            onPress={() => {
              triggerHaptic('light');
              onToggleTorch();
            }}
            style={[styles.overlayPill, { flexDirection: RTL_ROW }, torchEnabled && styles.pillActive]}
          >
            <AppIcon
              name={torchEnabled ? 'flashOn' : 'flashOff'}
              size={17}
              color={torchEnabled ? '#fde047' : '#ffffff'}
            />
            <AppText variant="captionBold" tone="inverse">
              {torchEnabled ? 'الفلاش يعمل' : 'الفلاش'}
            </AppText>
          </Pressable>

          {!ghostPreviewMode ? (
            <Pressable
              onPress={() => {
                triggerHaptic('selection');
                onTogglePause();
              }}
              style={[
                styles.overlayPill,
                { flexDirection: RTL_ROW },
                scanPaused && styles.pillWarning,
              ]}
            >
              <AppIcon name={scanPaused ? 'play' : 'pause'} size={17} color="#ffffff" />
              <AppText variant="captionBold" tone="inverse">
                {scanPaused ? 'استئناف' : 'إيقاف مؤقت'}
              </AppText>
            </Pressable>
          ) : (
            <Pressable
              onPress={onCancelGhostPhoto}
              style={[styles.overlayPill, styles.pillDanger, { flexDirection: RTL_ROW }]}
            >
              <AppIcon name="close" size={17} color="#ffffff" />
              <AppText variant="captionBold" tone="inverse">
                إلغاء التصوير
              </AppText>
            </Pressable>
          )}
        </View>

        {!ghostPreviewMode ? (
          <View style={[styles.zoomRow, { flexDirection: RTL_ROW }]}>
            {ZOOM_PRESETS.map(preset => {
              const active = cameraZoom === preset.value;
              return (
                <Pressable
                  key={preset.label}
                  onPress={() => {
                    triggerHaptic('selection');
                    onChangeZoom(preset.value);
                  }}
                  style={[styles.zoomPill, active && styles.zoomPillActive]}
                >
                  <AppText variant="captionBold" tone="inverse" tabularNums>
                    {preset.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>

      {/* Center Reticle (L-Corners + Reanimated Laser) */}
      {!ghostPreviewMode ? (
        <View pointerEvents="none" style={styles.reticleCenter}>
          <View style={[styles.reticleFrame, { backgroundColor: reticleBg }]}>
            <View style={[styles.corner, styles.cTL, { borderColor: cornerColor }]} />
            <View style={[styles.corner, styles.cTR, { borderColor: cornerColor }]} />
            <View style={[styles.corner, styles.cBL, { borderColor: cornerColor }]} />
            <View style={[styles.corner, styles.cBR, { borderColor: cornerColor }]} />
            {effectiveScanningActive ? (
              <Animated.View
                style={[
                  styles.laser,
                  { backgroundColor: cornerColor },
                  laserAnimStyle,
                ]}
              />
            ) : null}
          </View>
        </View>
      ) : (
        <View style={styles.ghostCaptureDock}>
          <AppText variant="captionBold" tone="inverse" align="center" style={styles.ghostHint}>
            وجّه الكاميرا نحو عبوة المنتج بوضوح ثم اضغط التقاط
          </AppText>
          <AppButton
            label={effectiveCameraReady ? 'التقاط صورة الصنف الآن' : 'جاري تهيئة العدسة...'}
            icon="camera"
            variant="emerald"
            fullWidth
            loading={isCapturingGhost}
            disabled={!effectiveCameraReady || isCapturingGhost}
            onPress={onCaptureGhostPhoto}
          />
        </View>
      )}

      {/* Thumb-Zone Bottom Floating HUD + Manual Trigger */}
      {!ghostPreviewMode ? (
        <View style={styles.bottomDock} pointerEvents="box-none">
          {bottomOverlay}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#090b10',
    overflow: 'hidden',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Space.xl,
    gap: Space.sm,
  },
  permIcon: {
    width: 68,
    height: 68,
    borderRadius: Radii.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  permSub: {
    maxWidth: 290,
    marginBottom: Space.xs,
  },
  pausedPlaceholder: {
    backgroundColor: '#0f172a',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingBottom: 120,
  },
  topOverlay: {
    position: 'absolute',
    top: Space.sm,
    left: Space.sm,
    right: Space.sm,
    zIndex: 10,
    gap: 8,
  },
  controlsRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  overlayPill: {
    minHeight: TouchTarget.min,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pillActive: {
    backgroundColor: 'rgba(79, 70, 229, 0.9)',
    borderColor: '#a5b4fc',
  },
  pillWarning: {
    backgroundColor: 'rgba(217, 119, 6, 0.92)',
    borderColor: '#fde68a',
  },
  pillDanger: {
    backgroundColor: 'rgba(220, 38, 38, 0.92)',
    borderColor: '#fecaca',
  },
  zoomRow: {
    alignSelf: 'center',
    gap: 8,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    padding: 4,
    borderRadius: Radii.pill,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  zoomPill: {
    minWidth: 48,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomPillActive: {
    backgroundColor: '#4f46e5',
  },
  reticleCenter: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 100,
  },
  reticleFrame: {
    width: 264,
    height: 170,
    borderRadius: Radii.lg,
    position: 'relative',
    overflow: 'hidden',
  },
  corner: {
    position: 'absolute',
    width: 32,
    height: 32,
    borderWidth: 4,
  },
  cTL: {
    top: 0,
    left: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: Radii.lg,
  },
  cTR: {
    top: 0,
    right: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: Radii.lg,
  },
  cBL: {
    bottom: 0,
    left: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: Radii.lg,
  },
  cBR: {
    bottom: 0,
    right: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: Radii.lg,
  },
  laser: {
    position: 'absolute',
    left: 14,
    right: 14,
    height: 2.5,
    borderRadius: 2,
    opacity: 0.9,
  },
  bottomDock: {
    position: 'absolute',
    left: Space.sm,
    right: Space.sm,
    bottom: Space.sm,
    gap: 8,
    zIndex: 15,
  },
  ghostCaptureDock: {
    position: 'absolute',
    left: Space.md,
    right: Space.md,
    bottom: Space.lg,
    backgroundColor: 'rgba(15, 23, 42, 0.88)',
    borderRadius: Radii.lg,
    padding: Space.md,
    gap: Space.sm,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  ghostHint: {
    color: '#e2e8f0',
  },
});
