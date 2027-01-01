import React, { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, type BarcodeSettings } from 'expo-camera';
import { Radii, Space, TouchTarget } from '@/constants/typography';
import { AppButton, AppIcon, AppText, StatusBadge } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';
import { RTL_ROW } from '@/utils/rtl';

const WAREHOUSE_ZOOM_PRESETS: Array<{ label: string; value: number }> = [
  { label: '1x', value: 0 },
  { label: '1.5x', value: 0.25 },
  { label: '2x', value: 0.5 },
];

const WAREHOUSE_BARCODE_TYPES = [
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code128',
  'code39',
  'itf14',
  'qr',
] as const;

const WAREHOUSE_BARCODE_SCANNER_SETTINGS: BarcodeSettings = {
  barcodeTypes: [...WAREHOUSE_BARCODE_TYPES],
};

interface WarehouseCameraModalProps {
  visible: boolean;
  cameraActive: boolean;
  purpose: 'lookup' | 'receiving' | 'transfer';
  continuousReceiving: boolean;
  onToggleContinuous: () => void;
  lockBatchExpiry?: boolean;
  onToggleLockBatchExpiry?: () => void;
  lastScannedLabel?: string | null;
  receivingLinesCount: number;
  transferLinesCount?: number;
  torchEnabled: boolean;
  onToggleTorch: () => void;
  onBarcodeScanned: (code: string) => void;
  onClose: () => void;
}

