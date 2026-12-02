import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { printerService } from '../printerService';
import * as apiClient from '../../../api/client';
import { logger } from '../../../shared/utils/logger';
import type { ReceiptData } from '../escpos';

describe('PrinterService', () => {
  const dummyReceipt: ReceiptData = {
    invoiceNumber: 'DOC-SALE-TEST',
    items: [
      {
        name: 'Item 1',
        quantity: 1,
        unitPriceCents: 10000,
        totalCents: 10000,
      },
    ],
    totalCents: 10000,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(logger, 'error').mockImplementation(() => {});
    vi.spyOn(logger, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.getElementById('superpos-browser-print-root')?.remove();
  });

  it('prints via browser fallback when mode is browser', async () => {
    const printSpy = vi.fn();
    vi.stubGlobal('window', { print: printSpy });

    const result = await printerService.printReceipt(dummyReceipt, {
      printMode: 'browser',
    });

    expect(result.success).toBe(true);
    expect(result.mode).toBe('browser');
    expect(printSpy).toHaveBeenCalled();
  });

  it('injects .print-area receipt HTML during browser print and cleans up on afterprint', async () => {
    let htmlDuringPrint = '';
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {
      const root = document.getElementById('superpos-browser-print-root');
      htmlDuringPrint = root?.innerHTML || '';
      expect(root?.classList.contains('print-area')).toBe(true);
    });

    const result = await printerService.printReceipt(dummyReceipt, {
      printMode: 'browser',
      storeName: 'متجر الخير',
      paperSize: '80mm',
    });

    expect(result.success).toBe(true);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(htmlDuringPrint).toContain('متجر الخير');
    expect(htmlDuringPrint).toContain('DOC-SALE-TEST');

    window.dispatchEvent(new Event('afterprint'));
    expect(document.getElementById('superpos-browser-print-root')).toBeNull();
  });

  it('falls back to browser when printer IP is missing for escpos_network', async () => {
    const printSpy = vi.fn();
    vi.stubGlobal('window', { print: printSpy });

    const result = await printerService.printReceipt(dummyReceipt, {
      printMode: 'escpos_network',
      printerIp: '',
    });

    expect(result.success).toBe(true);
    expect(result.mode).toBe('browser');
    expect(printSpy).toHaveBeenCalled();
  });

  it('calls backend API /api/hardware/print when in escpos_network mode', async () => {
    const apiSpy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      success: true,
      message: 'Print job sent successfully',
    });

    const result = await printerService.printReceipt(dummyReceipt, {
      printMode: 'escpos_network',
      printerIp: '192.168.1.50',
      printerPort: 9100,
    });

    expect(result.success).toBe(true);
    expect(result.mode).toBe('escpos_network');
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/hardware/print',
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('handles network print failure gracefully', async () => {
    vi.spyOn(apiClient, 'apiFetch').mockRejectedValue(new Error('Connection timed out'));

    const result = await printerService.printReceipt(dummyReceipt, {
      printMode: 'escpos_network',
      printerIp: '192.168.1.50',
      printerPort: 9100,
    });

    expect(result.success).toBe(false);
    expect(result.mode).toBe('escpos_network');
    expect(result.error).toContain('Connection timed out');
  });

  it('calls openCashDrawer endpoint', async () => {
    const apiSpy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      success: true,
    });

    const res = await printerService.openCashDrawer(
      {
        printerIp: '192.168.1.60',
        printerPort: 9100,
      },
      2
    );

    expect(res.success).toBe(true);
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/hardware/open-drawer',
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('tests connection via /api/hardware/test-connection', async () => {
    const apiSpy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      success: true,
      latencyMs: 12,
    });

    const res = await printerService.testConnection('192.168.1.60', 9100);
    expect(res.success).toBe(true);
    expect(res.latencyMs).toBe(12);
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/hardware/test-connection',
      expect.objectContaining({
        method: 'POST',
      })
    );
  });

  it('renders and dispatches arabic raster ESC/POS image when arabicRasterMode is enabled', async () => {
    const apiSpy = vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({
      success: true,
      message: 'Print job sent successfully',
    });

    const result = await printerService.printReceipt(dummyReceipt, {
      printMode: 'escpos_network',
      printerIp: '192.168.1.50',
      printerPort: 9100,
      arabicRasterMode: true,
      storeName: 'سوبرماركت البركة',
      showLogoOnInvoice: true,
    });

    expect(result.success).toBe(true);
    expect(result.mode).toBe('escpos_network');
    expect(apiSpy).toHaveBeenCalledWith(
      '/api/hardware/print',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"encoding":"base64"'),
      })
    );
  });

  it('renderReceiptRaster returns an EscposBuilder with raster GS v 0 commands when 2D canvas is available', () => {
    const mockCtx = {
      fillStyle: '',
      fillRect: vi.fn(),
      textBaseline: '',
      direction: '',
      textAlign: '',
      font: '',
      fillText: vi.fn(),
      strokeRect: vi.fn(),
      strokeStyle: '',
      lineWidth: 0,
      setLineDash: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      getImageData: vi.fn().mockReturnValue({
        data: new Uint8ClampedArray(576 * 100 * 4),
        width: 576,
        height: 100,
      }),
    };

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

    const builder = printerService.renderReceiptRaster(dummyReceipt, {
      paperSize: '80mm',
      storeName: 'سوبرماركت النور',
      currency: 'د.ج',
      autoOpenDrawer: true,
    });

    expect(builder).not.toBeNull();
    const bytes = builder!.build();
    // Check for GS v 0 command (0x1D, 0x76, 0x30, 0x00)
    expect(bytes).toContain(0x1d);
    expect(bytes).toContain(0x76);
    expect(bytes).toContain(0x30);
    // Without cash payment, drawer kick (ESC p = 0x1b, 0x70) must NOT be emitted
    expect(bytes[2] === 0x1b && bytes[3] === 0x70).toBe(false);
  });

  it('renderReceiptRaster emits drawer kick only on cash payment and renders TVA tax lines', () => {
    const fillTextCalls: string[] = [];
    const mockCtx = {
      fillStyle: '',
      fillRect: vi.fn(),
      textBaseline: '',
      direction: '',
      textAlign: '',
      font: '',
      fillText: vi.fn((txt: string) => fillTextCalls.push(txt)),
      strokeRect: vi.fn(),
      strokeStyle: '',
      lineWidth: 0,
      setLineDash: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      getImageData: vi.fn().mockReturnValue({
        data: new Uint8ClampedArray(576 * 100 * 4),
        width: 576,
        height: 100,
      }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as never);

    const cashBuilder = printerService.renderReceiptRaster(
      {
        ...dummyReceipt,
        taxCents: 1900,
        taxPercent: 19,
        payments: { cashCents: 11900 },
      },
      { paperSize: '80mm', currency: 'د.ج', autoOpenDrawer: true }
    );
    const cashBytes = cashBuilder!.build();
    expect(cashBytes[2]).toBe(0x1b);
    expect(cashBytes[3]).toBe(0x70);
    expect(fillTextCalls.some(t => t.includes('الضريبة (19%)'))).toBe(true);

    const cardBuilder = printerService.renderReceiptRaster(
      {
        ...dummyReceipt,
        payments: { cardCents: 10000 },
      },
      { paperSize: '80mm', currency: 'د.ج', autoOpenDrawer: true }
    );
    const cardBytes = cardBuilder!.build();
    expect(cardBytes[2] === 0x1b && cardBytes[3] === 0x70).toBe(false);
  });
});
