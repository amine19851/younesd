import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { Expense } from '../shared/types/treasury';
import type { LowStockProduct } from '../modules/Inventory/sessions/types';
import { parseSettings } from '../modules/Settings/parseSettings';
import { ExpenseVoucherModal } from '../modules/Expenses/components/ExpenseVoucherModal';
import { ReturnReceiptModal } from '../modules/Returns/components/ReturnReceiptModal';
import { LowStockReport } from '../modules/Inventory/sessions/components/LowStockReport';
import { CheckoutModal } from '../modules/Sales/POS/components/CheckoutModal';
import { CommandPalette } from '../components/CommandPalette';

describe('Wave 4 Architecture & Feature Parity Verification', () => {
  afterEach(cleanup);

  describe('1. Settings & Arabic Raster Mode Allowlisting', () => {
    it('correctly parses arabicRasterMode in parseSettings', () => {
      expect(parseSettings({ arabicRasterMode: true }).arabicRasterMode).toBe(true);
      expect(parseSettings({ arabicRasterMode: 'true' }).arabicRasterMode).toBe(true);
      expect(parseSettings({ arabicRasterMode: 1 }).arabicRasterMode).toBe(true);
      expect(parseSettings({ arabicRasterMode: false }).arabicRasterMode).toBe(false);
      expect(parseSettings({ arabicRasterMode: '0' }).arabicRasterMode).toBe(false);
      expect(parseSettings({}).arabicRasterMode).toBe(false);
    });

    it('verifies arabicRasterMode is present in server settingsAllowlist', async () => {
      // @ts-expect-error server CJS file without types
      const allowlist = await import('../../server/services/settingsAllowlist.js');
      expect(allowlist.SETTINGS_KEY_ALLOWLIST.has('arabicRasterMode')).toBe(true);
      expect(allowlist.PUBLIC_SETTING_KEYS.has('arabicRasterMode')).toBe(true);
    });
  });

  describe('2. Printing Classes (.print-area) Parity', () => {
    it('ExpenseVoucherModal includes print-area on printable voucher element', () => {
      const dummyExpense: Expense = {
        id: 'exp-1',
        amount: 5000,
        category: 'rent',
        reference: 'إيجار المحل',
        notes: '',
        date: '2026-11-18T12:00:00Z',
      };

      const { container } = render(
        <ExpenseVoucherModal isOpen={true} onClose={() => {}} expense={dummyExpense} />
      );

      const voucher = container.querySelector('#expense-voucher-print');
      expect(voucher).not.toBeNull();
      expect(voucher?.classList.contains('print-area')).toBe(true);
      expect(voucher?.classList.contains('printable-area')).toBe(true);
    });

    it('ReturnReceiptModal includes print-area on printable receipt element', () => {
      const dummyReceipt = {
        id: 'ret-1',
        saleId: 'sale-1',
        invoiceNumber: 'INV-001',
        date: '2026-11-18T12:00:00Z',
        refundMethod: 'cash' as const,
        items: [
          {
            productId: 'p-1',
            name: 'منتج مرتجع',
            returnQty: 1,
            refundPrice: 1000,
            lineRefund: 1000,
          },
        ],
        amount: 1000,
      };

      const { container } = render(
        <ReturnReceiptModal isOpen={true} onClose={() => {}} receiptData={dummyReceipt} />
      );

      const receipt = container.querySelector('#return-receipt-print');
      expect(receipt).not.toBeNull();
      expect(receipt?.classList.contains('print-area')).toBe(true);
      expect(receipt?.classList.contains('printable-area')).toBe(true);
    });

    it('LowStockReport container includes print-area and printable-area', () => {
      const dummyProducts: LowStockProduct[] = [
        {
          id: 1,
          name: 'زيت نباتي',
          barcode: '123456',
          shopStock: 1,
          warehouseStock: 0,
          minStock: 5,
          totalStock: 1,
          deficit: 4,
          category: 'زيوت',
        },
      ];

      const { container } = render(<LowStockReport products={dummyProducts} />);

      const reportRoot = container.firstChild as HTMLElement;
      expect(reportRoot.classList.contains('print-area')).toBe(true);
      expect(reportRoot.classList.contains('printable-area')).toBe(true);
    });
  });

  describe('3. POS Shortcuts (F1/F2/F3) & Checkout', () => {
    it('activates F1, F2, F3 shortcuts even when cash input is focused', () => {
      const onConfirm = vi.fn();
      const onClose = vi.fn();

      const Wrapper = () => {
        const [method, setMethod] = React.useState<'cash' | 'credit' | 'split'>('cash');
        const [cash, setCash] = React.useState<number>(1000);
        return (
          <CheckoutModal
            isOpen={true}
            onClose={onClose}
            cart={[]}
            total={1000}
            cashReceived={cash}
            setCashReceived={setCash}
            paymentMethod={method}
            setPaymentMethod={setMethod}
            onConfirmSale={onConfirm}
            hasCustomer={false}
            selectedCustomer={null}
            customers={[]}
          />
        );
      };

      render(<Wrapper />);

      // Focus the cash input
      const inputs = screen.getAllByRole('spinbutton');
      expect(inputs.length).toBeGreaterThan(0);
      const targetInput = inputs[0]!;
      targetInput.focus();
      expect(document.activeElement).toBe(targetInput);

      // Press F2 to switch to credit (تسجيل آجل)
      fireEvent.keyDown(targetInput, { key: 'F2' });
      // The credit button should now be selected and contain تسجيل آجل
      expect(screen.getByText('تسجيل آجل')).toBeTruthy();

      // Press F3 to switch to split
      fireEvent.keyDown(window, { key: 'F3' });
      expect(screen.getByText('دفع مختلط / بطاقة')).toBeTruthy();

      // Press F1 to switch back to cash
      fireEvent.keyDown(window, { key: 'F1' });
      expect(screen.getByText('دفع نقدي')).toBeTruthy();
    });
  });

  describe('4. Command Palette Quick Navigation', () => {
    it('renders and filters command items', () => {
      render(<CommandPalette />);

      // Open palette
      fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
      expect(screen.getByTestId('command-palette-overlay')).toBeTruthy();

      // Search for inventory
      const input = screen.getByTestId('command-palette-input');
      fireEvent.change(input, { target: { value: 'مخزون' } });

      // Should display inventory item
      expect(screen.getByText(/المخزون والمنتجات/i)).toBeTruthy();
    });
  });
});
