import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import ShiftsSettings from '../ShiftsSettings';
import { useStore } from '../../../../store/useStore';
import { DEFAULT_SETTINGS } from '../../parseSettings';

describe('ShiftsSettings — Dead Controls & Honest Badges', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders dead switches as disabled with honest warning badges', () => {
    render(<ShiftsSettings />);

    // 1. requirePinForVoid badge
    expect(screen.getByText('طلب رمز المشرف لإلغاء الفواتير')).toBeInTheDocument();
    expect(screen.getAllByText('قريباً — غير مفعل حالياً').length).toBe(2);

    // 2. enforceShiftBalance badge
    expect(screen.getByText('إلزام تطابق الدرج عند إغلاق الوردية')).toBeInTheDocument();

    // 3. allowNegativeStock badge
    expect(screen.getByText('السماح بالبيع بالسالب (Negative Stock)')).toBeInTheDocument();
    expect(screen.getByText('معطل — الخادم يمنع البيع بالسالب دائماً')).toBeInTheDocument();

    // Checkboxes must all be disabled
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBe(3);
    checkboxes.forEach(cb => {
      expect(cb).toBeDisabled();
    });
  });

  it('renders lockDate as disabled with honest badge and does not allow saving (SETTINGS-2 deferred)', () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        lockDate: '2026-10-01',
      },
      saveSettings: saveSpy,
    });

    render(<ShiftsSettings />);

    // Honest badge
    expect(
      screen.getByText('قريباً — يُفعَّل بعد إصلاح منطق الإقفال (SETTINGS-2)')
    ).toBeInTheDocument();

    // Input is disabled & readOnly
    const input = document.getElementById('lock-date-input') as HTMLInputElement;
    expect(input).toBeInTheDocument();
    expect(input).toBeDisabled();
    expect(input.value).toBe('2026-10-01');

    // No save button exists
    expect(screen.queryByRole('button', { name: /حفظ تاريخ الإقفال/i })).not.toBeInTheDocument();

    // No call to saveSettings
    expect(saveSpy).not.toHaveBeenCalled();
  });
});
