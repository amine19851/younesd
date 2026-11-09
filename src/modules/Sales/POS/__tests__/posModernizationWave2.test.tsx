/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CheckoutModal } from '../components/CheckoutModal';
import { CustomerSelectModal } from '../components/CustomerSelectModal';
import { NumpadModal } from '../../../../shared/components/modals/NumpadModal';
import { Customer } from '../../../../shared/types';

describe('POS Modernization Wave 2 Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('1. CheckoutModal Enhancements (Split & Hotkeys)', () => {
    const mockOnConfirmSale = vi.fn().mockResolvedValue(undefined);
    const mockSetCashReceived = vi.fn();
    const mockSetCardReceived = vi.fn();
    const mockSetPaymentMethod = vi.fn();
    const mockOnClose = vi.fn();

    const baseProps: any = {
      isOpen: true,
      onClose: mockOnClose,
      cart: [
        {
          id: 'item-1',
          name: 'زيت المائدة 5 لتر',
          sellPrice: 650,
          price: 600,
          qty: 2,
          stock: 20,
          total: 1200,
        },
      ],
      total: 1200,
      cashReceived: 0,
      setCashReceived: mockSetCashReceived,
      cardReceived: 0,
      setCardReceived: mockSetCardReceived,
      paymentMethod: 'cash' as const,
      setPaymentMethod: mockSetPaymentMethod,
      onConfirmSale: mockOnConfirmSale,
      hasCustomer: false,
      selectedCustomer: null,
      customers: [],
    };

    it('renders all three payment methods (cash, credit, split) with hotkey indicators', () => {
      render(<CheckoutModal {...baseProps} />);
      expect(screen.getByText('دفع نقدي')).toBeDefined();
      expect(screen.getByText('تسجيل آجل')).toBeDefined();
      expect(screen.getByText('دفع مختلط / بطاقة')).toBeDefined();

      expect(screen.getByText('F1')).toBeDefined();
      expect(screen.getByText('F2')).toBeDefined();
      expect(screen.getByText('F3')).toBeDefined();
    });

    it('switches payment methods via keyboard shortcuts (F1, F2, F3) and closes via Escape', () => {
      render(<CheckoutModal {...baseProps} />);

      fireEvent.keyDown(window, { key: 'F2' });
      expect(mockSetPaymentMethod).toHaveBeenCalledWith('credit');

      fireEvent.keyDown(window, { key: 'F3' });
      expect(mockSetPaymentMethod).toHaveBeenCalledWith('split');

      fireEvent.keyDown(window, { key: 'F1' });
      expect(mockSetPaymentMethod).toHaveBeenCalledWith('cash');

      fireEvent.keyDown(window, { key: 'Escape' });
      expect(mockOnClose).toHaveBeenCalled();
    });

    it('renders quick split buttons (كاش كامل, بطاقة كاملة, مناصفة) and executes presets', () => {
      render(
        <CheckoutModal {...baseProps} paymentMethod="split" cashReceived={600} cardReceived={600} />
      );

      const fullCardBtn = screen.getByText('بطاقة كاملة');
      fireEvent.click(fullCardBtn);
      expect(mockSetCashReceived).toHaveBeenCalledWith(0);
      expect(mockSetCardReceived).toHaveBeenCalledWith(1200);

      const fullCashBtn = screen.getByText('كاش كامل');
      fireEvent.click(fullCashBtn);
      expect(mockSetCashReceived).toHaveBeenCalledWith(1200);
      expect(mockSetCardReceived).toHaveBeenCalledWith(0);

      const halfBtn = screen.getByText('مناصفة (50/50)');
      fireEvent.click(halfBtn);
      expect(mockSetCashReceived).toHaveBeenCalledWith(600);
      expect(mockSetCardReceived).toHaveBeenCalledWith(600);
    });

    it('displays discount breakdown in ledger when cart has discounts applied', () => {
      // cart subtotal before discount: 600 * 2 = 1200, total = 1100 -> discount = 100
      render(<CheckoutModal {...baseProps} total={1100} />);
      expect(screen.getByText('الخصم المطبق على الفاتورة:')).toBeDefined();
    });
  });

  describe('2. CustomerSelectModal Enhancements (Keyboard Navigation & Debt Progress)', () => {
    const mockOnSelectCustomer = vi.fn();
    const mockOnAddCustomer = vi.fn();
    const mockOnClose = vi.fn();

    const sampleCustomers: Customer[] = [
      {
        id: 'c1',
        name: 'أحمد بن علي',
        phone: '0550112233',
        debt: 20000,
        creditLimit: 50000,
        category: 'retail',
        balance: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
      },
      {
        id: 'c2',
        name: 'كمال بلقاسم',
        phone: '0660445566',
        debt: 60000,
        creditLimit: 50000, // over limit!
        category: 'wholesale',
        balance: 0,
        creditBalance: 0,
        loyaltyPoints: 0,
        lifetimeValue: 0,
      },
      {
        id: 'c3',
        name: 'ياسين الجزائري',
        phone: '0770778899',
        debt: 0,
        creditLimit: 30000,
        category: 'semi_wholesale',
        balance: 0,
        creditBalance: 5000,
        loyaltyPoints: 0,
        lifetimeValue: 0,
      },
    ];

    it('navigates through customers with ArrowDown / ArrowUp and selects with Enter', () => {
      render(
        <CustomerSelectModal
          isOpen={true}
          onClose={mockOnClose}
          customers={sampleCustomers}
          onSelectCustomer={mockOnSelectCustomer}
          onAddCustomer={mockOnAddCustomer}
        />
      );

      // Initially first customer is highlighted
      expect(screen.getByText('أحمد بن علي')).toBeDefined();

      // Press ArrowDown to move to c2
      fireEvent.keyDown(window, { key: 'ArrowDown' });

      // Press Enter to select c2
      fireEvent.keyDown(window, { key: 'Enter' });
      expect(mockOnSelectCustomer).toHaveBeenCalledWith(sampleCustomers[1]);
    });

    it('renders debt limit warning and progress indicators for customers', () => {
      render(
        <CustomerSelectModal
          isOpen={true}
          onClose={mockOnClose}
          customers={sampleCustomers}
          onSelectCustomer={mockOnSelectCustomer}
          onAddCustomer={mockOnAddCustomer}
        />
      );

      // c2 is over limit
      expect(screen.getByText(/متجاوز للسقف/)).toBeDefined();
    });
  });

  describe('3. NumpadModal Contextual Quick Presets', () => {
    const mockOnConfirm = vi.fn();
    const mockOnClose = vi.fn();

    it('renders discount percentage chips when title includes "خصم"', () => {
      render(
        <NumpadModal
          isOpen={true}
          title="تطبيق خصم (%)"
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
        />
      );

      expect(screen.getByText('5%')).toBeDefined();
      expect(screen.getByText('10%')).toBeDefined();
      expect(screen.getByText('20%')).toBeDefined();
      expect(screen.getByText('50%')).toBeDefined();

      fireEvent.click(screen.getByText('15%'));
      fireEvent.click(screen.getByText('تأكيد'));
      expect(mockOnConfirm).toHaveBeenCalledWith(15);
    });

    it('renders weight chips when title includes "وزن"', () => {
      render(
        <NumpadModal
          isOpen={true}
          title="تعديل الوزن (كغ)"
          isPrice={true}
          onClose={mockOnClose}
          onConfirm={mockOnConfirm}
        />
      );

      expect(screen.getByText('0.25 كغ')).toBeDefined();
      expect(screen.getByText('0.5 كغ')).toBeDefined();
      expect(screen.getByText('1 كغ')).toBeDefined();

      fireEvent.click(screen.getByText('0.5 كغ'));
      fireEvent.click(screen.getByText('تأكيد'));
      expect(mockOnConfirm).toHaveBeenCalledWith(0.5);
    });
  });
});
