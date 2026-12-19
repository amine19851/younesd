import React, { useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  FlatList,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getMobilePalette } from '@/constants/theme';
import { useInventoryStore, type ScannedItem } from '../store/inventoryStore';
import { useCatalogStore } from '../store/catalogStore';
import { useSettingsStore } from '../store/settingsStore';
import { pushUnsyncedItems } from '../services/syncService';
import { isEffectivelyOnline, useNetworkStatusStore } from '../services/networkMonitor';
import { formatDzdCents, parseManualQuantity } from '../utils/money';
import { RTL_ROW } from '../utils/rtl';

export default function ReviewScreen() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);
  const {
    scannedItems,
    sessions,
    activeSessionId,
    ghostItems,
    submitActiveSession,
    clearSyncedItems,
    updateQuantity,
    setQuantityExact,
    removeItem,
    retryDeadLetterItem,
  } = useInventoryStore();
  const {
    isConfigured,
    serverUrl,
    apiToken,
    deviceId,
    scaleConfig,
    authError,
    ensureUniqueDeviceId,
  } = useSettingsStore();
  const networkStatus = useNetworkStatusStore();
  const isOnline = isEffectivelyOnline(networkStatus);
  const findProduct = useCatalogStore(state => state.findProduct);
  const pullCatalog = useCatalogStore(state => state.pullCatalog);
  const isCatalogLoading = useCatalogStore(state => state.isLoading);
  const syncCursorSince = useCatalogStore(state => state.syncCursorSince);
  const lastUpdated = useCatalogStore(state => state.lastUpdated);
  const catalogProductCount = useCatalogStore(state => state.catalogProductCount);
  const catalogBarcodeCount = useCatalogStore(state => state.catalogBarcodeCount);

  const hasCachedCatalog = Boolean(syncCursorSince) && catalogBarcodeCount > 0;
  const uniqueProductsCount = catalogProductCount;

  const [isPushing, setIsPushing] = useState(false);
  const [activeFilter, setActiveFilter] = useState<'all' | 'unsynced' | 'synced'>('all');
  const [editingItem, setEditingItem] = useState<ScannedItem | null>(null);
  const [editingQtyText, setEditingQtyText] = useState('');

  const unsyncedItems = scannedItems.filter(i => !i.isSynced);
  const syncedItems = scannedItems.filter(i => i.isSynced);
  const pendingGhostItems = ghostItems.filter(g => g.status === 'pending');
  const activeSession = activeSessionId
    ? sessions.find(s => s.id === activeSessionId) ?? null
    : null;
  const sessionItemCount = activeSession
    ? scannedItems.filter(i => i.sessionId === activeSession.id).length
    : 0;

  const displayedItems =
    activeFilter === 'unsynced'
      ? unsyncedItems
      : activeFilter === 'synced'
        ? syncedItems
        : scannedItems;

  const handleSync = async () => {
    if (!isConfigured()) {
      Alert.alert('تنبيه', 'يرجى إعداد الخادم والمصادقة في شاشة الإعدادات أولاً.');
      return;
    }
    if (isPushing) return;
    setIsPushing(true);
    const res = await pushUnsyncedItems({ ignoreBackoff: true });
    setIsPushing(false);
    if (res.ok) {
      Alert.alert(
        'مزامنة الجرد',
        res.syncedCount > 0
          ? `تمت مزامنة ${res.syncedCount} عنصر بنجاح إلى الخادم.`
          : 'تمت مزامنة الجلسات والبيانات المعلقة بنجاح.'
      );
    } else {
      Alert.alert('فشل المزامنة', res.error || 'تعذر إرسال البيانات إلى الخادم.');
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
            if (!isConfigured()) {
              Alert.alert('تم إنهاء الجلسة محلياً', 'سيتم رفع الجلسة فور ربط الخادم.');
              return;
            }
            setIsPushing(true);
            const res = await pushUnsyncedItems({ ignoreBackoff: true });
            setIsPushing(false);
            if (res.ok) {
              Alert.alert('تم إرسال الجلسة', `أُرسلت جلسة "${submitted.name}" بنجاح إلى المكتب.`);
            } else {
              Alert.alert(
                'محفوظ محلياً',
                `أُغلقت الجلسة محلياً لكن تعذرت المزامنة الفورية: ${res.error || 'خطأ شبكة'}`
              );
            }
          },
        },
      ]
    );
  };

  const handlePullCatalog = async (fullSync = false) => {
    if (!serverUrl || !apiToken) {
      Alert.alert('تنبيه', 'يرجى إعداد الخادم والرمز في الإعدادات أولاً.');
      return;
    }
    const res = await pullCatalog(serverUrl, apiToken, deviceId || ensureUniqueDeviceId(), {
      fullSync,
    });
    if (res.success) {
      const mode = useCatalogStore.getState().lastSyncMode;
      if (mode === 'delta') {
        Alert.alert(
          'تحديث الكتالوج السريع',
          res.count > 0
            ? `تم تحديث ${res.count} صنف عبر المزامنة التفاضلية.`
            : 'الكتالوج محدث بالفعل؛ لا توجد تغييرات جديدة منذ آخر سحب.'
        );
      } else {
        Alert.alert('تحديث الكتالوج', `تم بنجاح سحب وتحديث ${res.count} صنف بالكامل من الخادم.`);
      }
    } else {
      Alert.alert('خطأ', res.error || 'فشل سحب الكتالوج');
    }
  };

  const confirmDelete = (item: ScannedItem) => {
    Alert.alert('تأكيد الحذف', `هل تريد حذف قراءة الباركود (${item.barcode})؟`, [
      { text: 'إلغاء', style: 'cancel' },
      { text: 'حذف', style: 'destructive', onPress: () => removeItem(item.id) },
    ]);
  };

  const handleDecrement = (item: ScannedItem) => {
    const step = Number.isInteger(item.quantity) ? 1 : 0.1;
    const next = Number((item.quantity - step).toFixed(3));
    if (next <= 0) {
      confirmDelete(item);
      return;
    }
    updateQuantity(item.id, next);
  };

  const openEditModal = (item: ScannedItem) => {
    setEditingItem(item);
    setEditingQtyText(String(item.quantity));
  };

  const submitEditQty = () => {
    if (!editingItem) return;
    const parsed = parseManualQuantity(editingQtyText, editingItem.quantity);
    if (parsed === null) {
      Alert.alert('كمية غير صالحة', 'يرجى إدخال رقم صحيح أو عشري موجب (مثل 0 أو 2.5).');
      return;
    }
    setQuantityExact(editingItem.id, parsed);
    setEditingItem(null);
  };

  const currency = scaleConfig?.currency || 'DZD';

  const renderItem = ({ item }: { item: ScannedItem }) => {
    const catalogItem = findProduct(item.barcode);
    const prodName = catalogItem?.name || 'صنف غير مدرج بالكتالوج';
    const priceText =
      catalogItem?.sellPriceCents !== undefined && Number.isFinite(catalogItem.sellPriceCents)
        ? formatDzdCents(catalogItem.sellPriceCents, currency)
        : null;

    return (
      <View
        style={[
          styles.itemRow,
          { backgroundColor: palette.surface, borderColor: palette.border, flexDirection: RTL_ROW },
        ]}
      >
        <View style={styles.itemDetails}>
          <Text style={[styles.itemName, { color: palette.text }]} numberOfLines={1}>
            {prodName}
          </Text>
          <View style={[styles.metaRow, { flexDirection: RTL_ROW }]}>
            <Text style={[styles.barcodeText, { color: palette.textMuted }]}>{item.barcode}</Text>
            <Text
              style={[
                styles.locationBadge,
                {
                  backgroundColor:
                    item.location === 'warehouse' ? palette.primarySoftBg : palette.surfaceMuted,
                  color:
                    item.location === 'warehouse'
                      ? palette.primarySoftText
                      : palette.textSecondary,
                },
              ]}
            >
              {item.location === 'warehouse' ? 'المستودع' : 'المحل'}
            </Text>
            {item.packLabel ? (
              <Text style={[styles.priceText, { color: palette.primary }]}>{item.packLabel}</Text>
            ) : null}
            {priceText ? (
              <Text style={[styles.priceText, { color: palette.emerald }]}>{priceText}</Text>
            ) : null}
            <Text
              style={[
                styles.itemStatus,
                item.deadLetterReason
                  ? { backgroundColor: palette.dangerSoftBg, color: palette.dangerSoftText }
                  : item.isSynced
                    ? { backgroundColor: palette.emeraldSoftBg, color: palette.emeraldSoftText }
                    : { backgroundColor: palette.amberSoftBg, color: palette.amberSoftText },
              ]}
            >
              {item.deadLetterReason ? 'مرفوض (عزل)' : item.isSynced ? 'متزامن' : 'معلق'}
            </Text>
          </View>
          {item.deadLetterReason ? (
            <View style={{ marginTop: 4, flexDirection: RTL_ROW, alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 11, color: palette.dangerSoftText, flex: 1 }}>
                {item.deadLetterReason}
              </Text>
              <TouchableOpacity
                onPress={() => retryDeadLetterItem(item.id)}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: 6,
                  backgroundColor: palette.primarySoftBg,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: '700', color: palette.primarySoftText }}>
                  إعادة المحاولة
                </Text>
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        <View style={styles.controlsRow}>
          <TouchableOpacity
            style={[
              styles.qtyBtn,
              { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
            onPress={() => updateQuantity(item.id, item.quantity + 1)}
          >
            <Text style={[styles.qtyBtnText, { color: palette.text }]}>+</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => openEditModal(item)} style={styles.qtyValueBtn}>
            <Text style={[styles.qtyValue, { color: palette.primary }]}>{item.quantity}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[
              styles.qtyBtn,
              { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
            onPress={() => handleDecrement(item)}
          >
            <Text style={[styles.qtyBtnText, { color: palette.text }]}>-</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.deleteBtn} onPress={() => confirmDelete(item)}>
            <Text style={styles.deleteBtnText}>🗑️</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const formattedLastUpdate = lastUpdated
    ? new Date(lastUpdated).toLocaleTimeString('ar-DZ', { hour: '2-digit', minute: '2-digit' })
    : null;

  return (
    <SafeAreaView edges={['top']} style={[styles.container, { backgroundColor: palette.bg }]}>
      <Text style={[styles.title, { color: palette.text }]}>مراجعة قراءات الجرد</Text>

      {authError && (
        <View
          style={{
            marginBottom: 8,
            padding: 10,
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
              fontSize: 12,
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

      <Text style={[styles.catalogMeta, { color: palette.textMuted }]}>
        {isOnline ? '🟢 متصل بالشبكة' : '🟠 وضع أوفلاين'} • الكتالوج المحلي: {uniqueProductsCount}{' '}
        صنف
        {pendingGhostItems.length > 0 ? ` • أصناف غير معروفة: ${pendingGhostItems.length}` : ''}
        {formattedLastUpdate ? ` • آخر تحديث: ${formattedLastUpdate}` : ''}
      </Text>

      {activeSession && (
        <View
          style={[
            styles.sessionCard,
            {
              backgroundColor: palette.surface,
              borderColor: palette.primarySoftBorder,
              flexDirection: RTL_ROW,
            },
          ]}
        >
          <View style={{ flex: 1, alignItems: 'flex-end' }}>
            <Text style={[styles.sessionCardTitle, { color: palette.text }]} numberOfLines={1}>
              {activeSession.location === 'warehouse' ? '📦 المستودع: ' : '🏪 المحل: '}
              {activeSession.name}
            </Text>
            <Text style={[styles.sessionCardMeta, { color: palette.textMuted }]}>
              {sessionItemCount} صنف •{' '}
              {activeSession.countMode === 'assisted' ? 'جرد مساعد' : 'جرد أعمى'}
            </Text>
          </View>
          <TouchableOpacity
            style={[styles.submitSessionBtn, { backgroundColor: palette.emerald }]}
            onPress={handleSubmitAndSyncSession}
            disabled={isPushing}
          >
            <Text style={styles.submitSessionBtnText}>إرسال وإنهاء الجلسة</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.topBar, { flexDirection: RTL_ROW }]}>
        <TouchableOpacity
          style={[
            styles.pullBtn,
            {
              backgroundColor: palette.primarySoftBg,
              borderColor: palette.primarySoftBorder,
            },
          ]}
          onPress={() => void handlePullCatalog(false)}
          disabled={isCatalogLoading}
        >
          {isCatalogLoading ? (
            <ActivityIndicator size="small" color={palette.primary} />
          ) : (
            <Text style={[styles.pullBtnText, { color: palette.primarySoftText }]}>
              {hasCachedCatalog ? '⚡ تحديث الكتالوج (سريع)' : '🔄 سحب الكتالوج من الخادم'}
            </Text>
          )}
        </TouchableOpacity>

        {hasCachedCatalog && (
          <TouchableOpacity
            style={[
              styles.fullSyncBtn,
              {
                backgroundColor: palette.surfaceMuted,
                borderColor: palette.border,
              },
            ]}
            onPress={() => void handlePullCatalog(true)}
            disabled={isCatalogLoading}
          >
            <Text style={[styles.fullSyncBtnText, { color: palette.textSecondary }]}>
              ♻️ مزامنة كاملة
            </Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={[styles.stats, { backgroundColor: palette.surfaceMuted, flexDirection: RTL_ROW }]}>
        {(['all', 'unsynced', 'synced'] as const).map(filter => {
          const count =
            filter === 'all'
              ? scannedItems.length
              : filter === 'unsynced'
                ? unsyncedItems.length
                : syncedItems.length;
          const label = filter === 'all' ? 'الكل' : filter === 'unsynced' ? 'معلق' : 'متزامن';
          const isActive = activeFilter === filter;
          return (
            <TouchableOpacity
              key={filter}
              style={[
                styles.filterTab,
                isActive && [styles.filterTabActive, { backgroundColor: palette.surface }],
              ]}
              onPress={() => setActiveFilter(filter)}
            >
              <Text
                style={[
                  styles.filterText,
                  { color: palette.textMuted },
                  isActive && [styles.filterTextActive, { color: palette.text }],
                ]}
              >
                {label} ({count})
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <FlatList
        data={displayedItems}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: palette.textMuted }]}>
            لا توجد عناصر مسجلة في هذا القسم
          </Text>
        }
      />

      <View style={[styles.actions, { flexDirection: RTL_ROW }]}>
        <TouchableOpacity
          style={[
            styles.button,
            styles.syncBtn,
            (isPushing ||
              (unsyncedItems.length === 0 &&
                pendingGhostItems.length === 0 &&
                !sessions.some(s => s.status === 'submitted'))) &&
              styles.btnDisabled,
          ]}
          onPress={() => void handleSync()}
          disabled={
            isPushing ||
            (unsyncedItems.length === 0 &&
              pendingGhostItems.length === 0 &&
              !sessions.some(s => s.status === 'submitted'))
          }
        >
          <Text style={styles.buttonText}>
            {isPushing
              ? 'جاري المزامنة...'
              : `مزامنة المعلق (${unsyncedItems.length + pendingGhostItems.length})`}
          </Text>
        </TouchableOpacity>

        {syncedItems.length > 0 && (
          <TouchableOpacity
            style={[styles.button, styles.clearBtn]}
            onPress={() =>
              Alert.alert('مسح المتزامنة', 'هل تريد إزالة القراءات المتزامنة من قائمة الهاتف؟', [
                { text: 'إلغاء', style: 'cancel' },
                { text: 'مسح', onPress: clearSyncedItems },
              ])
            }
          >
            <Text style={styles.buttonText}>مسح المتزامنة</Text>
          </TouchableOpacity>
        )}
      </View>

      <Modal
        visible={Boolean(editingItem)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingItem(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={[styles.modalContent, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>
              تعديل الكمية ({editingItem?.barcode})
            </Text>
            <TextInput
              value={editingQtyText}
              onChangeText={setEditingQtyText}
              keyboardType="decimal-pad"
              autoFocus
              style={[
                styles.modalInput,
                {
                  borderColor: palette.inputBorder,
                  backgroundColor: palette.inputBg,
                  color: palette.text,
                },
              ]}
            />
            <View style={[styles.modalActions, { flexDirection: RTL_ROW }]}>
              <TouchableOpacity
                style={[styles.modalBtn, styles.syncBtn]}
                onPress={submitEditQty}
              >
                <Text style={styles.buttonText}>حفظ</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, { backgroundColor: palette.surfaceMuted }]}
                onPress={() => setEditingItem(null)}
              >
                <Text style={[styles.buttonText, { color: palette.textSecondary }]}>إلغاء</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16, paddingBottom: 12 },
  title: {
    textAlign: 'center',
    marginTop: 8,
    marginBottom: 2,
    fontSize: 19,
    lineHeight: 28,
    fontWeight: 'bold',
  },
  catalogMeta: {
    textAlign: 'center',
    fontSize: 11,
    marginBottom: 10,
  },
  topBar: {
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
    alignItems: 'center',
  },
  pullBtn: {
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  pullBtnText: { fontWeight: '700', fontSize: 13 },
  fullSyncBtn: {
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  fullSyncBtnText: { fontWeight: '600', fontSize: 12 },
  stats: { borderRadius: 12, padding: 4, marginBottom: 12 },
  filterTab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 9 },
  filterTabActive: { elevation: 1 },
  filterText: { fontSize: 12, fontWeight: '600' },
  filterTextActive: { fontWeight: 'bold' },
  itemRow: {
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    marginBottom: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  itemDetails: { flex: 1, alignItems: 'flex-end', marginHorizontal: 8 },
  itemName: { fontSize: 14, fontWeight: 'bold', textAlign: 'right' },
  metaRow: { gap: 8, marginTop: 4, alignItems: 'center', flexWrap: 'wrap' },
  barcodeText: { fontSize: 11, fontFamily: 'monospace' },
  priceText: { fontSize: 11, fontWeight: 'bold' },
  itemStatus: {
    fontSize: 10,
    fontWeight: 'bold',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  locationBadge: {
    fontSize: 10,
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sessionCard: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  sessionCardTitle: { fontSize: 13, fontWeight: '700', textAlign: 'right' },
  sessionCardMeta: { fontSize: 11, marginTop: 2, textAlign: 'right' },
  submitSessionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 9,
  },
  submitSessionBtnText: { color: '#fff', fontSize: 12, fontWeight: '700' },
  controlsRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  qtyBtn: {
    width: 36,
    height: 36,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnText: { fontSize: 18, fontWeight: 'bold' },
  qtyValueBtn: {
    minWidth: 34,
    paddingHorizontal: 6,
    paddingVertical: 4,
    alignItems: 'center',
    borderRadius: 6,
  },
  qtyValue: { fontSize: 15, fontWeight: 'bold', textAlign: 'center' },
  deleteBtn: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  deleteBtnText: { fontSize: 15 },
  empty: { textAlign: 'center', marginTop: 40, fontSize: 14 },
  actions: { gap: 10, paddingTop: 10 },
  button: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center' },
  syncBtn: { backgroundColor: '#4f46e5' },
  clearBtn: { backgroundColor: '#64748b' },
  btnDisabled: { opacity: 0.5 },
  buttonText: { color: '#fff', fontWeight: 'bold', fontSize: 14 },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 20,
  },
  modalContent: { borderRadius: 16, padding: 20, gap: 12 },
  modalTitle: { fontSize: 15, fontWeight: 'bold', textAlign: 'center' },
  modalInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
    textAlign: 'center',
  },
  modalActions: { gap: 10 },
  modalBtn: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
});
