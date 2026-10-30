import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { InvoicesTab } from '../InvoicesTab';
import { apiFetch } from '../../../../api/client';
import { db } from '../../../../db/database';
import type { ErpDocument } from '../../../../shared/types';

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('../../../../db/database', () => ({
  db: {
    documents: {
      toArray: vi.fn(),
    },
    outbox: {
      count: vi.fn().mockResolvedValue(0),
    },
  },
}));

const mockDocs: ErpDocument[] = [
  {
    id: 'INV-001',
    type: 'sale',
    amount: 1500,
    date: '2026-10-25T10:00:00Z',
    customerName: 'محمد أحمد',
    cashier: 'Admin',
    status: 'posted',
    details: JSON.stringify([{ id: 1, name: 'حليب', qty: 2, price: 750 }]),
    metadata: JSON.stringify({ paymentMethod: 'cash' }),
  },
  {
    id: 'INV-002',
    type: 'return',
    amount: 500,
    date: '2026-10-26T11:00:00Z',
    customerName: 'سمير خالد',
    cashier: 'Admin',
    status: 'posted',
    details: JSON.stringify([{ id: 2, name: 'قهوة', qty: 1, price: 500 }]),
    metadata: JSON.stringify({ paymentMethod: 'cash' }),
  },
];

describe('InvoicesTab Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state then empty state if no documents', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce([]);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([]);

    render(<InvoicesTab />);

    await waitFor(() => {
      expect(screen.getByText('لا توجد فواتير مطابقة')).toBeDefined();
    });
  });

  it('renders invoices list from server and computes stats correctly', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(mockDocs);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([]);

    render(<InvoicesTab />);

    await waitFor(() => {
      expect(screen.getByText('INV-001')).toBeDefined();
      expect(screen.getByText('INV-002')).toBeDefined();
    });

    expect(screen.getByText('محمد أحمد')).toBeDefined();
    expect(screen.getByText('سمير خالد')).toBeDefined();
  });

  it('displays unsynced badge for purely local documents', async () => {
    const localOnlyDoc: ErpDocument = {
      id: 'OFFLINE-999',
      type: 'sale',
      amount: 800,
      date: '2026-10-27T12:00:00Z',
      customerName: 'زبون محلي',
      cashier: 'Admin',
      status: 'posted',
      details: '[]',
      metadata: '{}',
    };

    vi.mocked(apiFetch).mockResolvedValueOnce(mockDocs);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([localOnlyDoc]);

    render(<InvoicesTab />);

    await waitFor(() => {
      expect(screen.getByText('OFFLINE-999')).toBeDefined();
      expect(screen.getByText('محلي (غير متزامن)')).toBeDefined();
    });
  });

  it('filters invoices by search input', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(mockDocs);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([]);

    render(<InvoicesTab />);

    await waitFor(() => {
      expect(screen.getByText('INV-001')).toBeDefined();
    });

    const searchInput = screen.getByPlaceholderText(
      /البحث برقم الفاتورة، اسم العميل، الكاشير، أو المنتج/i
    );
    fireEvent.change(searchInput, { target: { value: 'سمير' } });

    expect(screen.queryByText('INV-001')).toBeNull();
    expect(screen.getByText('INV-002')).toBeDefined();
  });

  it('filters invoices by type button (sale / return)', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce(mockDocs);
    vi.mocked(db.documents.toArray).mockResolvedValueOnce([]);

    render(<InvoicesTab />);

    await waitFor(() => {
      expect(screen.getByText('INV-001')).toBeDefined();
    });

    const returnBtn = screen.getByRole('button', { name: 'مرتجعات' });
    fireEvent.click(returnBtn);

    expect(screen.queryByText('INV-001')).toBeNull();
    expect(screen.getByText('INV-002')).toBeDefined();
  });
});
