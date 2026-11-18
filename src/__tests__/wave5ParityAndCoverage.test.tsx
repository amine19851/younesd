import 'fake-indexeddb/auto';
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { Badge } from '../shared/components/ui/Badge';
import {
  generateProductsCsv,
  generateLowStockCsv,
  generateBatchesCsv,
  exportProductsToCSV,
  exportLowStockToCSV,
  exportBatchesToCSV,
} from '../modules/Inventory/utils/exportProductsCsv';
import { printerService } from '../core/hardware/printerService';
import type { ReceiptData } from '../core/hardware/escpos';
import { useStore } from '../store/useStore';
import { CommandPalette } from '../components/CommandPalette';
import { ReturnResultView } from '../modules/Returns/components/ReturnResultView';
import type { ReturnResult } from '../modules/Returns/types';
import type { Product } from '../shared/types';
import type { LowStockProduct } from '../modules/Inventory/sessions/types';
import type { Supplier, PurchaseOrder, SupplierInvoice } from '../data/procurementTypes';
import type { Customer, Transaction, LedgerEntry, HeldCart } from '../shared/types';
import type { FixedAsset, Loan, Expense, ExpenseTemplate } from '../shared/types/treasury';
import Layout from '../components/Layout';
import HardwareSettings from '../modules/Settings/pages/HardwareSettings';
import * as apiClient from '../api/client';