export function WarehouseCameraModal({
  visible,
  cameraActive,
  purpose,
  continuousReceiving,
  onToggleContinuous,
  lockBatchExpiry = false,
  onToggleLockBatchExpiry,
  lastScannedLabel = null,
  receivingLinesCount,
  transferLinesCount = 0,
  torchEnabled,
  onToggleTorch,
  onBarcodeScanned,
  onClose,
}: WarehouseCameraModalProps) {
  const [cameraZoom, setCameraZoom] = useState(0);
  const title =
    purpose === 'receiving'
      ? 'مسح أصناف الاستلام'
      : purpose === 'transfer'
        ? 'مسح صنف للتحويل'
        : 'فحص سريع للصنف';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        <View style={[styles.topBar, { flexDirection: RTL_ROW }]}>
          <View style={styles.flexOne}>
            <AppText variant="section" tone="inverse" numberOfLines={1}>
              {title}
            </AppText>
            {purpose === 'receiving' || purpose === 'transfer' ? (
              <AppText variant="micro" style={{ color: '#cbd5e1' }}>
                {continuousReceiving
                  ? `وضع المسح المستمر مفعّل • الممسوح: ${
                      purpose === 'receiving' ? receivingLinesCount : transferLinesCount
                    } سطر`
                  : 'يغلق بعد كل مسحة — فعّل المسح المستمر للطلبيات الكبيرة'}
              </AppText>
            ) : null}
          </View>
          <AppButton label="تم" icon="close" variant="danger" compact onPress={onClose} />
        </View>

        <View style={styles.camWrap}>
          {cameraActive ? (
            <CameraView
              facing="back"
              autofocus="on"
              zoom={cameraZoom}
              enableTorch={torchEnabled}
              barcodeScannerSettings={WAREHOUSE_BARCODE_SCANNER_SETTINGS}
              onBarcodeScanned={({ data }) => {
                if (data) onBarcodeScanned(data);
              }}
              style={StyleSheet.absoluteFill}
            />
          ) : null}

          <View style={styles.topControlsStack}>
            <View style={[styles.controlsRow, { flexDirection: RTL_ROW }]}>
              <Pressable
                onPress={() => {
                  triggerHaptic('light');
                  onToggleTorch();
                }}
                style={[styles.pill, { flexDirection: RTL_ROW }]}
              >
                <AppIcon
                  name={torchEnabled ? 'flashOn' : 'flashOff'}
                  size={17}
                  color={torchEnabled ? '#fde047' : '#ffffff'}
                />
                <AppText variant="captionBold" tone="inverse">
                  {torchEnabled ? 'إيقاف الفلاش' : 'الفلاش'}
                </AppText>
              </Pressable>

              {purpose === 'receiving' || purpose === 'transfer' ? (
                <Pressable
                  onPress={() => {
                    triggerHaptic('selection');
                    onToggleContinuous();
                  }}
                  style={[
                    styles.pill,
                    { flexDirection: RTL_ROW },
                    continuousReceiving && styles.pillActive,
                  ]}
                >
                  <AppIcon name="layers" size={17} color="#ffffff" />
                  <AppText variant="captionBold" tone="inverse">
                    {continuousReceiving ? 'مسح مستمر: يعمل' : 'مسح مستمر: مغلق'}
                  </AppText>
                </Pressable>
              ) : null}
            </View>

            <View style={[styles.subControlsRow, { flexDirection: RTL_ROW }]}>
              <View style={[styles.zoomRow, { flexDirection: RTL_ROW }]}>
                {WAREHOUSE_ZOOM_PRESETS.map(preset => {
                  const active = cameraZoom === preset.value;
                  return (
                    <Pressable
                      key={preset.label}
                      onPress={() => {
                        triggerHaptic('selection');
                        setCameraZoom(preset.value);
                      }}
                      style={[styles.zoomChip, active && styles.zoomChipActive]}
                    >
                      <AppText variant="captionBold" tone="inverse">
                        {preset.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              {purpose === 'receiving' && onToggleLockBatchExpiry ? (
                <Pressable
                  onPress={() => {
                    triggerHaptic('selection');
                    onToggleLockBatchExpiry();
                  }}
                  style={[
                    styles.pill,
                    { flexDirection: RTL_ROW },
                    lockBatchExpiry && styles.pillAmber,
                  ]}
                >
                  <AppIcon name="calendar" size={15} color="#ffffff" />
                  <AppText variant="micro" tone="inverse">
                    {lockBatchExpiry ? 'الدفعة والصلاحية مثبّتة' : 'تثبيت الدفعة والصلاحية'}
                  </AppText>
                </Pressable>
              ) : null}
            </View>
          </View>

          <View pointerEvents="none" style={styles.reticleWrap}>
            <View style={styles.reticle}>
              <View style={[styles.corner, styles.cTL]} />
              <View style={[styles.corner, styles.cTR]} />
              <View style={[styles.corner, styles.cBL]} />
              <View style={[styles.corner, styles.cBR]} />
            </View>
            {lastScannedLabel ? (
              <View style={styles.lastHudPill}>
                <AppText variant="captionBold" tone="inverse" numberOfLines={1} align="center">
                  آخر مسح: {lastScannedLabel}
                </AppText>
              </View>
            ) : null}
            {purpose === 'receiving' && receivingLinesCount > 0 ? (
              <StatusBadge
                label={`تمت إضافة ${receivingLinesCount} سطر للاستلام`}
                tone="emerald"
                icon="check"
                style={styles.countBadge}
              />
            ) : null}
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#090b10',
  },
  flexOne: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: Space.md,
    paddingVertical: Space.sm,
    alignItems: 'center',
    gap: Space.sm,
  },
  camWrap: {
    flex: 1,
    position: 'relative',
  },
  topControlsStack: {
    position: 'absolute',
    top: Space.sm,
    left: Space.md,
    right: Space.md,
    zIndex: 10,
    gap: 8,
  },
  controlsRow: {
    justifyContent: 'space-between',
    gap: 8,
  },
  subControlsRow: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  zoomRow: {
    gap: 6,
  },
  zoomChip: {
    minWidth: TouchTarget.min,
    minHeight: TouchTarget.min,
    paddingHorizontal: 10,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(15, 23, 42, 0.8)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomChipActive: {
    backgroundColor: 'rgba(99, 102, 241, 0.92)',
    borderColor: '#c7d2fe',
  },
  pill: {
    minHeight: TouchTarget.min,
    paddingHorizontal: 14,
    borderRadius: Radii.pill,
    backgroundColor: 'rgba(15, 23, 42, 0.84)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    gap: 6,
  },
  pillActive: {
    backgroundColor: 'rgba(5, 150, 105, 0.9)',
    borderColor: '#6ee7b7',
  },
  pillAmber: {
    backgroundColor: 'rgba(217, 119, 6, 0.92)',
    borderColor: '#fcd34d',
  },
  lastHudPill: {
    maxWidth: '88%',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radii.md,
    backgroundColor: 'rgba(15, 23, 42, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(129, 140, 248, 0.5)',
  },
  reticleWrap: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  reticle: {
    width: 260,
    height: 164,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderColor: '#818cf8',
    borderWidth: 4,
  },
  cTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 14 },
  cTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 14 },
  cBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 14 },
  cBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 14 },
  countBadge: {
    marginTop: 8,
  },
});
