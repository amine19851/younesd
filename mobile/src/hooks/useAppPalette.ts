import { useMemo } from 'react';
import { useColorScheme } from 'react-native';
import { getMobilePalette, type MobilePalette } from '../constants/palette';
import { useSettingsStore } from '../store/settingsStore';

export function useAppPalette(): MobilePalette {
  const systemScheme = useColorScheme();
  const themePreference = useSettingsStore(s => s.themePreference);
  const themePreset = useSettingsStore(s => s.themePreset);

  return useMemo(() => {
    const resolved = themePreference === 'system' ? systemScheme : themePreference;
    return getMobilePalette(resolved, themePreset);
  }, [systemScheme, themePreference, themePreset]);
}
