import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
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
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        products: [
          { id: 1, name: 'حليب', buyPrice: 500, price: 750 },
          { id: 2, name: 'قهوة', buyPrice: 350, price: 500 },
        ],
        settings: { requirePinForVoid: false },
      } as unknown as AppState)
    );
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
    await act(async () => {
      fireEvent.click(refundButton);
    });

    expect(notify.confirm).toHaveBeenCalled();
    expect(onRefundMock).toHaveBeenCalledWith(mockDoc);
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

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إرجاع الفاتورة بالكامل/i }));
    });

    const pinInput = screen.getByLabelText('رمز المشرف لإلغاء الفاتورة');
    await act(async () => {
      fireEvent.change(pinInput, { target: { value: '7788' } });
      fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإلغاء' }));
    });

    expect(onRefundMock).toHaveBeenCalledWith(mockDoc, '7788');
  });

  it('guards against double-click submission by disabling button and showing loading indicator', async () => {
    let resolveRefund: () => void = () => {};
    const onRefundMock = vi.fn().mockImplementation(
      () =>
        new Promise<void>(res => {
          resolveRefund = res;
        })
    );
    vi.mocked(notify.confirm).mockResolvedValue(true);

    render(
      <InvoiceDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        document={mockDoc}
        onRefund={onRefundMock}
      />
    );

    const refundButton = screen.getByRole('button', { name: /إرجاع الفاتورة بالكامل/i });
    // First click inside act
    await act(async () => {
      fireEvent.click(refundButton);
    });

    expect(onRefundMock).toHaveBeenCalledTimes(1);

    // Rapid second click while in-flight
    await act(async () => {
      fireEvent.click(refundButton);
    });
    expect(onRefundMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRefund();
    });
  });

  it('displays approver badge ("اعتُمدت بواسطة") on cancelled and return documents', () => {
    const cancelledWithApprover: ErpDocument = {
      ...mockDoc,
      status: 'cancelled',
      cancelledBy: 'admin_omar',
      approver_id: 7,
      approverName: 'عمر المدير',
    };

    const { rerender } = render(
      <InvoiceDetailsModal isOpen={true} onClose={vi.fn()} document={cancelledWithApprover} />
    );

    expect(screen.getByText(/اعتُمدت بواسطة/)).toBeDefined();
    expect(screen.getByText(/عمر المدير/)).toBeDefined();

    const returnWithMetaApprover: ErpDocument = {
      ...mockDoc,
      id: 'RET-TEST-002',
      type: 'return',
      approver_id: 9,
      metadata: JSON.stringify({
        paymentMethod: 'cash',
        approvedByName: 'كريم المشرف',
      }),
    };

    rerender(
      <InvoiceDetailsModal isOpen={true} onClose={vi.fn()} document={returnWithMetaApprover} />
    );

    expect(screen.getByText(/اعتُمدت بواسطة/)).toBeDefined();
    expect(screen.getByText(/كريم المشرف/)).toBeDefined();
  });

  it('shows inline Arabic alert when onRefund rejects with SELF_APPROVAL_FORBIDDEN', async () => {
    const selfApprovalErr = Object.assign(new Error('Self approval forbidden'), {
      status: 403,
      payload: { code: 'SELF_APPROVAL_FORBIDDEN' },
    });
    const onRefundMock = vi.fn().mockRejectedValueOnce(selfApprovalErr);
    const onCloseMock = vi.fn();
    vi.mocked(notify.confirm).mockResolvedValueOnce(true);

    render(
      <InvoiceDetailsModal
        isOpen={true}
        onClose={onCloseMock}
        document={mockDoc}
        onRefund={onRefundMock}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إرجاع الفاتورة بالكامل/i }));
    });

    expect(onCloseMock).not.toHaveBeenCalled();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('أنشأتها بنفسك');
  });

  it('opens supervisor PIN prompt and shows alert when onRefund rejects with SUPERVISOR_PIN_REQUIRED', async () => {
    const pinRequiredErr = Object.assign(new Error('PIN required'), {
      status: 403,
      payload: { code: 'SUPERVISOR_PIN_REQUIRED' },
    });
    const onRefundMock = vi.fn().mockRejectedValueOnce(pinRequiredErr);
    vi.mocked(notify.confirm).mockResolvedValueOnce(true);

    render(
      <InvoiceDetailsModal
        isOpen={true}
        onClose={vi.fn()}
        document={mockDoc}
        onRefund={onRefundMock}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /إرجاع الفاتورة بالكامل/i }));
    });

    expect(screen.getByLabelText('رمز المشرف لإلغاء الفاتورة')).toBeDefined();
    expect(screen.getByRole('alert').textContent).toContain('رمز المشرف');
  });
});
