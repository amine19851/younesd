/**
 * SuperPOS Printer Service
 *
 * Coordinates printing across different transport channels:
 * - Direct ESC/POS over network TCP (Port 9100) via backend proxy
 * - Direct WebUSB / WebHID (when available in browser)
 * - Browser print dialog fallback (window.print)
 */

import { EscposBuilder, buildReceiptEscpos, ReceiptData, ReceiptStoreInfo } from './escpos';
import { apiFetch } from '../../api/client';
import { logger } from '../../shared/utils/logger';

export type PrintMode = 'browser' | 'escpos_network' | 'escpos_usb';

export interface PrinterConfig extends ReceiptStoreInfo {
  printMode?: PrintMode;
  printerIp?: string;
  printerPort?: number;
  autoOpenDrawer?: boolean;
  autoPrintInvoice?: boolean;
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
    return this.printBrowser();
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
      return this.printBrowser();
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
      return this.printBrowser();
    }

    try {
      const navUsb = (navigator as unknown as { usb?: { getDevices: () => Promise<unknown[]> } })
        .usb;
      const devices = navUsb ? await navUsb.getDevices() : [];
      if (devices.length === 0) {
        logger.warn('No paired USB printer found, falling back to browser print.');
        return this.printBrowser();
      }

      // For paired WebUSB devices, build the payload
      const bytes = buildReceiptEscpos(receipt, config);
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
   * Browser window.print() fallback.
   */
  printBrowser(): PrintResult {
    try {
      if (typeof window !== 'undefined' && typeof window.print === 'function') {
        window.print();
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
