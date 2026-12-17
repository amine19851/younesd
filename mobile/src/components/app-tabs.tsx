import React from 'react';
import { Tabs } from 'expo-router';
import { Text, useColorScheme } from 'react-native';

import { getMobilePalette } from '@/constants/theme';

function TabGlyph({ symbol, focused }: { symbol: string; focused: boolean }) {
  return <Text style={{ fontSize: focused ? 20 : 18, opacity: focused ? 1 : 0.65 }}>{symbol}</Text>;
}

export default function AppTabs() {
  const scheme = useColorScheme();
  const palette = getMobilePalette(scheme);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.primary,
        tabBarInactiveTintColor: palette.textMuted,
        tabBarStyle: {
          backgroundColor: palette.surface,
          borderTopColor: palette.border,
          borderTopWidth: 1,
          height: 62,
          paddingBottom: 6,
          paddingTop: 6,
        },
        tabBarItemStyle: {
          paddingHorizontal: 2,
        },
        tabBarLabelStyle: {
          fontSize: 10.5,
          fontWeight: '700',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'الماسح',
          tabBarIcon: ({ focused }) => <TabGlyph symbol="📷" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="warehouse"
        options={{
          title: 'المستودع',
          tabBarIcon: ({ focused }) => <TabGlyph symbol="📦" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: 'المراجعة',
          tabBarIcon: ({ focused }) => <TabGlyph symbol="📋" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="ocr"
        options={{
          title: 'الفواتير',
          tabBarIcon: ({ focused }) => <TabGlyph symbol="🧾" focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'الإعدادات',
          tabBarIcon: ({ focused }) => <TabGlyph symbol="⚙️" focused={focused} />,
        }}
      />
    </Tabs>
  );
}
