import React, { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FONT_FAMILY_ARABIC, Radii } from '@/constants/typography';
import { getWarehouseOutboxPendingCount } from '@/db';
import { useAppPalette } from '@/hooks/useAppPalette';
import { useInventoryStore } from '@/store/inventoryStore';
import { useOcrQueueStore } from '@/store/ocrQueueStore';
import { useOutboxUiStore } from '@/store/outboxUiStore';
import { AppIcon, AppText, type AppIconName } from '@/ui';
import { triggerHaptic } from '@/utils/haptics';

interface TabIconProps {
  name: AppIconName;
  focused: boolean;
  color: string;
  pillBg: string;
  badgeCount?: number;
  badgeBg?: string;
}

/**
 * Local per-tab Material 3 Active Pill + Live Badge:
 * Rendered inside each tab item (never absolute screen-wide translateX),
 * guaranteeing identical alignment on Arabic RTL and French/English LTR phones.
 */
function M3TabIcon({ name, focused, color, pillBg, badgeCount = 0, badgeBg }: TabIconProps) {
  return (
    <View style={[styles.pill, focused && { backgroundColor: pillBg }]}>
      <AppIcon name={name} size={21} color={color} />
      {badgeCount > 0 ? (
        <View style={[styles.badge, { backgroundColor: badgeBg || '#ef4444' }]}>
          <AppText variant="micro" tone="inverse" tabularNums style={styles.badgeText}>
            {badgeCount > 99 ? '99+' : badgeCount}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

/**
 * Elevated Center Floating Scanner FAB (Owner-approved Studio Design — UI-PRO-1):
 * Anchored locally inside the center Scanner tab so it stays centered in both RTL and LTR.
 */
function FloatingScannerFab({
  focused,
  primaryColor,
  ringColor,
  inactiveBg,
  inactiveColor,
}: {
  focused: boolean;
  primaryColor: string;
  ringColor: string;
  inactiveBg: string;
  inactiveColor: string;
}) {
  return (
    <View
      style={[
        styles.scannerFab,
        {
          backgroundColor: focused ? primaryColor : inactiveBg,
          borderColor: ringColor,
          shadowColor: primaryColor,
          shadowOpacity: focused ? 0.45 : 0.18,
        },
      ]}
    >
      <AppIcon name="scanner" size={24} color={focused ? '#ffffff' : inactiveColor} />
    </View>
  );
}

export default function AppTabs() {
  const palette = useAppPalette();
  const insets = useSafeAreaInsets();
  const outboxRevision = useOutboxUiStore(s => s.outboxRevision);

  // Review badge: unsynced counts + pending local ghost items (never double-counted with sync_outbox)
  const reviewPendingCount = useInventoryStore(
    s =>
      s.scannedItems.filter(i => !i.isSynced).length +
      s.ghostItems.filter(g => g.status === 'pending').length
  );

  // Warehouse badge: strictly warehouse-domain outbox events (receiving / transfer / product_edit)
  const [warehousePendingCount, setWarehousePendingCount] = useState(0);
  // OCR tab badge: pending offline supplier invoices waiting to auto-flush
  const ocrPendingCount = useOcrQueueStore(s => s.pendingDrafts.length);

  useEffect(() => {
    let active = true;
    void getWarehouseOutboxPendingCount()
      .then(count => {
        if (active) setWarehousePendingCount(count);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [outboxRevision]);

  const bottomPad = Math.max(insets.bottom, 8);

  return (
    <Tabs
      initialRouteName="index"
      screenListeners={{
        tabPress: () => {
          triggerHaptic('selection');
        },
      }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.textMuted,
        tabBarHideOnKeyboard: true,
        tabBarStyle: {
          backgroundColor: palette.tabBarBg,
          borderTopColor: palette.border,
          borderTopWidth: 1,
          height: 64 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 6,
          elevation: 10,
          shadowColor: palette.shadowColor,
          shadowOpacity: palette.isDark ? 0.42 : 0.08,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: -3 },
        },
        tabBarItemStyle: {
          paddingHorizontal: 2,
        },
        tabBarLabelStyle: {
          fontFamily: FONT_FAMILY_ARABIC,
          fontSize: 11,
          fontWeight: '700',
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="warehouse"
        options={{
          title: 'المستودع',
          tabBarIcon: ({ focused }) => (
            <M3TabIcon
              name="warehouse"
              focused={focused}
              color={focused ? palette.primary : palette.textMuted}
              pillBg={palette.tabPillBg}
              badgeCount={warehousePendingCount}
              badgeBg={palette.amber}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: 'المراجعة',
          tabBarIcon: ({ focused }) => (
            <M3TabIcon
              name="review"
              focused={focused}
              color={focused ? palette.primary : palette.textMuted}
              pillBg={palette.tabPillBg}
              badgeCount={reviewPendingCount}
              badgeBg={palette.primary}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="index"
        options={{
          title: 'الماسح',
          tabBarIcon: ({ focused }) => (
            <FloatingScannerFab
              focused={focused}
              primaryColor={palette.primary}
              ringColor={palette.bg}
              inactiveBg={palette.surfaceElevated}
              inactiveColor={palette.primary}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="ocr"
        options={{
          title: 'الفواتير',
          tabBarIcon: ({ focused }) => (
            <M3TabIcon
              name="receipt"
              focused={focused}
              color={focused ? palette.primary : palette.textMuted}
              pillBg={palette.tabPillBg}
              badgeCount={ocrPendingCount}
              badgeBg={palette.amber}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'الإعدادات',
          tabBarIcon: ({ focused }) => (
            <M3TabIcon
              name="settings"
              focused={focused}
              color={focused ? palette.primary : palette.textMuted}
              pillBg={palette.tabPillBg}
            />
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  pill: {
    width: 50,
    height: 30,
    borderRadius: Radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  scannerFab: {
    width: 52,
    height: 52,
    borderRadius: 18,
    marginTop: -18,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: 2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 10,
    lineHeight: 13,
  },
});
