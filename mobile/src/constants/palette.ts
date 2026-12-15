export interface MobilePalette {
  isDark: boolean;
  bg: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  inputBorder: string;
  inputBg: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primarySoftBg: string;
  primarySoftBorder: string;
  primarySoftText: string;
  emerald: string;
  emeraldSoftBg: string;
  emeraldSoftBorder: string;
  emeraldSoftText: string;
  amberSoftBg: string;
  amberSoftText: string;
  danger: string;
  dangerSoftBg: string;
  dangerSoftBorder: string;
  dangerSoftText: string;
}

export function getMobilePalette(scheme?: 'light' | 'dark' | 'unspecified' | null): MobilePalette {
  const isDark = scheme === 'dark';
  if (isDark) {
    return {
      isDark: true,
      bg: '#09090b',
      surface: '#18181b',
      surfaceMuted: '#27272a',
      border: '#27272a',
      inputBorder: '#3f3f46',
      inputBg: '#18181b',
      text: '#f4f4f5',
      textSecondary: '#d4d4d8',
      textMuted: '#a1a1aa',
      primary: '#6366f1',
      primarySoftBg: 'rgba(99, 102, 241, 0.16)',
      primarySoftBorder: 'rgba(99, 102, 241, 0.35)',
      primarySoftText: '#a5b4fc',
      emerald: '#10b981',
      emeraldSoftBg: 'rgba(16, 185, 129, 0.16)',
      emeraldSoftBorder: 'rgba(16, 185, 129, 0.35)',
      emeraldSoftText: '#6ee7b7',
      amberSoftBg: 'rgba(245, 158, 11, 0.18)',
      amberSoftText: '#fcd34d',
      danger: '#ef4444',
      dangerSoftBg: 'rgba(239, 68, 68, 0.18)',
      dangerSoftBorder: 'rgba(239, 68, 68, 0.4)',
      dangerSoftText: '#fca5a5',
    };
  }
  return {
    isDark: false,
    bg: '#f8fafc',
    surface: '#ffffff',
    surfaceMuted: '#f1f5f9',
    border: '#e2e8f0',
    inputBorder: '#cbd5e1',
    inputBg: '#f8fafc',
    text: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    primary: '#4f46e5',
    primarySoftBg: '#eef2ff',
    primarySoftBorder: '#c7d2fe',
    primarySoftText: '#4338ca',
    emerald: '#059669',
    emeraldSoftBg: '#ecfdf5',
    emeraldSoftBorder: '#a7f3d0',
    emeraldSoftText: '#065f46',
    amberSoftBg: '#fef3c7',
    amberSoftText: '#b45309',
    danger: '#dc2626',
    dangerSoftBg: '#fef2f2',
    dangerSoftBorder: '#fecaca',
    dangerSoftText: '#991b1b',
  };
}