describe('Wave 5 Comprehensive Parity, UI & Store Coverage Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  describe('1. Badge UI Component Variants', () => {
    it('renders all 5 variants and respects custom padding classes', () => {
      const variants = ['success', 'danger', 'warning', 'info', 'neutral'] as const;
      for (const variant of variants) {
        const { unmount } = render(<Badge variant={variant}>{variant}</Badge>);
        expect(screen.getByText(variant)).toBeTruthy();
        unmount();
      }
      const { container } = render(
        <Badge variant="info" className="px-4 py-2">
          CustomPad
        </Badge>
      );
      expect(container.firstElementChild?.className).toContain('px-4');
      expect(container.firstElementChild?.className).not.toContain('px-2.5');
    });
  });

  describe('2. Inventory CSV Generators & Exporters', () => {
    it('generates BOM-prefixed CSVs for products, low stock, and expiration batches and triggers downloads', () => {
      const products: Product[] = [
        {
          id: 1,
          name: 'حليب "طازج"',
          barcode: '613001',
          category: 'ألبان',
          buyPrice: 100,
          sellPrice: 120,
          wholesalePrice: 110,
          shopStock: 10,
          warehouseStock: 5,
          minStock: 3,
          unitType: 'piece',
          unitsPerPack: 1,
          salesHistory: [],
          status: 'good',
        },
      ];
      const prodCsv = generateProductsCsv(products);
      expect(prodCsv.startsWith('\uFEFF')).toBe(true);
      expect(prodCsv).toContain('"حليب ""طازج"""');

      const lowStock: LowStockProduct[] = [
        {
          id: 1,
          name: 'زيت',
          barcode: '613002',
          category: 'زيوت',
          shopStock: 1,
          warehouseStock: 1,
          minStock: 10,
          totalStock: 2,
          deficit: 8,
        },
      ];
      const lowCsv = generateLowStockCsv(lowStock);
      expect(lowCsv).toContain('613002');
      expect(lowCsv).toContain('8');

      const batchesCsv = generateBatchesCsv([
        {
          productName: 'ياغورت',
          category: 'ألبان',
          batchNo: 'B-1',
          qty: 5,
          expiryDate: '2026-01-01',
          daysLeft: -2,
          status: 'expired',
        },
        {
          productName: 'جبن',
          category: 'ألبان',
          batchNo: 'B-2',
          qty: 10,
          expiryDate: '2026-12-01',
          daysLeft: 15,
          status: 'critical',
        },
        {
          productName: 'عصير',
          category: 'مشروبات',
          batchNo: 'B-3',
          qty: 20,
          expiryDate: '2027-02-01',
          daysLeft: 60,
          status: 'warning',
        },
        {
          productName: 'سكر',
          category: 'أساسية',
          batchNo: 'B-4',
          qty: 50,
          expiryDate: '2028-01-01',
          daysLeft: 400,
          status: 'safe',
        },
      ]);
      expect(batchesCsv).toContain('منتهية الصلاحية');
      expect(batchesCsv).toContain('حرجة (30 يوماً)');
      expect(batchesCsv).toContain('مراقبة (90 يوماً)');
      expect(batchesCsv).toContain('سليمة وآمنة');

      const createObjSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
      const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      exportProductsToCSV(products);
      exportLowStockToCSV(lowStock);
      exportBatchesToCSV([]);

      expect(createObjSpy).toHaveBeenCalledTimes(3);
      expect(clickSpy).toHaveBeenCalledTimes(3);
      expect(revokeSpy).toHaveBeenCalledTimes(3);
    });
  });

  describe('3. PrinterService WebUSB Direct Transfer & Browser Test Fallback', () => {
    const dummyReceipt: ReceiptData = {
      invoiceNumber: 'INV-USB-1',
      items: [{ name: 'منتج USB', quantity: 1, unitPriceCents: 10000, totalCents: 10000 }],
      totalCents: 10000,
    };

    it('sends raw ESC/POS bytes to paired WebUSB device bulk-out endpoint', async () => {
      const openMock = vi.fn().mockResolvedValue(undefined);
      const selectCfgMock = vi.fn().mockResolvedValue(undefined);
      const claimIfaceMock = vi.fn().mockResolvedValue(undefined);
      const transferOutMock = vi.fn().mockResolvedValue({ status: 'ok' });

      vi.stubGlobal('navigator', {
        usb: {
          getDevices: vi.fn().mockResolvedValue([
            {
              opened: false,
              open: openMock,
              selectConfiguration: selectCfgMock,
              claimInterface: claimIfaceMock,
              transferOut: transferOutMock,
              configuration: {
                interfaces: [
                  {
                    interfaceNumber: 0,
                    alternates: [{ endpoints: [{ endpointNumber: 2, direction: 'out' }] }],
                  },
                ],
              },
            },
          ]),
        },
      });

      const res = await printerService.printReceipt(dummyReceipt, {
        printMode: 'escpos_usb',
        storeName: 'متجر يونس',
      });

      expect(res.success).toBe(true);
      expect(res.mode).toBe('escpos_usb');
      expect(openMock).toHaveBeenCalledTimes(1);
      expect(claimIfaceMock).toHaveBeenCalledWith(0);
      expect(transferOutMock).toHaveBeenCalledWith(2, expect.any(Uint8Array));
    });

    it('falls back to browser printing when no WebUSB printer is paired', async () => {
      const printSpy = vi.fn();
      vi.stubGlobal('window', { print: printSpy });
      vi.stubGlobal('navigator', {
        usb: { getDevices: vi.fn().mockResolvedValue([]) },
      });

      const res = await printerService.printReceipt(dummyReceipt, { printMode: 'escpos_usb' });
      expect(res.success).toBe(true);
      expect(res.mode).toBe('browser');
    });
  });

  describe('4. Zustand Store Slices (Procurement, Sales, Treasury)', () => {
    it('executes CRUD and delta merges across procurement, sales, and treasury slices', async () => {
      const makeSupplier = (id: string, name: string): Supplier => ({
        id,
        name,
        company: '',
        category: '',
        phone: '0550',
        phoneSecondary: '',
        address: '',
        marketRegion: '',
        nif: '',
        rc: '',
        nis: '',
        articleNo: '',
        ccp: '',
        rib: '',
        debt: 0,
        creditLimit: 0,
        lastSupply: '',
        regDate: '',
        paymentTerms: '',
        driverName: '',
        driverPlate: '',
        internalNotes: '',
        communicationMethod: '',
        outstandingBalance: 0,
      });
      const s1 = makeSupplier('sup-1', 'المورد الأول');
      const s2 = { ...makeSupplier('sup-2', 'المورد الثاني'), outstandingBalance: 500 };
      await useStore.getState().setSuppliers([s1]);
      expect(useStore.getState().suppliers).toHaveLength(1);

      await useStore.getState().mergeSuppliersDelta([s2, { ...s1, name: 'معدل' }], []);
      expect(useStore.getState().suppliers).toHaveLength(2);
      await useStore.getState().mergeSuppliersDelta([], ['sup-2']);
      expect(useStore.getState().suppliers).toHaveLength(1);

      const po: PurchaseOrder = {
        id: 'po-1',
        supplierId: 'sup-1',
        date: '2026-01-01',
        status: 'مسودة',
        items: [],
        totalAmount: 1000,
      };
      await useStore.getState().setPurchaseOrders([po]);
      await useStore.getState().upsertPurchaseOrder({ ...po, status: 'مستلم' });
      expect(useStore.getState().purchaseOrders[0]?.status).toBe('مستلم');

      const inv: SupplierInvoice = {
        id: 'sinv-1',
        supplierId: 'sup-1',
        date: '2026-01-01',
        status: 'غير مدفوعة',
        items: [],
        totalAmount: 2000,
        paidAmount: 0,
      };
      await useStore.getState().setSupplierInvoices([inv]);
      await useStore.getState().upsertSupplierInvoice({ ...inv, paidAmount: 500 });
      expect(useStore.getState().supplierInvoices[0]?.paidAmount).toBe(500);

      await useStore.getState().setSupplierReturns([]);
      expect(useStore.getState().supplierReturns).toHaveLength(0);

      const cust: Customer = {
        id: 1,
        name: 'زبون اختبار',
        phone: '0660',
        debt: 0,
        currentDebt: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
        creditLimit: 0,
        balance: 0,
      };
      await useStore.getState().setCustomers([cust], { persist: false });
      await useStore.getState().mergeCustomersDelta([{ id: 2, name: 'جديد' }], [1]);
      expect(useStore.getState().customers).toHaveLength(1);

      const tx: Transaction[] = [];
      await useStore.getState().setTransactions(tx);

      const hc: HeldCart = {
        id: 'hc-1',
        note: 'سلة',
        cart: [],
        customer: null,
        timestamp: Date.now(),
      };
      useStore.getState().setHeldCarts([hc]);
      expect(useStore.getState().heldCarts).toHaveLength(1);

      const le: LedgerEntry & { debitCents?: number; creditCents?: number } = {
        id: 'led-1',
        date: '2026-01-01',
        account: 'cash',
        debit: 100,
        debitCents: 10000,
        credit: 0,
        creditCents: 0,
        description: 'إيداع',
      };
      await useStore.getState().setLedger([le]);
      await useStore
        .getState()
        .mergeLedgerDelta([{ ...le, debitCents: 20000 } as Partial<LedgerEntry>]);
      expect(useStore.getState().ledger[0]?.debit).toBe(200);

      const fa: FixedAsset[] = [
        {
          id: 'fa-1',
          name: 'رف',
          category: 'معدات',
          purchaseDate: '2026-01-01',
          purchaseValue: 5000,
          salvageValue: 500,
          usefulLifeMonths: 60,
          accumulatedDepreciation: 0,
          lastDepreciationDate: '2026-01-01',
          status: 'active',
        },
      ];
      await useStore.getState().setFixedAssets(fa);
      expect(useStore.getState().fixedAssets).toHaveLength(1);

      const ln: Loan[] = [
        {
          id: 'ln-1',
          employeeName: 'عامل',
          issueDate: '2026-01-01',
          totalAmount: 10000,
          paidAmount: 0,
          status: 'active',
          notes: '',
        },
      ];
      await useStore.getState().setLoans(ln);
      expect(useStore.getState().loans).toHaveLength(1);

      const exp: Expense[] = [
        {
          id: 'ex-1',
          amount: 100,
          category: 'rent',
          reference: 'كراء',
          notes: '',
          date: '2026-01-01',
        },
      ];
      await useStore.getState().setExpenses(exp);
      expect(useStore.getState().expenses).toHaveLength(1);

      const tpl: ExpenseTemplate[] = [
        {
          id: 'tpl-1',
          name: 'كهرباء',
          category: 'utilities',
          amount: 500,
          frequency: 'monthly',
          isFixed: true,
        },
      ];
      await useStore.getState().setExpenseTemplates(tpl);
      expect(useStore.getState().expenseTemplates).toHaveLength(1);
    });
  });

  describe('5. CommandPalette Navigation & Layout Notifications / QR', () => {
    it('supports keyboard ArrowDown/ArrowUp/Enter and mouse click inside CommandPalette', () => {
      render(<CommandPalette />);
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

      const input = screen.getByTestId('command-palette-input');
      fireEvent.change(input, { target: { value: 'zzz_not_found' } });
      expect(screen.getByText(/لا توجد نتائج مطابقة/i)).toBeTruthy();

      fireEvent.change(input, { target: { value: '' } });
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      fireEvent.keyDown(window, { key: 'ArrowUp' });
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(screen.queryByTestId('command-palette-overlay')).toBeNull();
    });

    it('renders Layout with Bell notifications popover and LAN QR modal', async () => {
      useStore.setState({
        products: [
          {
            id: 1,
            name: 'ناقص',
            barcode: '111',
            shopStock: 1,
            warehouseStock: 0,
            minStock: 5,
            buyPrice: 10,
            sellPrice: 20,
            category: 'عام',
            unitType: 'piece',
            unitsPerPack: 1,
            salesHistory: [],
            status: 'low',
          },
        ],
        currentUser: {
          id: 1,
          fullName: 'المدير',
          role: { id: 1, name: 'admin', permissions: ['*'] },
        },
      });

      vi.spyOn(apiClient, 'apiFetch').mockResolvedValue({ ip: '192.168.1.50' });
      const setActiveTab = vi.fn();

      render(
        <Layout
          onLogout={vi.fn()}
          activeTab="dashboard"
          setActiveTab={setActiveTab}
          lang="ar"
          setLang={vi.fn()}
        >
          <div>ChildContent</div>
        </Layout>
      );

      // Bell click opens notifications powered by AppNotification
      const bellBtn = screen.getByRole('button', { name: 'التنبيهات' });
      fireEvent.click(bellBtn);
      expect(screen.getByText('التنبيهات والإشعارات')).toBeTruthy();
      const lowStockItem = screen.getByText('تنبيه نواقص المخزون');
      fireEvent.click(lowStockItem);
      expect(setActiveTab).toHaveBeenCalledWith('inventory');

      // Open QR Modal
      const qrBtn = screen.getByTitle(/الهاتف|بوابة/i);
      fireEvent.click(qrBtn);
      await waitFor(() => {
        expect(screen.getByText(/192\.168\.1\.50/)).toBeTruthy();
      });
    });
  });

  describe('6. HardwareSettings Browser Test Print & ReturnResultView', () => {
    it('runs browser test print via printerService when in browser printMode', () => {
      useStore.setState({
        settings: {
          ...useStore.getState().settings,
          printMode: 'browser',
          paperSize: '80mm',
          storeName: 'متجر يونس التجريبي',
        },
      });
      const printBrowserSpy = vi
        .spyOn(printerService, 'printBrowser')
        .mockReturnValue({ success: true, mode: 'browser' });

      render(<HardwareSettings />);
      const testPrintBtn = screen.getByRole('button', { name: /طباعة تجريبية/i });
      fireEvent.click(testPrintBtn);

      expect(printBrowserSpy).toHaveBeenCalledTimes(1);
    });

    it('renders ReturnResultView and opens ReturnReceiptModal cleanly', () => {
      const mockResult: ReturnResult = {
        success: true,
        document: {
          id: 'RET-100',
          type: 'return',
          amount: 1500,
          date: '2026-11-18T10:00:00Z',
          details: {
            originalDocId: 'DOC-1',
            reason: 'تالف',
            items: [{ name: 'حليب', returnQty: 1, refundPrice: 1500, lineRefund: 1500 }],
          },
          metadata: { refundMethod: 'cash', customerName: 'أحمد' },
        },
      };

      const onClose = vi.fn();
      const { container } = render(
        <ReturnResultView result={mockResult} onClose={onClose} onNewReturn={vi.fn()} />
      );
      expect(screen.getByText(/RET-100/)).toBeTruthy();

      const printBtn = screen.getByRole('button', { name: /طباعة|وصل/i });
      fireEvent.click(printBtn);
      expect(container.querySelector('#return-receipt-print')).not.toBeNull();
    });
  });
});
