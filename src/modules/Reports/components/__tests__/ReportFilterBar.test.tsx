import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ReportFilterBar } from '../ReportFilterBar';

describe('ReportFilterBar Component', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('hides AI tab by default when VITE_SHOW_AI_REPORTS is not set', () => {
    render(
      <ReportFilterBar
        activeTab="reports"
        setActiveTab={vi.fn()}
        dateRange="today"
        setDateRange={vi.fn()}
      />
    );

    expect(screen.getByText('التقارير المالية')).toBeDefined();
    expect(screen.getByText('سجل الفواتير والمبيعات')).toBeDefined();
    expect(screen.queryByText(/التحليلات الذكية/i)).toBeNull();
  });

  it('shows AI tab when VITE_SHOW_AI_REPORTS is "true"', () => {
    const originalEnv = import.meta.env.VITE_SHOW_AI_REPORTS;
    try {
      (import.meta.env as Record<string, unknown>).VITE_SHOW_AI_REPORTS = 'true';
      render(
        <ReportFilterBar
          activeTab="reports"
          setActiveTab={vi.fn()}
          dateRange="today"
          setDateRange={vi.fn()}
        />
      );

      expect(screen.getByText(/التحليلات الذكية/i)).toBeDefined();
    } finally {
      (import.meta.env as Record<string, unknown>).VITE_SHOW_AI_REPORTS = originalEnv;
    }
  });
});
