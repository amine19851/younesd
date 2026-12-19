export const FONT_FAMILY_ARABIC = 'IBMPlexSansArabic';
export const FONT_FAMILY_MONO = 'monospace';

export const Space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

export const Radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const TouchTarget = {
  min: 44,
  comfortable: 48,
} as const;

export type TextVariant =
  | 'display'
  | 'title'
  | 'section'
  | 'body'
  | 'bodyMedium'
  | 'bodyBold'
  | 'caption'
  | 'captionBold'
  | 'micro'
  | 'mono';

export const TypeScale: Record<
  TextVariant,
  {
    fontFamily: string;
    fontSize: number;
    lineHeight: number;
    fontWeight: '400' | '500' | '600' | '700';
  }
> = {
  display: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 26,
    lineHeight: 36,
    fontWeight: '700',
  },
  title: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 20,
    lineHeight: 29,
    fontWeight: '700',
  },
  section: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '600',
  },
  body: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '400',
  },
  bodyMedium: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '500',
  },
  bodyBold: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 14,
    lineHeight: 22,
    fontWeight: '700',
  },
  caption: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '400',
  },
  captionBold: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '600',
  },
  micro: {
    fontFamily: FONT_FAMILY_ARABIC,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
  },
  mono: {
    fontFamily: FONT_FAMILY_MONO,
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '500',
  },
};
