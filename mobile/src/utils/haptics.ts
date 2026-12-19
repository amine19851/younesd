import { useSettingsStore } from '../store/settingsStore';

export type HapticKind = 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error';

export function triggerHaptic(kind: HapticKind): void {
  if (!useSettingsStore.getState().hapticsEnabled) return;
  void (async () => {
    try {
      const Haptics = await import('expo-haptics');
      switch (kind) {
        case 'selection':
          await Haptics.selectionAsync();
          break;
        case 'light':
          await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          break;
        case 'medium':
          await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          break;
        case 'success':
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          break;
        case 'warning':
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
          break;
        case 'error':
          await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          break;
      }
    } catch {
      // ignore in non-native or test environments
    }
  })();
}
