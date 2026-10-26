import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ShiftsSettings from '../ShiftsSettings';
import { useStore } from '../../../../store/useStore';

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

  it('saves lockDate via saveSettings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      saveSettings: saveSpy,
    });

    render(<ShiftsSettings />);

    const saveBtn = screen.getByRole('button', { name: /حفظ تاريخ الإقفال/i });
    expect(saveBtn).toBeInTheDocument();

    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          lockDate: expect.any(String),
        })
      );
    });
  });
});
