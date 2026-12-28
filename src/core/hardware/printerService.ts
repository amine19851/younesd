/**
 * SuperPOS Printer Service
 *
 * Coordinates printing across different transport channels:
 * - Direct ESC/POS over network TCP (Port 9100) via backend proxy
 * - Direct WebUSB / WebHID (when available in browser)
 * - Browser print dialog fallback (window.print)
 */

import {
  EscposBuilder,
  buildReceiptEscpos,
  formatReceiptMoney,
  ReceiptData,
  ReceiptStoreInfo,
} from './escpos';
import { apiFetch } from '../../api/client';
import { escapeHtml } from '../../shared/utils/escapeHtml';
import { logger } from '../../shared/utils/logger';

export type { ReceiptData, ReceiptStoreInfo } from './escpos';
export type PrintMode = 'browser' | 'escpos_network' | 'escpos_usb';

export interface PrinterConfig extends ReceiptStoreInfo {
  printMode?: PrintMode;
  printerIp?: string;
  printerPort?: number;
  autoOpenDrawer?: boolean;
  autoPrintInvoice?: boolean;
  arabicRasterMode?: boolean;
}

export interface PrintResult {
  success: boolean;
  mode: PrintMode;
  error?: string;
  warning?: string;
}

export interface CashVoucherPrintInput {
  voucherType: 'voucher_in' | 'voucher_out' | 'debt_payment';
  reference: string;
  amountCents: number;
  reason: string;
  cashierName?: string;
  partyName?: string;
  partyPhone?: string;
  previousDebtCents?: number;
  remainingDebtCents?: number;
  date?: string | Date;
}

export class PrinterService {
  /**
   * Print a complete sale receipt according to user printer settings.
   */
  async printReceipt(receipt: ReceiptData, config: PrinterConfig): Promise<PrintResult> {
    const mode = config.printMode || 'browser';

    if (mode === 'escpos_network') {
      return this.printEscposNetwork(receipt, config);
    }

    if (mode === 'escpos_usb') {
      return this.printEscposUsb(receipt, config);
    }

    // Default: Browser print dialog fallback
    return this.printBrowser(receipt, config);
  }

  /**
   * Print an 80mm/58mm thermal cash voucher (Pay-Out, Pay-In, Supplier Payout, or Customer Debt Payment).
   */
  async printCashVoucher(
    voucher: CashVoucherPrintInput,
    config: PrinterConfig
  ): Promise<PrintResult> {
    const receipt: ReceiptData = {
      documentType: voucher.voucherType,
      voucherReason: voucher.reason,
      invoiceNumber: voucher.reference,
      date: voucher.date || new Date(),
      cashierName: voucher.cashierName,
      customerName: voucher.partyName,
      customerPhone: voucher.partyPhone,
      items: [
        {
          name: voucher.reason,
          quantity: 1,
          unitPriceCents: voucher.amountCents,
          totalCents: voucher.amountCents,
        },
      ],
      subtotalCents: voucher.amountCents,
      discountCents: 0,
      totalCents: voucher.amountCents,
      payments: {
        cashCents: voucher.amountCents,
        changeCents: 0,
      },
      previousDebtCents: voucher.previousDebtCents,
      remainingDebtCents: voucher.remainingDebtCents,
      isTrainingMode: false,
    };
    return this.printReceipt(receipt, config);
  }

  /**
   * Send ESC/POS receipt bytes to network thermal printer via backend TCP proxy.
   */
  private async printEscposNetwork(
    receipt: ReceiptData,
    config: PrinterConfig
  ): Promise<PrintResult> {
    const ip = (config.printerIp || '').trim();
    const port = config.printerPort || 9100;

    if (!ip) {
      logger.warn('Printer IP is not configured, falling back to browser print.');
      return this.printBrowser(receipt, config);
    }

    try {
      const bytes = this.buildReceiptBytes(receipt, config);
      const builder = new EscposBuilder();
      builder.raw(bytes);
      const base64Data = builder.toBase64();

      const res = await apiFetch<{ success: boolean; message?: string }>('/api/hardware/print', {
        method: 'POST',
        body: JSON.stringify({
          ip,
          port,
          data: base64Data,
          encoding: 'base64',
        }),
        timeoutMs: 6000,
        retries: 0,
      });

      if (res && res.success) {
        const arabicWarn = this.detectUnshapedArabicWarning(receipt, config);
        return {
          success: true,
          mode: 'escpos_network',
          ...(arabicWarn ? { warning: arabicWarn } : {}),
        };
      }

      throw new Error(res?.message || 'Failed to send print job to network printer');
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      logger.error('Network printing failed:', errorMsg);
      return {
        success: false,
        mode: 'escpos_network',
        error: errorMsg,
      };
    }
  }

