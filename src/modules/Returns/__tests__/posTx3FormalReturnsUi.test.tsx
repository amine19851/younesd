import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, renderHook, act, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useReturn } from '../hooks/useReturn';
import { useReturnsHistory } from '../hooks/useReturnsHistory';
import { ReturnResultView } from '../components/ReturnResultView';
import { DocumentsAPI, ReturnsAPI } from '../../../api/client';
import { printerService } from '../../../core/hardware/printerService';
import { useStore } from '../../../store/useStore';
import type { ErpDocument } from '../../../shared/types';

vi.mock('../../../api/client', () => ({
  DocumentsAPI: {
    getById: vi.fn(),
    getAll: vi.fn().mockResolvedValue([]),
    cancel: vi.fn(),
  },
  ReturnsAPI: {
    submitReturn: vi.fn(),
  },
  CustomersAPI: {
    getById: vi.fn(),
  },
}));

vi.mock('../../../core/hardware/printerService', () => ({
  printerService: {
    printReceipt: vi.fn().mockResolvedValue({ success: true, mode: 'browser' }),
    openCashDrawer: vi.fn().mockResolvedValue({ success: true }),
  },
}));

vi.mock('../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

describe('Wave POS-TX-3 — Dynamic Window, Bounded History, Damaged Disposition, Cashier PIN, Void & 80mm Print', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      settings: {
        returnWindowHours: 72,
      },
      currentUser: {
        id: 12,
        username: 'cashier1',
        fullName: 'كاشير 1',
        role: { id: 3, name: 'cashier', permissions: [] },
      },
      setDocuments: vi.fn(),
      upsertProduct: vi.fn(),
      setCustomers: vi.fn(),
    } as never);
  });

  it('respects dynamic returnWindowHours (72h), auto-sets damaged disposition, enforces cashier PIN, and supports voidSale', async () => {
    const thirtySixHoursAgo = new Date(Date.now() - 36 * 60 * 60 * 1000).toISOString();
    vi.mocked(DocumentsAPI.getById).mockResolvedValue({
      id: 'DOC-SAL-72H',
      type: 'sale',
      date: thirtySixHoursAgo,
      amount: 1000,
      details: {
        cart: [{ id: 1, name: 'سلعة اختبار', qty: 2, price: 500 }],
      },
      metadata: {},
    } as unknown as ErpDocument);
    vi.mocked(DocumentsAPI.getAll).mockResolvedValue([]);
    vi.mocked(ReturnsAPI.submitReturn).mockResolvedValue({
      success: true,
      document: { id: 'DOC-RET-72H', type: 'return', amount: 500, details: { items: [] } },
      products: [],
    });
    vi.mocked(DocumentsAPI.cancel).mockResolvedValue({
      success: true,
      invoice: { id: 'DOC-SAL-72H', status: 'cancelled' } as unknown as ErpDocument,
    });

    const { result } = renderHook(() => useReturn());

    await act(async () => {
      await result.current.loadSale('DOC-SAL-72H');
    });

    // 36h-old sale is STILL valid under 72h returnWindowHours!
    expect(result.current.returnWindowHours).toBe(72);
    expect(result.current.saleSummary?.isExpired).toBe(false);
    expect(result.current.isCashier).toBe(true);

    act(() => {
      result.current.setDocId('DOC-SAL-72H');
      result.current.setQty(1, 1);
      result.current.setReason('damaged');
      result.current.setRefundMethod('bank');
    });

    // Auto-switched to damaged disposition and blocked until supervisorPin is entered
    expect(result.current.restockDisposition).toBe('damaged');
    expect(result.current.canSubmit).toBe(false);

    act(() => {
      result.current.setSupervisorPin('2468');
    });
    expect(result.current.canSubmit).toBe(true);

    await act(async () => {
      await result.current.submit();
    });

    expect(ReturnsAPI.submitReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        originalDocId: 'DOC-SAL-72H',
        refundMethod: 'bank',
        restockDisposition: 'damaged',
        supervisorPin: '2468',
      })
    );

    // Void flow passes supervisorPin
    let voided = false;
    await act(async () => {
      voided = await result.current.voidSale('إلغاء خطأ');
    });
    expect(voided).toBe(true);
    expect(DocumentsAPI.cancel).toHaveBeenCalledWith(
      'DOC-SAL-72H',
      expect.objectContaining({
        reason: 'إلغاء خطأ',
        supervisorPin: '2468',
      })
    );
  });

  it('uses bounded type+limit queries in useReturnsHistory instead of unbounded DocumentsAPI.getAll()', async () => {
    vi.mocked(DocumentsAPI.getAll).mockResolvedValue([]);
    const { result } = renderHook(() => useReturnsHistory());
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(DocumentsAPI.getAll).toHaveBeenCalledWith({ type: 'return', limit: 300 });
    expect(DocumentsAPI.getAll).toHaveBeenCalledWith({ type: 'sale', limit: 300 });
  });

  it('sends 80mm thermal print job via printerService from ReturnResultView', async () => {
    render(
      <ReturnResultView
        result={{
          success: true,
          document: {
            id: 'DOC-RET-THERMAL-1',
            type: 'return',
            amount: 1200,
            details: {
              originalDocId: 'DOC-SAL-1',
              restockDisposition: 'damaged',
              items: [{ name: 'عصير', returnQty: 2, refundPrice: 600, lineRefund: 1200 }],
            },
            metadata: {
              refundMethod: 'bank',
            },
          },
        }}
        onClose={vi.fn()}
      />
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('print-thermal-return-btn'));
    });

    expect(printerService.printReceipt).toHaveBeenCalledWith(
      expect.objectContaining({
        documentType: 'return',
        refundMethod: 'bank',
        invoiceNumber: 'DOC-RET-THERMAL-1',
        totalCents: 120000,
      }),
      expect.any(Object)
    );
  });
});
