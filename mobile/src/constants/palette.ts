export interface MobilePalette {
  isDark: boolean;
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

export function getMobilePalette(scheme?: 'light' | 'dark' | 'unspecified' | null): MobilePalette {
  const isDark = scheme === 'dark';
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