  /**
   * Send ESC/POS receipt bytes via WebUSB if supported in browser.
   */
  private async printEscposUsb(receipt: ReceiptData, config: PrinterConfig): Promise<PrintResult> {
    if (typeof navigator === 'undefined' || !('usb' in navigator)) {
      logger.warn('WebUSB not supported in this browser, falling back to browser print.');
      return this.printBrowser(receipt, config);
    }

    try {
      const navUsb = (navigator as unknown as { usb?: { getDevices: () => Promise<unknown[]> } })
        .usb;
      const devices = navUsb ? await navUsb.getDevices() : [];
      if (devices.length === 0) {
        logger.warn('No paired USB printer found, falling back to browser print.');
        return this.printBrowser(receipt, config);
      }

      // For paired WebUSB devices, build the payload and send to bulk out endpoint
      const bytes = this.buildReceiptBytes(receipt, config);
      const dev = devices[0] as {
        opened?: boolean;
        open?: () => Promise<void>;
        selectConfiguration?: (c: number) => Promise<void>;
        claimInterface?: (i: number) => Promise<void>;
        transferOut?: (ep: number, data: BufferSource) => Promise<unknown>;
        configuration?: {
          interfaces?: Array<{
            interfaceNumber: number;
            alternates?: Array<{
              endpoints?: Array<{ endpointNumber: number; direction: string }>;
            }>;
          }>;
        };
      };

      if (dev && typeof dev.open === 'function') {
        if (!dev.opened) {
          await dev.open();
        }
        if (typeof dev.selectConfiguration === 'function' && !dev.configuration) {
          await dev.selectConfiguration(1).catch(() => {});
        }
        let endpointNumber = 1;
        const iface = dev.configuration?.interfaces?.[0];
        if (iface) {
          if (typeof dev.claimInterface === 'function') {
            await dev.claimInterface(iface.interfaceNumber).catch(() => {});
          }
          const outEp = iface.alternates?.[0]?.endpoints?.find(ep => ep.direction === 'out');
          if (outEp) endpointNumber = outEp.endpointNumber;
        }
        if (typeof dev.transferOut === 'function') {
          await dev.transferOut(endpointNumber, bytes as unknown as BufferSource);
        }
      }

      logger.info('Printing via WebUSB:', bytes.length, 'bytes');
      return { success: true, mode: 'escpos_usb' };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      logger.error('WebUSB printing failed:', errorMsg);
      return {
        success: false,
        mode: 'escpos_usb',
        error: errorMsg,
      };
    }
  }

  /**
   * Browser window.print() fallback with printable receipt layout injection.
   */
  printBrowser(receipt?: ReceiptData, config: PrinterConfig = {}): PrintResult {
    try {
      let printRoot: HTMLElement | null = null;
      let cleanedUp = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (fallbackTimer !== undefined) {
          clearTimeout(fallbackTimer);
          fallbackTimer = undefined;
        }
        if (printRoot && printRoot.parentNode) {
          printRoot.parentNode.removeChild(printRoot);
        }
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('afterprint', cleanup);
        }
      };

