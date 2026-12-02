import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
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
        invoiceFooter: 'شكراً لتعاملكم',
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
    expect(screen.getByTestId('receipt-footer-preview')).toHaveTextContent('شكراً لتعاملكم');
  });

  it('submits updated creditMarkupPct and taxPercent as numbers via saveSettings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      saveSettings: saveSpy,
    });

    render(<TaxesSettings />);

    const markupInput = screen.getByTestId('credit-markup-input');
    fireEvent.change(markupInput, { target: { value: '12' } });
    expect(markupInput).toHaveValue(12);

    const taxInput = screen.getByTestId('tax-percent-input');
    fireEvent.change(taxInput, { target: { value: '19' } });
    expect(taxInput).toHaveValue(19);

    const submitBtn = screen.getByRole('button', { name: /حفظ إعدادات الأسعار والضرائب/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          creditMarkupPct: 12,
          taxPercent: 19,
        })
      );
    });
  });

  it('populates invoice footer when a preset button is clicked', () => {
    render(<TaxesSettings />);

    const presetBtn = screen.getByRole('button', {
      name: /شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام/i,
    });
    fireEvent.click(presetBtn);

    const textarea = screen.getByTestId('invoice-footer-input');
    expect(textarea).toHaveValue('شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.');
    expect(screen.getByTestId('receipt-footer-preview')).toHaveTextContent(
      'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.'
    );
  });

  it('blocks saving and shows inline error when creditMarkupPct is empty or out of range', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      saveSettings: saveSpy,
    });

    render(<TaxesSettings />);

    const markupInput = screen.getByTestId('credit-markup-input');
    const submitBtn = screen.getByRole('button', { name: /حفظ إعدادات الأسعار والضرائب/i });

    // Empty field
    fireEvent.change(markupInput, { target: { value: '' } });
    fireEvent.click(submitBtn);
    expect(screen.getByText('يرجى إدخال نسبة هامش البيع بالآجل')).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();

    // Out of range (> 100)
    fireEvent.change(markupInput, { target: { value: '150' } });
    fireEvent.click(submitBtn);
    expect(screen.getByText('يجب أن تكون النسبة بين 0 و 100%')).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('blocks saving and shows inline error when taxPercent is empty or out of range', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      saveSettings: saveSpy,
    });

    render(<TaxesSettings />);

    const taxInput = screen.getByTestId('tax-percent-input');
    const submitBtn = screen.getByRole('button', { name: /حفظ إعدادات الأسعار والضرائب/i });

    // Empty field
    fireEvent.change(taxInput, { target: { value: '' } });
    fireEvent.click(submitBtn);
    expect(screen.getByText('يرجى إدخال نسبة الضريبة')).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();

    // Out of range (> 100 or < 0)
    fireEvent.change(taxInput, { target: { value: '-5' } });
    fireEvent.click(submitBtn);
    expect(screen.getByText('يجب أن تكون نسبة الضريبة بين 0 و 100%')).toBeInTheDocument();
    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('allows toggling optional TVA engine (inclusive vs exclusive) and previews live tax', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveSpy });

    render(<TaxesSettings />);

    fireEvent.click(screen.getByTestId('tva-enabled-toggle'));
    fireEvent.change(screen.getByTestId('tax-percent-input'), { target: { value: '19' } });
    fireEvent.change(screen.getByTestId('tva-mode-select'), { target: { value: 'exclusive' } });

    expect(screen.getByTestId('receipt-footer-preview')).toHaveTextContent('342.00');

    fireEvent.click(screen.getByRole('button', { name: /حفظ إعدادات الأسعار والضرائب/i }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          tvaEnabled: true,
          tvaMode: 'exclusive',
          taxPercent: 19,
        })
      );
    });
  });

  it('syncs form fields when store settings hydrate asynchronously after mount', async () => {
    render(<TaxesSettings />);

    expect(screen.getByTestId('tva-enabled-toggle')).not.toBeChecked();

    act(() => {
      useStore.setState({
        settings: {
          ...DEFAULT_SETTINGS,
          tvaEnabled: true,
          tvaMode: 'exclusive',
          taxPercent: 19,
          creditMarkupPct: 8,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('tva-enabled-toggle')).toBeChecked();
      expect(screen.getByTestId('tva-mode-select')).toHaveValue('exclusive');
      expect(screen.getByTestId('tax-percent-input')).toHaveValue(19);
      expect(screen.getByTestId('credit-markup-input')).toHaveValue(8);
    });
  });
});
