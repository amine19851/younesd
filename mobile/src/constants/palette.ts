export type MobileThemePreset =
  | 'obsidian-emerald'
  | 'nordic-daylight'
  | 'royal-indigo'
  | 'tactile-gloves';

export interface MobilePalette {
  isDark: boolean;
  preset?: MobileThemePreset;
  bg: string;
  surface: string;
  surfaceElevated: string;
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  inputBorder: string;
  inputBg: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryPressed: string;
  primarySoftBg: string;
  primarySoftBorder: string;
  primarySoftText: string;
  emerald: string;
  emeraldSoftBg: string;
  emeraldSoftBorder: string;
  emeraldSoftText: string;
  amber: string;
  amberSoftBg: string;
  amberSoftBorder: string;
  amberSoftText: string;
  sky: string;
  skySoftBg: string;
  skySoftBorder: string;
  skySoftText: string;
  danger: string;
  dangerSoftBg: string;
  dangerSoftBorder: string;
  dangerSoftText: string;
  overlay: string;
  overlayCard: string;
  tabBarBg: string;
  tabPillBg: string;
  skeleton: string;
  shadowColor: string;
}

const OBSIDIAN_EMERALD_DARK: MobilePalette = {
  isDark: true,
  preset: 'obsidian-emerald',
  bg: '#090D16',
  surface: '#111827',
  surfaceElevated: '#1A2438',
  surfaceMuted: '#1E293B',
  border: 'rgba(148, 163, 184, 0.18)',
  borderStrong: 'rgba(16, 185, 129, 0.36)',
  inputBorder: 'rgba(148, 163, 184, 0.32)',
  inputBg: '#0F172A',
  text: '#F8FAFC',
  textSecondary: '#E2E8F0',
  textMuted: '#94A3B8',
  primary: '#10B981',
  primaryPressed: '#059669',
  primarySoftBg: 'rgba(16, 185, 129, 0.16)',
  primarySoftBorder: 'rgba(16, 185, 129, 0.38)',
  primarySoftText: '#6EE7B7',
  emerald: '#10B981',
  emeraldSoftBg: 'rgba(16, 185, 129, 0.16)',
  emeraldSoftBorder: 'rgba(16, 185, 129, 0.38)',
  emeraldSoftText: '#6EE7B7',
  amber: '#F59E0B',
  amberSoftBg: 'rgba(245, 158, 11, 0.16)',
  amberSoftBorder: 'rgba(245, 158, 11, 0.38)',
  amberSoftText: '#FCD34D',
  sky: '#6366F1',
  skySoftBg: 'rgba(99, 102, 241, 0.18)',
  skySoftBorder: 'rgba(99, 102, 241, 0.40)',
  skySoftText: '#A5B4FC',
  danger: '#F43F5E',
  dangerSoftBg: 'rgba(244, 63, 94, 0.18)',
  dangerSoftBorder: 'rgba(244, 63, 94, 0.42)',
  dangerSoftText: '#FDA4AF',
  overlay: 'rgba(2, 6, 23, 0.78)',
  overlayCard: 'rgba(15, 23, 42, 0.92)',
  tabBarBg: '#0B1120',
  tabPillBg: 'rgba(16, 185, 129, 0.22)',
  skeleton: '#1E293B',
  shadowColor: '#000000',
};

const NORDIC_DAYLIGHT_LIGHT: MobilePalette = {
  isDark: false,
  preset: 'nordic-daylight',
  bg: '#F1F5F9',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceMuted: '#F8FAFC',
  border: '#CBD5E1',
  borderStrong: '#94A3B8',
  inputBorder: '#CBD5E1',
  inputBg: '#F8FAFC',
  text: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#475569',
  primary: '#0F766E',
  primaryPressed: '#115E59',
  primarySoftBg: '#CCFBF1',
  primarySoftBorder: '#5EEAD4',
  primarySoftText: '#115E59',
  emerald: '#059669',
  emeraldSoftBg: '#ECFDF5',
  emeraldSoftBorder: '#A7F3D0',
  emeraldSoftText: '#065F46',
  amber: '#D97706',
  amberSoftBg: '#FEF3C7',
  amberSoftBorder: '#FDE68A',
  amberSoftText: '#B45309',
  sky: '#2563EB',
  skySoftBg: '#DBEAFE',
  skySoftBorder: '#93C5FD',
  skySoftText: '#1D4ED8',
  danger: '#DC2626',
  dangerSoftBg: '#FEE2E2',
  dangerSoftBorder: '#FCA5A5',
  dangerSoftText: '#991B1B',
  overlay: 'rgba(15, 23, 42, 0.56)',
  overlayCard: 'rgba(255, 255, 255, 0.96)',
  tabBarBg: '#FFFFFF',
  tabPillBg: '#CCFBF1',
  skeleton: '#E2E8F0',
  shadowColor: '#0F172A',
};

const ROYAL_INDIGO_DARK: MobilePalette = {
  ...OBSIDIAN_EMERALD_DARK,
  preset: 'royal-indigo',
  bg: '#0B1020',
  surface: '#141B30',
  surfaceElevated: '#1E2744',
  surfaceMuted: '#1B2340',
  border: 'rgba(129, 140, 248, 0.22)',
  borderStrong: 'rgba(129, 140, 248, 0.42)',
  primary: '#6366F1',
  primaryPressed: '#4F46E5',
  primarySoftBg: 'rgba(99, 102, 241, 0.20)',
  primarySoftBorder: 'rgba(99, 102, 241, 0.42)',
  primarySoftText: '#A5B4FC',
  tabBarBg: '#101629',
  tabPillBg: 'rgba(99, 102, 241, 0.24)',
};

