import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const mobileRoot = path.resolve(__dirname, '../..');

describe('Wave MS-3 — Fabric Layout-Animation Stability, Single-Preload AppIcon, BottomSheet & RTL', () => {
  it('removes Fabric-crash-prone Reanimated entering/exiting layout unmount animations from ToastHost & AnimatedSplashOverlay', () => {
    const toastSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/ToastHost.tsx'), 'utf8');
    expect(toastSrc).not.toContain('FadeInDown');
    expect(toastSrc).not.toContain('FadeOutDown');
    expect(toastSrc).not.toContain('exiting=');
    expect(toastSrc).toContain('cancelAnimation');
    // Top-anchored so it never blocks bottom thumb-zone buttons, and tap-to-dismiss
    expect(toastSrc).toContain('top: Math.max(insets.top');
    expect(toastSrc).toContain('onPress={() => dismissToast(toast.id)}');

    const splashSrc = fs.readFileSync(
      path.join(mobileRoot, 'src/components/animated-icon.tsx'),
      'utf8'
    );
    expect(splashSrc).not.toContain('FadeOut');
    expect(splashSrc).not.toContain('exiting=');
    expect(splashSrc).toContain('cancelAnimation');
    expect(splashSrc).toContain('if (finished)');
  });

  it('preloads Material Symbols font once globally in AppIcon & _layout instead of per-icon SymbolView font loading on Android', () => {
    const iconSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/AppIcon.tsx'), 'utf8');
    expect(iconSrc).toContain('export function preloadAndroidIconFont');
    expect(iconSrc).toContain("expo-symbols/androidWeights/regular");
    expect(iconSrc).toContain('String.fromCharCode(entry.code)');

    const layoutSrc = fs.readFileSync(path.join(mobileRoot, 'src/app/_layout.tsx'), 'utf8');
    expect(layoutSrc).toContain('preloadAndroidIconFont');
  });

  it('hardens BottomSheet against interrupted dismiss callbacks and Android keyboard height bugs', () => {
    const sheetSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/BottomSheet.tsx'), 'utf8');
    expect(sheetSrc).toContain('cancelAnimation(translateY)');
    expect(sheetSrc).toContain('if (finished)');
    expect(sheetSrc).toContain("Keyboard.addListener('keyboardDidShow'");
    expect(sheetSrc).toContain("Keyboard.addListener('keyboardDidHide'");
    expect(sheetSrc).not.toContain("Platform.OS === 'ios' ? 'padding' : 'height'");
  });

  it('uses per-tab RTL-safe active styling in SegmentedControl without absolute pill translation', () => {
    const segSrc = fs.readFileSync(path.join(mobileRoot, 'src/ui/SegmentedControl.tsx'), 'utf8');
    expect(segSrc).not.toContain('position: \'absolute\'');
    expect(segSrc).not.toContain('useAnimatedStyle');
    expect(segSrc).toContain('styles.tabActive');
  });
});
