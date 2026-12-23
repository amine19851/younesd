import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReportFilterBar } from '../ReportFilterBar';

describe('ReportFilterBar Component', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows AI Insights tab by default alongside financial and invoice tabs (ADR-PRE-RELEASE-POLISH-01)', () => {
    const setActiveTab = vi.fn();
    render(
      <ReportFilterBar
        activeTab="reports"
        setActiveTab={setActiveTab}
        dateRange="today"
        setDateRange={vi.fn()}
      />
    );

    expect(screen.getByText('التقارير المالية')).toBeDefined();
    expect(screen.getByText('سجل الفواتير والمبيعات')).toBeDefined();
    const aiBtn = screen.getByRole('button', { name: /التحليلات الذكية/i });
    expect(aiBtn).toBeDefined();

    fireEvent.click(aiBtn);
    expect(setActiveTab).toHaveBeenCalledWith('ai');
  });
});
