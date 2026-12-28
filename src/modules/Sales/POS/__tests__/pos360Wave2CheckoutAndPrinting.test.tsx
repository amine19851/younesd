import React from 'react';
import { act, render, screen, fireEvent, renderHook } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { CheckoutModal } from '../components/CheckoutModal';
import { useCartLogic } from '../hooks/useCartLogic';
import { PrinterService } from '../../../../core/hardware/printerService';
import type { CartItem, Customer } from '../../../../shared/types';

vi.mock('../../../../shared/utils/customerDisplaySocket', () => ({
  broadcastCartToCustomerDisplay: vi.fn(),
}));

describe('Wave POS-360-W2 — CheckoutModal PIN/Exchange Parity, Exclusive TVA Exchange, Debt Preview & Thermal Print', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  const makeItem = (overrides: Partial<CartItem> = {}): CartItem =>
    ({
      id: 101,
      cartItemId: 'line-1',
      name: 'حليب 1 لتر',
      barcode: '61300101',
      qty: 1,
      price: 1000,
      sellPrice: 1000,
      buyPrice: 700,
      shopStock: 10,
      warehouseStock: 0,
      minStock: 1,
      category: 'ألبان',
      ...overrides,
    }) as CartItem;

  const makeCustomer = (overrides: Partial<Customer> = {}): Customer =>
    ({
      id: 22,
      name: 'يوسف الزبون',
      phone: '0550112233',
      debt: 500,
      creditBalance: 0,
      loyaltyPoints: 0,
      lifetimeValue: 0,
      ...overrides,
    }) as Customer;

  it('[POS-H1] preserves supervisorPinError on modal open, shows PIN input & sends supervisorPin on positive-net exchange', async () => {
    const onConfirmSale = vi.fn().mockResolvedValue(undefined);
    const onClearSupervisorPinError = vi.fn();

    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={[
          makeItem({ id: 1, cartItemId: 'ret-1', qty: -1, price: 800 }),
          makeItem({ id: 2, cartItemId: 'sal-1', qty: 1, price: 1200 }),
        ]}
        total={400}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        cashReceived={400}
        setCashReceived={vi.fn()}
        hasCustomer={false}
        selectedCustomer={null}
        customers={[]}
        onConfirmSale={onConfirmSale}
        isSubmitting={false}
        isExchangeCart={true}
        exchangeSummary={{
          returnTotal: 800,
          saleTotal: 1200,
          netDiff: 400,
          returnTotalCents: 80000,
          saleTotalCents: 120000,
          netDiffCents: 40000,
          appliedDiscountCents: 0,
        }}
        requirePinForVoid={true}
        supervisorPinError="رمز المشرف مطلوب لإتمام الاستبدال"
        onClearSupervisorPinError={onClearSupervisorPinError}
      />
    );

    // Must NOT wipe supervisorPinError on initial open!
    expect(onClearSupervisorPinError).not.toHaveBeenCalled();
    expect(screen.getByText('رمز المشرف مطلوب لإتمام الاستبدال')).toBeInTheDocument();

    const pinInput = screen.getByLabelText(/رمز المشرف السري للاستبدال/);
    expect(pinInput).toBeInTheDocument();

    fireEvent.change(pinInput, { target: { value: '246810' } });
    expect(onClearSupervisorPinError).toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-checkout-btn'));
    });
    expect(onConfirmSale).toHaveBeenCalledWith(
      expect.objectContaining({
        supervisorPin: '246810',
      })
    );
  });

  it('[POS-H1] still shows oversold warning & negative-stock PIN guard on negative-net exchange when replacement item is oversold', () => {
    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={[
          makeItem({ id: 1, cartItemId: 'ret-1', qty: -1, price: 1200 }),
          makeItem({ id: 2, cartItemId: 'sal-1', qty: 1, price: 800, shopStock: 0 }),
        ]}
        total={-400}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        cashReceived={0}
        setCashReceived={vi.fn()}
        hasCustomer={false}
        selectedCustomer={null}
        customers={[]}
        onConfirmSale={vi.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
        isExchangeCart={true}
        oversoldItems={[
          {
            productId: 2,
            productName: 'سلعة بديلة نافدة',
            stockBefore: 0,
            requestedQty: 1,
            stockAfter: -1,
            oversoldQty: 1,
            hasMissingCost: false,
          },
        ]}
        requirePinForNegativeStock={true}
      />
    );

    expect(screen.getByText(/تنبيه بيع بالسالب/)).toBeInTheDocument();
    expect(screen.getByText(/سلعة بديلة نافدة/)).toBeInTheDocument();
    expect(screen.getByTestId('confirm-checkout-btn')).toBeDisabled();
  });

  it('[POS-H2] computes Exclusive TVA accurately on both return & replacement legs in useCartLogic exchangeSummary', () => {
    const retItem = makeItem({ id: 1, cartItemId: 'r1', qty: -1, price: 1000 });
    const salItem = makeItem({ id: 2, cartItemId: 's1', qty: 1, price: 2000 });

    const hook = renderHook(() =>
      useCartLogic(undefined, {
        taxPolicy: { tvaEnabled: true, taxPercent: 19, tvaMode: 'exclusive' },
      })
    );
    act(() => {
      hook.result.current.restoreCart([retItem, salItem], 'cash', false);
    });

    expect(hook.result.current.isExchangeCart).toBe(true);
    expect(hook.result.current.exchangeSummary?.returnTotal).toBe(1190);
    expect(hook.result.current.exchangeSummary?.saleTotal).toBe(2380);
    expect(hook.result.current.exchangeSummary?.netDiff).toBe(1190);
    expect(hook.result.current.total).toBe(1190);
  });

  it('[POS-H4] shows forcedCreditOverride debt-absorption notice and reduced debt preview for indebted customer return', () => {
    render(
      <CheckoutModal
        isOpen={true}
        onClose={vi.fn()}
        cart={[makeItem({ qty: -1, price: 300 })]}
        total={-300}
        paymentMethod="cash"
        setPaymentMethod={vi.fn()}
        cashReceived={0}
        setCashReceived={vi.fn()}
        hasCustomer={true}
        selectedCustomer={makeCustomer({ debt: 500 })}
        customers={[makeCustomer({ debt: 500 })]}
        onConfirmSale={vi.fn().mockResolvedValue(undefined)}
        isSubmitting={false}
      />
    );

    expect(
      screen.getByText(/سيتم خصم قيمة المرتجع تلقائياً من دين الزبون القائم/)
    ).toBeInTheDocument();
    // 500 debt - 300 return = 200 remaining debt
    expect(screen.getByText(/200[.,]00 دج/)).toBeInTheDocument();
  });

  it('[POS-H5] printBrowser includes TVA, card, credit, remainingDebt lines and triggers openCashDrawer when printerIp & autoOpenDrawer are set', () => {
    const svc = new PrinterService();
    const openDrawerSpy = vi.spyOn(svc, 'openCashDrawer').mockResolvedValue({ success: true });
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    let capturedHtml = '';
    const origPrint = window.print;
    printSpy.mockImplementation(() => {
      capturedHtml = document.getElementById('superpos-browser-print-root')?.innerHTML || '';
    });

    const res = svc.printBrowser(
      {
        documentType: 'sale',
        invoiceNumber: 'DOC-SAL-999',
        items: [{ name: 'قهوة', quantity: 1, unitPriceCents: 100000, totalCents: 100000 }],
        subtotalCents: 100000,
        taxCents: 19000,
        taxPercent: 19,
        totalCents: 119000,
        payments: {
          cashCents: 50000,
          cardCents: 30000,
          creditCents: 39000,
          changeCents: 0,
        },
        remainingDebtCents: 89000,
      },
      {
        storeName: 'متجر يونس',
        autoOpenDrawer: true,
        printerIp: '192.168.1.200',
      }
    );

    expect(res.success).toBe(true);
    expect(capturedHtml).toContain('الضريبة (19%)');
    expect(capturedHtml).toContain('المدفوع بالبطاقة');
    expect(capturedHtml).toContain('المسجل آجل (دين)');
    expect(capturedHtml).toContain('مجموع الدين المتبقي');
    expect(openDrawerSpy).toHaveBeenCalledTimes(1);

    window.print = origPrint;
  });
});
