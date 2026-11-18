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
      const builder = new EscposBuilder();
      const bytes = buildReceiptEscpos(receipt, config);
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
        return { success: true, mode: 'escpos_network' };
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
      const bytes = buildReceiptEscpos(receipt, config);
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
              (receipt.discountCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;"><span>الخصم:</span><span>-${escapeHtml(formatReceiptMoney(receipt.discountCents ?? 0, currency))}</span></div>`
                : ''
            }
            <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:900;margin-top:2px;">
              <span>الإجمالي:</span>
              <span>${escapeHtml(formatReceiptMoney(receipt.totalCents, currency))}</span>
            </div>
            ${
              (receipt.payments?.cashCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>المدفوع نقداً:</span><span>${escapeHtml(formatReceiptMoney(receipt.payments?.cashCents ?? 0, currency))}</span></div>`
                : ''
            }
            ${
              (receipt.payments?.changeCents ?? 0) > 0
                ? `<div style="display:flex;justify-content:space-between;font-size:11px;"><span>الباقي:</span><span>${escapeHtml(formatReceiptMoney(receipt.payments?.changeCents ?? 0, currency))}</span></div>`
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
}

export const printerService = new PrinterService();
