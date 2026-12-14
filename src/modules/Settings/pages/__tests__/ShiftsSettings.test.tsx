import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ShiftsSettings from '../ShiftsSettings';
import { useStore } from '../../../../store/useStore';
import { DEFAULT_SETTINGS } from '../../parseSettings';

describe('ShiftsSettings — Policy Controls & Lock Date', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      currentUser: null,
      settings: {
        ...DEFAULT_SETTINGS,
        requirePinForVoid: false,
        enforceShiftBalance: false,
        enforceOpenShift: false,
        lockDate: '',
      },
      saveSettings: vi.fn().mockResolvedValue({ success: true }),
    });
  });

  it('enables policy toggles and configurable 3-mode negative stock policy card', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveSpy });

    render(<ShiftsSettings />);

    expect(screen.getByText('طلب رمز المشرف لإلغاء الفواتير')).toBeInTheDocument();
    expect(screen.getByText('إلزام تطابق الدرج عند إغلاق الوردية')).toBeInTheDocument();
    expect(screen.getByText('إلزام فتح وردية قبل البيع (نقاط البيع)')).toBeInTheDocument();
    expect(screen.getByText('سياسة البيع بالسالب الاختياري (Negative Stock)')).toBeInTheDocument();
    expect(screen.getByText('معطّل (افتراضي آمن)')).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBe(5);
    expect(checkboxes[0]).not.toBeDisabled(); // requirePinForVoid
    expect(checkboxes[1]).not.toBeDisabled(); // enforceShiftBalance
    expect(checkboxes[2]).not.toBeDisabled(); // enforceOpenShift
    expect(checkboxes[3]).toBeDisabled(); // negativeStockBlockFefo disabled while mode is 'off'
    expect(checkboxes[4]).toBeDisabled(); // requirePinForNegativeStock disabled while mode is 'off'

    fireEvent.click(checkboxes[0]!);
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({ requirePinForVoid: true });
    });

    fireEvent.click(checkboxes[1]!);
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({ enforceShiftBalance: true });
    });

    fireEvent.click(checkboxes[2]!);
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({ enforceOpenShift: true });
    });

    // Enable per_product negative stock mode and configure cap + FEFO + PIN
    const perProductRadio = screen.getByRole('radio', { name: /حسب المنتج/i });
    fireEvent.click(perProductRadio);
    expect(checkboxes[3]).not.toBeDisabled();
    expect(checkboxes[4]).not.toBeDisabled();

    const capInput = document.getElementById('negative-stock-max-cap-input') as HTMLInputElement;
    fireEvent.change(capInput, { target: { value: '10' } });
    fireEvent.click(checkboxes[3]!); // toggle blockFefo false
    fireEvent.click(checkboxes[4]!); // toggle requirePin true

    fireEvent.click(screen.getByRole('button', { name: /حفظ سياسة البيع بالسالب/i }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({
        negativeStockMode: 'per_product',
        negativeStockMaxCap: 10,
        negativeStockBlockFefo: false,
        requirePinForNegativeStock: true,
      });
    });
  });

  it('locks negative stock controls for non-admin users', () => {
    useStore.setState({
      currentUser: {
        id: 2,
        fullName: 'Cashier',
        role: { id: 2, name: 'cashier', permissions: [] },
      },
      settings: {
        ...DEFAULT_SETTINGS,
        negativeStockMode: 'global',
      },
    });
    render(<ShiftsSettings />);
    expect(screen.getByRole('button', { name: /حفظ سياسة البيع بالسالب/i })).toBeDisabled();
  });

  it('enables lockDate input and saves or clears lock date via saveSettings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      currentUser: null,
      settings: {
        ...DEFAULT_SETTINGS,
        lockDate: '2026-10-01',
      },
      saveSettings: saveSpy,
    });

    render(<ShiftsSettings />);

    expect(screen.getByText('مفعل حتى 2026-10-01')).toBeInTheDocument();

    const input = document.getElementById('lock-date-input') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input).not.toBeDisabled();
    expect(input.value).toBe('2026-10-01');

    fireEvent.change(input, { target: { value: '2026-11-15' } });
    const saveBtn = screen.getByRole('button', { name: /حفظ تاريخ الإقفال/i });
    expect(saveBtn).not.toBeDisabled();
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({ lockDate: '2026-11-15' });
    });

    const clearBtn = screen.getByRole('button', { name: /إلغاء الإقفال/i });
    fireEvent.click(clearBtn);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({ lockDate: '' });
    });
  });

  it('saves configurable returnWindowHours and quickReturnMaxCashDzd policy settings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveSpy });

    render(<ShiftsSettings />);

    const windowInput = document.getElementById('return-window-hours-input') as HTMLInputElement;
    const capInput = document.getElementById('quick-return-cap-input') as HTMLInputElement;
    expect(windowInput.value).toBe('24');
    expect(capInput.value).toBe('0');

    fireEvent.change(windowInput, { target: { value: '72' } });
    fireEvent.change(capInput, { target: { value: '1500' } });
    fireEvent.click(screen.getByRole('button', { name: /حفظ سياسة المرتجعات/i }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({
        returnWindowHours: 72,
        quickReturnMaxCashDzd: 1500,
      });
    });
  });
});