const TACTILE_GLOVES_DARK: MobilePalette = {
  ...OBSIDIAN_EMERALD_DARK,
  preset: 'tactile-gloves',
  bg: '#09090B',
  surface: '#18181B',
  surfaceElevated: '#27272A',
  surfaceMuted: '#27272A',
  border: 'rgba(250, 204, 21, 0.26)',
  borderStrong: 'rgba(250, 204, 21, 0.48)',
  text: '#FAFAFA',
  textSecondary: '#E4E4E7',
  textMuted: '#D4D4D8',
  primary: '#F59E0B',
  primaryPressed: '#D97706',
  primarySoftBg: 'rgba(245, 158, 11, 0.20)',
  primarySoftBorder: 'rgba(250, 204, 21, 0.45)',
  primarySoftText: '#FDE047',
  tabBarBg: '#121215',
  tabPillBg: 'rgba(245, 158, 11, 0.24)',
};

export function getMobilePalette(
  scheme?: 'light' | 'dark' | 'unspecified' | null,
  preset?: MobileThemePreset
): MobilePalette {
  const isDark = scheme === 'dark';

  if (preset) {
    if (preset === 'nordic-daylight' || (!isDark && preset === 'obsidian-emerald')) {
      return NORDIC_DAYLIGHT_LIGHT;
    }
    if (preset === 'obsidian-emerald') {
      return OBSIDIAN_EMERALD_DARK;
    }
    if (preset === 'royal-indigo') {
      return isDark ? ROYAL_INDIGO_DARK : NORDIC_DAYLIGHT_LIGHT;
    }
    if (preset === 'tactile-gloves') {
      return isDark ? TACTILE_GLOVES_DARK : NORDIC_DAYLIGHT_LIGHT;
    }
  }

  if (isDark) {
    return {
      isDark: true,
      bg: '#09090b',
      surface: '#18181b',
      surfaceElevated: '#222227',
      surfaceMuted: '#27272a',
      border: '#27272a',
      borderStrong: '#3f3f46',
      inputBorder: '#3f3f46',
      inputBg: '#18181b',
      text: '#f4f4f5',
      textSecondary: '#d4d4d8',
      textMuted: '#a1a1aa',
      primary: '#6366f1',
      primaryPressed: '#4f46e5',
      primarySoftBg: 'rgba(99, 102, 241, 0.16)',
      primarySoftBorder: 'rgba(99, 102, 241, 0.35)',
      primarySoftText: '#a5b4fc',
      emerald: '#10b981',
      emeraldSoftBg: 'rgba(16, 185, 129, 0.16)',
      emeraldSoftBorder: 'rgba(16, 185, 129, 0.35)',
      emeraldSoftText: '#6ee7b7',
      amber: '#f59e0b',
      amberSoftBg: 'rgba(245, 158, 11, 0.18)',
      amberSoftBorder: 'rgba(245, 158, 11, 0.38)',
      amberSoftText: '#fcd34d',
      sky: '#38bdf8',
      skySoftBg: 'rgba(56, 189, 248, 0.16)',
      skySoftBorder: 'rgba(56, 189, 248, 0.36)',
      skySoftText: '#7dd3fc',
      danger: '#ef4444',
      dangerSoftBg: 'rgba(239, 68, 68, 0.18)',
      dangerSoftBorder: 'rgba(239, 68, 68, 0.4)',
      dangerSoftText: '#fca5a5',
      overlay: 'rgba(0, 0, 0, 0.72)',
      overlayCard: 'rgba(15, 23, 42, 0.88)',
      tabBarBg: '#111114',
      tabPillBg: 'rgba(99, 102, 241, 0.22)',
      skeleton: '#27272a',
      shadowColor: '#000000',
    };
  }
  return {
    isDark: false,
    bg: '#f8fafc',
    surface: '#ffffff',
    surfaceElevated: '#ffffff',
    surfaceMuted: '#f1f5f9',
    border: '#e2e8f0',
    borderStrong: '#cbd5e1',
    inputBorder: '#cbd5e1',
    inputBg: '#f8fafc',
    text: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    primary: '#4f46e5',
    primaryPressed: '#4338ca',
    primarySoftBg: '#eef2ff',
    primarySoftBorder: '#c7d2fe',
    primarySoftText: '#4338ca',
    emerald: '#059669',
    emeraldSoftBg: '#ecfdf5',
    emeraldSoftBorder: '#a7f3d0',
    emeraldSoftText: '#065f46',
    amber: '#d97706',
    amberSoftBg: '#fef3c7',
    amberSoftBorder: '#fde68a',
    amberSoftText: '#b45309',
    sky: '#0284c7',
    skySoftBg: '#e0f2fe',
    skySoftBorder: '#bae6fd',
    skySoftText: '#0369a1',
    danger: '#dc2626',
    dangerSoftBg: '#fef2f2',
    dangerSoftBorder: '#fecaca',
    dangerSoftText: '#991b1b',
    overlay: 'rgba(15, 23, 42, 0.56)',
    overlayCard: 'rgba(15, 23, 42, 0.84)',
    tabBarBg: '#ffffff',
    tabPillBg: '#eef2ff',
    skeleton: '#e2e8f0',
    shadowColor: '#0f172a',
  };
}