      if (receipt && typeof document !== 'undefined' && document.body) {
        const existing = document.getElementById('superpos-browser-print-root');
        if (existing && existing.parentNode) {
          existing.parentNode.removeChild(existing);
        }

        const currency = config.currency || 'د.ج';
        const paperWidth =
          config.paperSize === '58mm' ? '58mm' : config.paperSize === 'A4' ? '190mm' : '80mm';
        const dateText = receipt.date
          ? new Date(receipt.date).toLocaleString('ar-DZ', {
              dateStyle: 'short',
              timeStyle: 'short',
            })
          : new Date().toLocaleString('ar-DZ', { dateStyle: 'short', timeStyle: 'short' });

        const rowsHtml = receipt.items
          .map(
            item => `
              <tr>
                <td style="padding:3px 0;font-weight:700;">${escapeHtml(item.name)}</td>
                <td style="padding:3px 4px;text-align:center;">${escapeHtml(String(item.quantity))}</td>
                <td style="padding:3px 0;text-align:left;font-weight:700;">${escapeHtml(formatReceiptMoney(item.totalCents, currency))}</td>
              </tr>`
          )
          .join('');

        printRoot = document.createElement('div');
        printRoot.id = 'superpos-browser-print-root';
        printRoot.className = 'print-area';
        printRoot.setAttribute('dir', 'rtl');
        printRoot.innerHTML = `
          <style>
            @media screen {
              #superpos-browser-print-root { display: none !important; }
            }
            @media print {
              #superpos-browser-print-root {
                display: block !important;
                width: ${paperWidth};
                max-width: 100%;
                margin: 0 auto;
                padding: 4mm;
                background: #ffffff;
                color: #000000;
                font-family: 'Tajawal', 'Cairo', 'Segoe UI', Tahoma, Arial, sans-serif;
                font-size: 12px;
                line-height: 1.45;
              }
              #superpos-browser-print-root table { width: 100%; border-collapse: collapse; }
              #superpos-browser-print-root .sep { border-top: 1px dashed #334155; margin: 6px 0; }
            }
          </style>
          <div style="text-align:center;margin-bottom:6px;">
            ${
              receipt.isTrainingMode
                ? '<div style="font-weight:900;border:1px solid #000;padding:2px 4px;margin-bottom:4px;">نسخة تدريبية / TRAINING</div>'
                : ''
            }
            ${
              config.showLogoOnInvoice
                ? '<div style="margin-bottom:4px;"><img src="/uploads/logo.png" style="max-height:48px;max-width:140px;object-fit:contain;margin:0 auto;" onerror="this.style.display=\'none\'" /></div>'
                : ''
            }
            ${
              receipt.documentType === 'return'
                ? '<div style="font-weight:900;border:1px solid #000;padding:2px 4px;margin-bottom:4px;">وصل إرجاع مبيعات / BON DE RETOUR</div>'
                : receipt.documentType === 'exchange'
                  ? '<div style="font-weight:900;border:1px solid #000;padding:2px 4px;margin-bottom:4px;">وصل استبدال مبيعات / BON D\'ÉCHANGE</div>'
                  : receipt.documentType === 'voucher_out'
                    ? '<div style="font-weight:900;border:1px solid #000;padding:2px 4px;margin-bottom:4px;">سند صرف نقدي / BON DE SORTIE CAISSE</div>'
                    : receipt.documentType === 'voucher_in'
                      ? '<div style="font-weight:900;border:1px solid #000;padding:2px 4px;margin-bottom:4px;">سند قبض نقدي / BON D\'ENTRÉE CAISSE</div>'
                      : receipt.documentType === 'debt_payment'
                        ? '<div style="font-weight:900;border:1px solid #000;padding:2px 4px;margin-bottom:4px;">وصل تسديد دين زبون / REÇU DE RÈGLEMENT</div>'
                        : ''
            }
            <div style="font-size:16px;font-weight:900;">${escapeHtml(config.storeName || 'SuperPOS')}</div>
            ${config.storeAddress ? `<div style="font-size:11px;">${escapeHtml(config.storeAddress)}</div>` : ''}
            ${config.storePhone ? `<div style="font-size:11px;">${escapeHtml(config.storePhone)}</div>` : ''}
            ${config.taxId ? `<div style="font-size:10px;">NIF: ${escapeHtml(config.taxId)}</div>` : ''}
          </div>
          <div class="sep"></div>
          <div style="font-size:11px;">
            <div><strong>الفاتورة:</strong> <span dir="ltr">${escapeHtml(receipt.invoiceNumber)}</span></div>
            <div><strong>التاريخ:</strong> <span dir="ltr">${escapeHtml(dateText)}</span></div>
            ${receipt.cashierName ? `<div><strong>الكاشير:</strong> ${escapeHtml(receipt.cashierName)}</div>` : ''}
            ${receipt.customerName ? `<div><strong>الزبون:</strong> ${escapeHtml(receipt.customerName)}</div>` : ''}
          </div>
          <div class="sep"></div>
          <table>
            <thead>
              <tr style="border-bottom:1px solid #000;">
                <th style="text-align:right;padding:3px 0;">الصنف</th>
                <th style="text-align:center;padding:3px 4px;">الكمية</th>
                <th style="text-align:left;padding:3px 0;">الإجمالي</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <div class="sep"></div>
          <div style="font-size:12px;">
            ${
              receipt.documentType === 'exchange' && receipt.exchangeSaleTotalCents !== undefined
                ? `<div style="display:flex;justify-content:space-between;"><span>إجمالي البديل:</span><span>+${escapeHtml(formatReceiptMoney(receipt.exchangeSaleTotalCents, currency))}</span></div>`
                : ''
            }
            ${
              receipt.documentType === 'exchange' && receipt.exchangeReturnTotalCents !== undefined
                ? `<div style="display:flex;justify-content:space-between;"><span>إجمالي المرتجع:</span><span>-${escapeHtml(formatReceiptMoney(receipt.exchangeReturnTotalCents, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.discountCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;"><span>الخصم:</span><span>-${escapeHtml(formatReceiptMoney(receipt.discountCents ?? 0, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.taxCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;"><span>${receipt.taxPercent ? `الضريبة (${escapeHtml(String(receipt.taxPercent))}%):` : 'الضريبة (TVA):'}</span><span>${escapeHtml(formatReceiptMoney(receipt.taxCents ?? 0, currency))}</span></div>`
                : ''
            }
            <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:900;margin-top:2px;">
              <span>${receipt.documentType === 'return' ? 'إجمالي المرتجع:' : receipt.documentType === 'exchange' ? ((receipt.netDiffSignedCents ?? 0) < 0 ? 'صافي مسترد للزبون:' : 'الصافي:') : 'الإجمالي:'}</span>
              <span>${escapeHtml(formatReceiptMoney(receipt.totalCents, currency))}</span>
            </div>
            ${
              (receipt.payments?.cashCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>${receipt.documentType === 'return' || (receipt.documentType === 'exchange' && (receipt.netDiffSignedCents ?? 0) < 0) ? 'المبلغ المسترد نقداً:' : 'المدفوع نقداً:'}</span><span>${escapeHtml(formatReceiptMoney(receipt.payments?.cashCents ?? 0, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.payments?.cardCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>${receipt.documentType === 'return' || (receipt.documentType === 'exchange' && (receipt.netDiffSignedCents ?? 0) < 0) ? 'المبلغ المسترد بالبطاقة:' : 'المدفوع بالبطاقة:'}</span><span>${escapeHtml(formatReceiptMoney(receipt.payments?.cardCents ?? 0, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.payments?.creditCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>${receipt.documentType === 'return' || (receipt.documentType === 'exchange' && (receipt.netDiffSignedCents ?? 0) < 0) ? 'المضاف لرصيد/حساب الزبون:' : 'المسجل آجل (دين):'}</span><span>${escapeHtml(formatReceiptMoney(receipt.payments?.creditCents ?? 0, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.payments?.changeCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>الباقي:</span><span>${escapeHtml(formatReceiptMoney(receipt.payments?.changeCents ?? 0, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.remainingDebtCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700;margin-top:2px;border-top:1px dotted #334155;padding-top:2px;"><span>مجموع الدين المتبقي:</span><span>${escapeHtml(formatReceiptMoney(receipt.remainingDebtCents ?? 0, currency))}</span></div>`
                : ''
            }
          </div>
          ${
            config.invoiceFooter
              ? `<div class="sep"></div><div style="text-align:center;font-size:11px;">${escapeHtml(config.invoiceFooter)}</div>`
              : `<div class="sep"></div><div style="text-align:center;font-size:11px;">شكراً لتعاملكم معنا</div>`
          }
        `;
        document.body.appendChild(printRoot);
      }

      if (
        typeof window !== 'undefined' &&
        typeof window.addEventListener === 'function' &&
        printRoot
      ) {
        window.addEventListener('afterprint', cleanup);
        fallbackTimer = setTimeout(cleanup, 60000);
      }

      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
      }

      const hasCashPayment = (receipt?.payments?.cashCents ?? 0) > 0;
      if (config.autoOpenDrawer && hasCashPayment && (config.printerIp || '').trim()) {
        void this.openCashDrawer(config).catch(() => {});
      }

      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        cleanup();
      }

      return { success: true, mode: 'browser' };
    } catch (err: unknown) {
      return {
        success: false,
        mode: 'browser',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Kick open cash drawer via network printer.
   */
  async openCashDrawer(
    config: PrinterConfig,
    pin: 2 | 5 = 2
  ): Promise<{ success: boolean; error?: string }> {
    const ip = (config.printerIp || '').trim();
    const port = config.printerPort || 9100;

    if (!ip) {
      return { success: false, error: 'Printer IP not configured' };
    }

    try {
      const res = await apiFetch<{ success: boolean; message?: string }>(
        '/api/hardware/open-drawer',
        {
          method: 'POST',
          body: JSON.stringify({ ip, port, pin }),
          timeoutMs: 4000,
          retries: 0,
        }
      );
      return { success: !!res?.success };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: msg };
    }
  }

  /**
   * Send a test receipt to verify connection and formatting.
   */
  async printTestReceipt(config: PrinterConfig): Promise<PrintResult> {
    const testReceipt: ReceiptData = {
      invoiceNumber: 'TEST-001',
      date: new Date(),
      cashierName: 'Administrateur',
      items: [
        {
          name: 'Produit Test 1',
          quantity: 2,
          unitPriceCents: 15000,
          totalCents: 30000,
        },
        {
          name: 'Produit Test 2 (Long Label Pour Test)',
          quantity: 1,
          unitPriceCents: 45000,
          totalCents: 45000,
        },
      ],
      subtotalCents: 75000,
      discountCents: 5000,
      totalCents: 70000,
      payments: {
        cashCents: 100000,
        changeCents: 30000,
      },
      isTrainingMode: false,
    };

    return this.printReceipt(testReceipt, config);
  }

  /**
   * Test network printer TCP connectivity.
   */
  async testConnection(
    ip: string,
    port: number = 9100
  ): Promise<{ success: boolean; latencyMs?: number; error?: string }> {
    try {
      const res = await apiFetch<{
        success: boolean;
        latencyMs?: number;
        error?: string;
      }>('/api/hardware/test-connection', {
        method: 'POST',
        body: JSON.stringify({ ip, port }),
        timeoutMs: 5000,
        retries: 0,
      });
      return res;
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Prompt user to pair a thermal USB printer via WebUSB.
   */
  async pairUsbPrinter(): Promise<{ success: boolean; deviceName?: string; error?: string }> {
    if (typeof navigator === 'undefined' || !('usb' in navigator)) {
      return {
        success: false,
        error: 'واجهة WebUSB غير مدعومة في هذا المتصفح أو البيئة الحالية',
      };
    }

    try {
      const navUsb = (
        navigator as unknown as {
          usb?: {
            requestDevice: (opts: { filters: Array<Record<string, number>> }) => Promise<{
              productName?: string;
              manufacturerName?: string;
            }>;
          };
        }
      ).usb;
      if (!navUsb || typeof navUsb.requestDevice !== 'function') {
        return { success: false, error: 'تعذر الوصول إلى واجهة طلب أجهزة USB' };
      }

      // Class 7 = Printer interface class; empty object fallback lets user pick thermal serial/USB bridges
      const dev = await navUsb.requestDevice({ filters: [{ classCode: 7 }, {}] });
      const label =
        [dev.manufacturerName, dev.productName].filter(Boolean).join(' ') || 'طابعة USB';
      return { success: true, deviceName: label };
    } catch (err: unknown) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'تم إلغاء ربط الطابعة أو تعذر الاتصال بها',
      };
    }
  }

  /**
   * Count already-paired WebUSB devices visible to this origin.
   */
  async getPairedUsbPrintersCount(): Promise<number> {
    if (typeof navigator === 'undefined' || !('usb' in navigator)) return 0;
    try {
      const navUsb = (navigator as unknown as { usb?: { getDevices: () => Promise<unknown[]> } })
        .usb;
      const devices = navUsb ? await navUsb.getDevices() : [];
      return Array.isArray(devices) ? devices.length : 0;
    } catch {
      return 0;
    }
  }

  private detectUnshapedArabicWarning(
    receipt: ReceiptData,
    config: PrinterConfig
  ): string | undefined {
    if (config.arabicRasterMode) return undefined;
    const hasArabic =
      /[\u0600-\u06FF]/.test(config.storeName || '') ||
      /[\u0600-\u06FF]/.test(receipt.customerName || '') ||
      receipt.items.some(it => /[\u0600-\u06FF]/.test(it.name || ''));
    if (!hasArabic) return undefined;
    const msg =
      'تمت الطباعة بنص عربي خام دون تفعيل وضع النقطية العربية (arabicRasterMode) — يُنصح بتفعيله في إعدادات الأجهزة لوضوح الحروف.';
    logger.warn(msg);
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(
          new CustomEvent('superpos:printer-warning', {
            detail: { code: 'ARABIC_RASTER_RECOMMENDED', message: msg },
          })
        );
      } catch {
        /* ignore in constrained environments */
      }
    }
    return msg;
  }

  /**
   * Build ESC/POS bytes for receipt, rendering high-resolution Arabic raster
   * if config.arabicRasterMode is enabled and running in an environment with Canvas.
   */
  buildReceiptBytes(receipt: ReceiptData, config: PrinterConfig): Uint8Array {
    if (config.arabicRasterMode && typeof document !== 'undefined') {
      try {
        const rasterBuilder = this.renderReceiptRaster(receipt, config);
        if (rasterBuilder) {
          return rasterBuilder.build();
        }
      } catch (err) {
        logger.warn(
          'Failed to render Arabic raster receipt, falling back to standard ESC/POS:',
          err
        );
      }
    } else if (!config.arabicRasterMode) {
      this.detectUnshapedArabicWarning(receipt, config);
    }
    return buildReceiptEscpos(receipt, config);
  }

  /**
   * Render complete receipt on an offscreen HTML Canvas and encode as monochrome ESC/POS raster bitmap.
   * This provides 100% accurate, high-definition Arabic shaping, RTL alignment, and custom styling on ANY ESC/POS thermal printer.
   */
  renderReceiptRaster(receipt: ReceiptData, config: PrinterConfig): EscposBuilder | null {
    if (typeof document === 'undefined') return null;

    const is58mm = config.paperSize === '58mm';
    const width = is58mm ? 384 : 576; // 384px for 58mm, 576px for 80mm
    const paddingX = is58mm ? 12 : 24;
    const contentWidth = width - paddingX * 2;

    // Estimate canvas height dynamically (extra safety margin + multi-item spacing)
    const hasDocTypeBanner = Boolean(receipt.documentType && receipt.documentType !== 'sale');
    const hasExchangeBreakdown =
      receipt.documentType === 'exchange' &&
      (receipt.exchangeSaleTotalCents !== undefined ||
        receipt.exchangeReturnTotalCents !== undefined);
    const headerHeight =
      125 +
      (config.storeAddress ? 26 : 0) +
      (config.storePhone ? 26 : 0) +
      (config.taxId ? 24 : 0) +
      (receipt.isTrainingMode ? 44 : 0) +
      (hasDocTypeBanner ? 44 : 0);
    const metaHeight = 100 + (receipt.cashierName ? 24 : 0) + (receipt.customerName ? 24 : 0);
    const itemsHeight = 56 + receipt.items.length * 32;
    const totalsHeight =
      125 +
      (hasExchangeBreakdown ? 54 : 0) +
      ((receipt.discountCents ?? 0) > 0 ? 30 : 0) +
      ((receipt.taxCents ?? 0) > 0 ? 30 : 0);
    const paymentsHeight = receipt.payments ? 145 : 0;
    const debtHeight = (receipt.remainingDebtCents ?? 0) > 0 ? 40 : 0;
    const footerHeight = 96;
    const totalHeight =
      headerHeight +
      metaHeight +
      itemsHeight +
      totalsHeight +
      paymentsHeight +
      debtHeight +
      footerHeight +
      100;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = totalHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Background: White
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, totalHeight);

    // Foreground: Black
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'top';
    ctx.direction = 'rtl';

    let y = 15;
    const currency = config.currency || 'د.ج';

    // Training mode indicator
    if (receipt.isTrainingMode) {
      ctx.textAlign = 'center';
      ctx.font = 'bold 16px Tahoma, Arial, sans-serif';
      ctx.strokeRect(paddingX, y, contentWidth, 28);
      ctx.fillText('*** نسخة تدريبية / TRAINING ***', width / 2, y + 5);
      y += 36;
    }

    // Store Name
    ctx.textAlign = 'center';
    if (receipt.documentType === 'return') {
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.strokeRect(paddingX, y, contentWidth, 26);
      ctx.fillText('وصل إرجاع مبيعات / BON DE RETOUR', width / 2, y + 5);
      y += 34;
    } else if (receipt.documentType === 'exchange') {
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.strokeRect(paddingX, y, contentWidth, 26);
      ctx.fillText("وصل استبدال مبيعات / BON D'ÉCHANGE", width / 2, y + 5);
      y += 34;
    } else if (receipt.documentType === 'voucher_out') {
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.strokeRect(paddingX, y, contentWidth, 26);
      ctx.fillText('سند صرف نقدي / BON DE SORTIE CAISSE', width / 2, y + 5);
      y += 34;
    } else if (receipt.documentType === 'voucher_in') {
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.strokeRect(paddingX, y, contentWidth, 26);
      ctx.fillText("سند قبض نقدي / BON D'ENTRÉE CAISSE", width / 2, y + 5);
      y += 34;
    } else if (receipt.documentType === 'debt_payment') {
      ctx.font = 'bold 15px Tahoma, Arial, sans-serif';
      ctx.strokeRect(paddingX, y, contentWidth, 26);
      ctx.fillText('وصل تسديد دين زبون / REÇU DE RÈGLEMENT', width / 2, y + 5);
      y += 34;
    }
    ctx.font = is58mm
      ? 'bold 20px Tahoma, Arial, sans-serif'
      : 'bold 24px Tahoma, Arial, sans-serif';
    ctx.fillText(config.storeName || 'SuperPOS', width / 2, y);
    y += is58mm ? 28 : 34;

    // Store Info
    ctx.font = '13px Tahoma, Arial, sans-serif';
    if (config.storeAddress) {
      ctx.fillText(config.storeAddress, width / 2, y);
      y += 20;
    }
    if (config.storePhone) {
      ctx.fillText(`هاتف: ${config.storePhone}`, width / 2, y);
      y += 20;
    }
    if (config.taxId) {
      ctx.fillText(`NIF / RC: ${config.taxId}`, width / 2, y);
      y += 20;
    }

    // Separator line
    y += 6;
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(paddingX, y);
    ctx.lineTo(width - paddingX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 10;

    // Invoice Meta (RTL text)
    ctx.font = '13px Tahoma, Arial, sans-serif';
    ctx.textAlign = 'right';

    ctx.fillText(`رقم الفاتورة: ${receipt.invoiceNumber}`, width - paddingX, y);
    y += 20;

    const dateStr = receipt.date
      ? new Date(receipt.date).toLocaleString('ar-DZ', { dateStyle: 'short', timeStyle: 'short' })
      : new Date().toLocaleString('ar-DZ', { dateStyle: 'short', timeStyle: 'short' });
    ctx.fillText(`التاريخ: ${dateStr}`, width - paddingX, y);
    y += 20;

    if (receipt.cashierName) {
      ctx.fillText(`البائع: ${receipt.cashierName}`, width - paddingX, y);
      y += 20;
    }
    if (receipt.customerName) {
      ctx.fillText(`الزبون: ${receipt.customerName}`, width - paddingX, y);
      y += 20;
    }

    // Table Header
    y += 6;
    ctx.beginPath();
    ctx.moveTo(paddingX, y);
    ctx.lineTo(width - paddingX, y);
    ctx.stroke();
    y += 6;

    ctx.font = 'bold 13px Tahoma, Arial, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('السلعة / البيان', width - paddingX, y);
    ctx.textAlign = 'center';
    ctx.fillText('الكمية', paddingX + contentWidth * 0.42, y);
    ctx.textAlign = 'left';
    ctx.fillText('المجموع', paddingX, y);
    y += 22;

    ctx.beginPath();
    ctx.moveTo(paddingX, y);
    ctx.lineTo(width - paddingX, y);
    ctx.stroke();
    y += 8;

    // Items
    ctx.font = '13px Tahoma, Arial, sans-serif';
    for (const item of receipt.items) {
      ctx.textAlign = 'right';
      const maxItemChars = is58mm ? 16 : 24;
      const itemName =
        item.name.length > maxItemChars ? item.name.slice(0, maxItemChars) + '..' : item.name;
      ctx.fillText(itemName, width - paddingX, y);

      ctx.textAlign = 'center';
      ctx.fillText(String(item.quantity), paddingX + contentWidth * 0.42, y);

      ctx.textAlign = 'left';
      ctx.fillText(formatReceiptMoney(item.totalCents, currency), paddingX, y);
      y += 24;
    }

    // Separator line
    y += 6;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(paddingX, y);
    ctx.lineTo(width - paddingX, y);
    ctx.stroke();
    ctx.lineWidth = 1;
    y += 10;

    // Totals
    if (receipt.documentType === 'exchange') {
      ctx.font = '13px Tahoma, Arial, sans-serif';
      if (receipt.exchangeSaleTotalCents !== undefined) {
        ctx.textAlign = 'right';
        ctx.fillText('إجمالي البديل:', width - paddingX, y);
        ctx.textAlign = 'left';
        ctx.fillText(
          `+${formatReceiptMoney(receipt.exchangeSaleTotalCents, currency)}`,
          paddingX,
          y
        );
        y += 22;
      }
      if (receipt.exchangeReturnTotalCents !== undefined) {
        ctx.textAlign = 'right';
        ctx.fillText('إجمالي المرتجع:', width - paddingX, y);
        ctx.textAlign = 'left';
        ctx.fillText(
          `-${formatReceiptMoney(receipt.exchangeReturnTotalCents, currency)}`,
          paddingX,
          y
        );
        y += 22;
      }
    }
    if ((receipt.discountCents ?? 0) > 0) {
      ctx.font = '13px Tahoma, Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('التخفيض:', width - paddingX, y);
      ctx.textAlign = 'left';
      ctx.fillText(`-${formatReceiptMoney(receipt.discountCents ?? 0, currency)}`, paddingX, y);
      y += 22;
    }

    if ((receipt.taxCents ?? 0) > 0) {
      ctx.font = '13px Tahoma, Arial, sans-serif';
      ctx.textAlign = 'right';
      const taxLabel = receipt.taxPercent ? `الضريبة (${receipt.taxPercent}%):` : 'الضريبة (TVA):';
      ctx.fillText(taxLabel, width - paddingX, y);
      ctx.textAlign = 'left';
      ctx.fillText(formatReceiptMoney(receipt.taxCents ?? 0, currency), paddingX, y);
      y += 22;
    }

    ctx.font = is58mm
      ? 'bold 16px Tahoma, Arial, sans-serif'
      : 'bold 18px Tahoma, Arial, sans-serif';
    const isExchangeRefund =
      receipt.documentType === 'exchange' && (receipt.netDiffSignedCents ?? 0) < 0;
    const isRefundOutflow = receipt.documentType === 'return' || isExchangeRefund;
    ctx.textAlign = 'right';
    ctx.fillText(
      receipt.documentType === 'return'
        ? 'إجمالي المرتجع:'
        : receipt.documentType === 'exchange'
          ? isExchangeRefund
            ? 'صافي مسترد للزبون:'
            : 'الصافي النهائي:'
          : receipt.documentType === 'voucher_out'
            ? 'مبلغ الصرف:'
            : receipt.documentType === 'voucher_in'
              ? 'مبلغ القبض:'
              : receipt.documentType === 'debt_payment'
                ? 'المبلغ المسدّد:'
                : 'المجموع النهائي:',
      width - paddingX,
      y
    );
    ctx.textAlign = 'left';
    ctx.fillText(formatReceiptMoney(receipt.totalCents, currency), paddingX, y);
    y += is58mm ? 26 : 30;

    // Payments
    if (receipt.payments) {
      ctx.font = '12px Tahoma, Arial, sans-serif';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(paddingX, y);
      ctx.lineTo(width - paddingX, y);
      ctx.stroke();
      ctx.setLineDash([]);
      y += 8;

      const { cashCents = 0, cardCents = 0, creditCents = 0, changeCents = 0 } = receipt.payments;
      if (cashCents > 0) {
        ctx.textAlign = 'right';
        ctx.fillText(isRefundOutflow ? 'المسترد نقداً:' : 'المدفوع نقداً:', width - paddingX, y);
        ctx.textAlign = 'left';
        ctx.fillText(formatReceiptMoney(cashCents, currency), paddingX, y);
        y += 20;
      }
      if (cardCents > 0) {
        ctx.textAlign = 'right';
        ctx.fillText(isRefundOutflow ? 'المسترد بالبطاقة:' : 'بطاقة بنكية:', width - paddingX, y);
        ctx.textAlign = 'left';
        ctx.fillText(formatReceiptMoney(cardCents, currency), paddingX, y);
        y += 20;
      }
      if (creditCents > 0) {
        ctx.textAlign = 'right';
        ctx.fillText(
          isRefundOutflow ? 'المضاف لرصيد/حساب الزبون:' : 'آجل (دين):',
          width - paddingX,
          y
        );
        ctx.textAlign = 'left';
        ctx.fillText(formatReceiptMoney(creditCents, currency), paddingX, y);
        y += 20;
      }
      if (changeCents > 0) {
        ctx.textAlign = 'right';
        ctx.fillText('المتبقي (الصرف):', width - paddingX, y);
        ctx.textAlign = 'left';
        ctx.fillText(formatReceiptMoney(changeCents, currency), paddingX, y);
        y += 20;
      }
    }

    if ((receipt.remainingDebtCents ?? 0) > 0) {
      ctx.font = 'bold 13px Tahoma, Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText('مجموع الدين المتبقي:', width - paddingX, y);
      ctx.textAlign = 'left';
      ctx.fillText(formatReceiptMoney(receipt.remainingDebtCents ?? 0, currency), paddingX, y);
      y += 22;
    }

    // Footer
    y += 10;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(paddingX, y);
    ctx.lineTo(width - paddingX, y);
    ctx.stroke();
    ctx.setLineDash([]);
    y += 12;

    ctx.textAlign = 'center';
    ctx.font = 'bold 12px Tahoma, Arial, sans-serif';
    ctx.fillText(config.invoiceFooter || 'شكراً لتعاملكم معنا ونسعد بزيارتكم مجدداً', width / 2, y);
    y += 30;

    // Convert drawn canvas to 1-bit monochrome ESC/POS raster command
    const actualHeight = Math.min(y, totalHeight);
    const imgData = ctx.getImageData(0, 0, width, actualHeight);

    const builder = new EscposBuilder();
    builder.init();
    const hasCashPayment = (receipt.payments?.cashCents ?? 0) > 0;
    if (config.autoOpenDrawer && hasCashPayment) {
      builder.drawerKick(2);
    }
    builder.fromRgba(imgData.data, width, actualHeight);
    builder.cut(false);
    return builder;
  }
}

export const printerService = new PrinterService();
