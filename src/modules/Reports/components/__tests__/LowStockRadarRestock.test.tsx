import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { LowStockRadar } from '../LowStockRadar';
import { apiFetch } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

describe('LowStockRadar AI-W4 Smart Restock Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.sessionStorage.clear();
    useStore.setState({
      products: [
        {
          id: 77,
          name: 'زيت المائدة 5 لتر',
          barcode: '613000000077',
          buyPrice: 520,
          sellPrice: 600,
          shopStock: 2,
          warehouseStock: 0,
          minStock: 10,
          category: 'مواد أساسية',
        } as never,
      ],
      pendingPurchaseDraft: null,
    });
  });

  it('loads predictive restock candidates and sends selected items to pendingPurchaseDraft in 1 click', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      success: true,
      source: 'local',
      recommendations: [
        {
          productId: 77,
          productName: 'زيت المائدة 5 لتر',
          currentStock: 2,
          minStock: 10,
          dailyVelocity: 3.5,
          recommendedQty: 47,
          reason: 'نفاد متوقع خلال أقل من يومين',
        },
      ],
    });

    render(<LowStockRadar items={[]} isLoading={false} />);

    fireEvent.click(screen.getByTestId('restock-load-local-btn'));

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith(
        '/api/predictive-restock?mode=local',
        expect.objectContaining({ timeoutMs: 25000, retries: 0 })
      );
      expect(screen.getByText('زيت المائدة 5 لتر')).toBeInTheDocument();
      expect(screen.getByText('+47')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('restock-create-po-btn'));

    const draft = useStore.getState().pendingPurchaseDraft;
    expect(draft).not.toBeNull();
    expect(draft?.source).toBe('predictive-restock');
    expect(draft?.items).toEqual([
      {
        productId: 77,
        barcode: '613000000077',
        productName: 'زيت المائدة 5 لتر',
        qty: 47,
        unitPrice: 520,
      },
    ]);
    expect(window.location.hash).toBe('#/suppliers');
  });

  it('auto-falls back to ?mode=local when AI restock analysis times out with REQUEST_TIMEOUT', async () => {
    const timeoutErr = Object.assign(new Error('انتهت مهلة الاتصال بالخادم'), {
      status: 0,
      code: 'REQUEST_TIMEOUT',
    });
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({
        success: true,
        source: 'local',
        recommendations: [
          {
            productId: 77,
            productName: 'زيت المائدة 5 لتر',
            currentStock: 2,
            minStock: 10,
            dailyVelocity: 2.5,
            recommendedQty: 30,
            reason: 'تحليل محلي تلقائي',
          },
        ],
      });

    render(<LowStockRadar items={[]} isLoading={false} />);
    fireEvent.click(screen.getByTestId('restock-load-ai-btn'));

    await waitFor(() => {
      expect(apiFetch).toHaveBeenNthCalledWith(
        1,
        '/api/predictive-restock?mode=auto',
        expect.objectContaining({ timeoutMs: 70000, retries: 0 })
      );
      expect(apiFetch).toHaveBeenNthCalledWith(
        2,
        '/api/predictive-restock?mode=local',
        expect.objectContaining({ timeoutMs: 25000, retries: 0 })
      );
      expect(screen.getByText('زيت المائدة 5 لتر')).toBeInTheDocument();
      expect(screen.getByText('+30')).toBeInTheDocument();
    });
  });
});
