import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TaxesSettings from '../TaxesSettings';
import { useStore } from '../../../../store/useStore';
import { DEFAULT_SETTINGS } from '../../parseSettings';

describe('TaxesSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      settings: { ...DEFAULT_SETTINGS },
    });
  });

  it('renders creditMarkupPct and pricing fields with store values', () => {
    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        currency: 'د.ج',
        creditMarkupPct: 7.5,
        taxPercent: 0,
      },
    });

    render(<TaxesSettings />);

    expect(screen.getByDisplayValue('د.ج')).toBeInTheDocument();
    const markupInput = screen.getByTestId('credit-markup-input');
    expect(markupInput).toHaveValue(7.5);
    expect(screen.getAllByText(/نسبة هامش البيع بالآجل/i).length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByRole('button', { name: /حفظ إعدادات الأسعار والضرائب/i })
    ).toBeInTheDocument();
  });

  it('submits updated creditMarkupPct as number via saveSettings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      saveSettings: saveSpy,
    });

    render(<TaxesSettings />);

    const markupInput = screen.getByTestId('credit-markup-input');
    fireEvent.change(markupInput, { target: { value: '12' } });
    expect(markupInput).toHaveValue(12);

    const submitBtn = screen.getByRole('button', { name: /حفظ إعدادات الأسعار والضرائب/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          creditMarkupPct: 12,
        })
      );
    });
  });
});
