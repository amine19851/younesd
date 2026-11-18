import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InvoiceDetailsModal } from '../InvoiceDetailsModal';
import type { ErpDocument } from '../../../../shared/types';
import { notify } from '../../../../shared/notify';
import { useStore, type AppState } from '../../../../store/useStore';

vi.mock('../../../../shared/notify', () => ({
  notify: {
    confirm: vi.fn(),
  },
}));

vi.mock('../../../../store/useStore', () => ({
  useStore: vi.fn(selector =>
    selector({
      products: [
        { id: 1, name: 'حليب', buyPrice: 500, price: 750 },
        { id: 2, name: 'قهوة', buyPrice: 350, price: 500 },
      ],
    })
  ),
}));

const mockDoc: ErpDocument = {
  id: 'INV-TEST-001',
  type: 'sale',
  amount: 2000,
  date: '2026-10-30T10:00:00Z',
  customerName: 'أحمد التونسي',
  cashier: 'سارة',
  status: 'posted',
  details: JSON.stringify([
    { id: 1, name: 'حليب', qty: 2, price: 750 },
    { id: 2, name: 'قهوة', qty: 1, price: 500 },
  ]),
  metadata: JSON.stringify({ paymentMethod: 'cash', customerPhone: '0555123456' }),
};

describe('InvoiceDetailsModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when isOpen is false', () => {
    const { container } = render(
      <InvoiceDetailsModal isOpen={false} onClose={vi.fn()} document={mockDoc} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders invoice details correctly when open', () => {
    render(<InvoiceDetailsModal isOpen={true} onClose={vi.fn()} document={mockDoc} />);

    expect(screen.getAllByText('INV-TEST-001').length).toBeGreaterThan(0);
    expect(screen.getAllByText('أحمد التونسي').length).toBeGreaterThan(0);
    expect(screen.getAllByText('سارة').length).toBeGreaterThan(0);
    expect(screen.getByText('0555123456')).toBeDefined();
    expect(screen.getAllByText('حليب').length).toBeGreaterThan(0);
    expect(screen.getAllByText('قهوة').length).toBeGreaterThan(0);
    expect(screen.getByText('مكتملة')).toBeDefined();
  });

  it('calls window.print when print button is clicked', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    render(<InvoiceDetailsModal isOpen={true} onClose={vi.fn()} document={mockDoc} />);

    const printButtons = screen.getAllByRole('button', { name: /طباعة/i });
    expect(printButtons[0]).toBeDefined();
    fireEvent.click(printButtons[0] as HTMLElement);

    expect(printSpy).toHaveBeenCalled();
    printSpy.mockRestore();
  });

  it('calls onRefund when user confirms invoice return', async () => {
    const onRefundMock = vi.fn();
    vi.mocked(notify.confirm).mockResolvedValueOnce(true);

    render(
      <InvoiceDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        document={mockDoc}
        onRefund={onRefundMock}
      />
    );

    const refundButton = screen.getByRole('button', { name: /إرجاع الفاتورة بالكامل/i });
    fireEvent.click(refundButton);

    expect(notify.confirm).toHaveBeenCalled();
    // Wait for promise resolution
    await vi.waitFor(() => {
      expect(onRefundMock).toHaveBeenCalledWith(mockDoc);
    });
  });

  it('recognizes isVoided=true as a cancelled invoice even when status is posted', () => {
    const voidedDoc: ErpDocument = {
      ...mockDoc,
      status: 'posted',
      isVoided: true,
    };

    render(<InvoiceDetailsModal isOpen={true} onClose={vi.fn()} document={voidedDoc} />);

    expect(screen.getByText('فاتورة مبيعات ملغاة')).toBeDefined();
    expect(screen.getByText('ملغاة')).toBeDefined();
  });

  it('prompts for supervisor PIN before calling onRefund when requirePinForVoid is enabled', async () => {
    vi.mocked(useStore).mockImplementation((selector: (state: AppState) => unknown) =>
      selector({
        products: [
          { id: 1, name: 'حليب', buyPrice: 500, price: 750 },
          { id: 2, name: 'قهوة', buyPrice: 350, price: 500 },
        ],
        settings: { requirePinForVoid: true },
      } as unknown as AppState)
    );
    const onRefundMock = vi.fn();

    render(
      <InvoiceDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        document={mockDoc}
        onRefund={onRefundMock}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /إرجاع الفاتورة بالكامل/i }));

    const pinInput = screen.getByLabelText('رمز المشرف لإلغاء الفاتورة');
    fireEvent.change(pinInput, { target: { value: '7788' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإلغاء' }));

    await vi.waitFor(() => {
      expect(onRefundMock).toHaveBeenCalledWith(mockDoc, '7788');
    });
  });
});
