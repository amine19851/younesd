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

  it('enables policy toggles and keeps allowNegativeStock permanently disabled', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({ saveSettings: saveSpy });

    render(<ShiftsSettings />);

    expect(screen.getByText('طلب رمز المشرف لإلغاء الفواتير')).toBeInTheDocument();
    expect(screen.getByText('إلزام تطابق الدرج عند إغلاق الوردية')).toBeInTheDocument();
    expect(screen.getByText('إلزام فتح وردية قبل البيع (نقاط البيع)')).toBeInTheDocument();
    expect(screen.getByText('السماح بالبيع بالسالب (Negative Stock)')).toBeInTheDocument();
    expect(screen.getByText('معطل — الخادم يمنع البيع بالسالب دائماً')).toBeInTheDocument();

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBe(4);
    expect(checkboxes[0]).not.toBeDisabled(); // requirePinForVoid
    expect(checkboxes[1]).not.toBeDisabled(); // enforceShiftBalance
    expect(checkboxes[2]).not.toBeDisabled(); // enforceOpenShift
    expect(checkboxes[3]).toBeDisabled(); // allowNegativeStock stays locked off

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
  });

  it('enables lockDate input and saves or clears lock date via saveSettings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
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
});
