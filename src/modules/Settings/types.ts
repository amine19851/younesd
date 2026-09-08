export type Lang = 'ar' | 'fr';
export type TabId = 'store' | 'invoice' | 'sync' | 'inventory' | 'users' | 'system';
export type PaperSize = '58mm' | '80mm' | 'A4';
export type PrintMode = 'browser' | 'escpos_network' | 'escpos_usb';
export type ConnState = 'idle' | 'checking' | 'online' | 'offline';

export interface SettingsProps {
  lang?: Lang;
  allowNegativeStock: boolean;
  setAllowNegativeStock: (v: boolean) => void;
}

export interface StoreForm {
  storeName: string;
  storeAddress: string;
  storePhone: string;
  taxId: string;
  currency: string;
  taxPercent: number;
  invoiceFooter: string;
  paperSize: PaperSize;
  showLogoOnInvoice: boolean;
  creditMarkupPct: number;
  defaultMinStock: number;
  barcodeSound: boolean;
  lockDate: string;
  printMode: PrintMode;
  printerIp: string;
  printerPort: number;
  autoOpenDrawer: boolean;
  autoPrintInvoice: boolean;
}
