import { I18nManager } from 'react-native';

export const RTL_ROW = I18nManager.isRTL ? 'row' : 'row-reverse';
export const RTL_ALIGN = I18nManager.isRTL ? 'flex-start' : 'flex-end';
