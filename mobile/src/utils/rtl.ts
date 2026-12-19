import { I18nManager } from 'react-native';

export function getRtlRow(): 'row' | 'row-reverse' {
  return I18nManager.isRTL ? 'row' : 'row-reverse';
}

export function getRtlAlign(): 'flex-start' | 'flex-end' {
  return I18nManager.isRTL ? 'flex-start' : 'flex-end';
}

export const RTL_ROW: 'row' | 'row-reverse' = getRtlRow();
export const RTL_ALIGN: 'flex-start' | 'flex-end' = getRtlAlign();
export const RTL_TEXT_ALIGN = 'right' as const;
