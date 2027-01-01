import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AIInsightsTab } from '../AIInsightsTab';
import { apiFetch } from '../../../../api/client';

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

describe('AIInsightsTab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders initial state correctly', () => {
    render(<AIInsightsTab />);
    expect(screen.getByText('التحليلات الذكية (AI Insights)')).toBeTruthy();
    expect(screen.getByText('التقارير الذكية غير مفعلة')).toBeTruthy();
  });

  it('fetches and displays insights successfully', async () => {
    const mockInsights = {
      executiveSummary: 'Great month overall.',
      strengths: ['High sales', 'Low returns'],
      warnings: ['Low stock on milk'],
      recommendations: ['Buy more milk'],
    };

    vi.mocked(apiFetch).mockResolvedValueOnce({
      success: true,
      insights: mockInsights,
    });

    render(<AIInsightsTab />);

    const btn = screen.getByRole('button', { name: /توليد تقرير ذكي/i }) as HTMLButtonElement;
    fireEvent.click(btn);

    // Should show loading state
    expect(btn.disabled).toBe(true);

    await waitFor(() => {
      expect(screen.getByText('Great month overall.')).toBeTruthy();
    });

    expect(screen.getByText('High sales')).toBeTruthy();
    expect(screen.getByText('Low returns')).toBeTruthy();
    expect(screen.getByText('Low stock on milk')).toBeTruthy();
    expect(screen.getByText('Buy more milk')).toBeTruthy();

    // Wait for loading to finish to avoid act warnings
    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: /توليد تقرير ذكي/i }) as HTMLButtonElement).disabled
      ).toBe(false);
    });
  });

  it('displays error message on api failure', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      success: false,
      message: 'Failed to generate report',
    });

    render(<AIInsightsTab />);

    const btn = screen.getByRole('button', { name: /توليد تقرير ذكي/i }) as HTMLButtonElement;
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByText('Failed to generate report')).toBeTruthy();
    });

    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: /توليد تقرير ذكي/i }) as HTMLButtonElement).disabled
      ).toBe(false);
    });
  });

  it('displays error message on network failure', async () => {
    vi.mocked(apiFetch).mockRejectedValueOnce(new Error('Network error'));

    render(<AIInsightsTab />);

    const btn = screen.getByRole('button', { name: /توليد تقرير ذكي/i }) as HTMLButtonElement;
    fireEvent.click(btn);

    await waitFor(() => {
      expect(screen.getByText('Network error')).toBeTruthy();
    });

    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: /توليد تقرير ذكي/i }) as HTMLButtonElement).disabled
      ).toBe(false);
    });
  });

  it('fetches real local statistical insights via ?mode=local and shows source badge', async () => {
    vi.mocked(apiFetch).mockResolvedValueOnce({
      success: true,
      source: 'local',
      insights: {
        executiveSummary: 'تحليل مالي إحصائي لآخر 30 يوماً: صافي المبيعات 50,000 د.ج',
        strengths: ['ربحية مستقرة'],
        warnings: ['صنف واحد منخفض المخزون'],
        recommendations: ['اطلب تمويناً فورياً'],
      },
    });

    render(<AIInsightsTab />);

    const localBtn = screen.getByRole('button', { name: /تحليل إحصائي فوري/i });
    fireEvent.click(localBtn);

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith(
        '/api/ai/financial-insights?mode=local',
        expect.objectContaining({ timeoutMs: 25000, retries: 0 })
      );
      expect(screen.getByText(/صافي المبيعات 50,000 د.ج/)).toBeTruthy();
      expect(screen.getByTestId('insights-source-badge')).toHaveTextContent(
        'تحليل إحصائي محلي دقيق'
      );
    });
  });

  it('auto-displays fallback localInsights when AI endpoint fails with payload and supports refresh=1', async () => {
    const errWithPayload = Object.assign(new Error('مفتاح Gemini غير مهيأ'), {
      status: 503,
      code: 'AI_KEY_MISSING',
      payload: {
        success: false,
        localInsights: {
          executiveSummary: 'ملخص محلي فوري تلقائي',
          strengths: ['نقطة قوة محلية'],
          warnings: [],
          recommendations: ['أضف مفتاح Gemini'],
        },
      },
    });
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(errWithPayload)
      .mockResolvedValueOnce({
        success: true,
        source: 'ai',
        insights: {
          executiveSummary: 'تقرير محدث من Gemini',
          strengths: ['نمو قوي'],
          warnings: [],
          recommendations: ['توسع'],
        },
      });

    render(<AIInsightsTab />);

    fireEvent.click(screen.getByRole('button', { name: /توليد تقرير ذكي/i }));

    await waitFor(() => {
      expect(screen.getByText('ملخص محلي فوري تلقائي')).toBeTruthy();
      expect(screen.getByText('مفتاح Gemini غير مهيأ')).toBeTruthy();
      expect(screen.getByTestId('insights-source-badge')).toHaveTextContent(
        'تحليل إحصائي محلي دقيق'
      );
    });

    fireEvent.click(screen.getByTestId('refresh-ai-insights-btn'));

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledWith(
        '/api/ai/financial-insights?refresh=1',
        expect.objectContaining({ timeoutMs: 70000, retries: 0 })
      );
      expect(screen.getByText('تقرير محدث من Gemini')).toBeTruthy();
    });
  });

  it('auto-falls back to ?mode=local when AI insights times out with REQUEST_TIMEOUT', async () => {
    const timeoutErr = Object.assign(new Error('انتهت مهلة الاتصال بالخادم'), {
      status: 0,
      code: 'REQUEST_TIMEOUT',
    });
    vi.mocked(apiFetch)
      .mockRejectedValueOnce(timeoutErr)
      .mockResolvedValueOnce({
        success: true,
        source: 'local',
        insights: {
          executiveSummary: 'تحليل محلي بديل بعد انقطاع المهلة',
          strengths: ['استمرارية فورية'],
          warnings: [],
          recommendations: ['أعد المحاولة عند تحسن الإنترنت'],
        },
      });

    render(<AIInsightsTab />);
    fireEvent.click(screen.getByRole('button', { name: /توليد تقرير ذكي/i }));

    await waitFor(() => {
      expect(screen.getByText('تحليل محلي بديل بعد انقطاع المهلة')).toBeTruthy();
      expect(screen.getByTestId('insights-source-badge')).toHaveTextContent(
        'تحليل إحصائي محلي دقيق'
      );
    });
  });
});
