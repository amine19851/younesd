import React, { act } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CustomerFormModal } from '../CustomerFormModal';
import { notify } from '../../../../../shared/notify';

vi.mock('../../../../../shared/notify', () => ({
  notify: {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
  },
}));

describe('CustomerFormModal Component', () => {
  it('validates that customer name is required', async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();

    render(<CustomerFormModal isOpen={true} onClose={onClose} onSave={onSave} />);

    expect(screen.getByText('إضافة زبون جديد')).toBeDefined();

    // Click save without entering name
    const saveBtn = screen.getByText('إضافة الزبون');
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(notify.error).toHaveBeenCalledWith('الرجاء إدخال اسم الزبون');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('allows saving customer when phone is empty (optional phone)', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(<CustomerFormModal isOpen={true} onClose={onClose} onSave={onSave} />);

    const nameInput = screen.getByPlaceholderText('مثال: محمد بن عبد الله');
    fireEvent.change(nameInput, { target: { value: 'عمي إبراهيم' } });

    const saveBtn = screen.getByText('إضافة الزبون');
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'عمي إبراهيم',
        phone: '',
      })
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('populates editing customer data and saves commercial fields for wholesale', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const existingCustomer = {
      id: 99,
      name: 'مؤسسة النور للتوزيع',
      phone: '0555112233',
      category: 'تاجر جملة',
      creditLimit: 50000,
      debt: 0,
      creditBalance: 0,
      loyaltyPoints: null,
      lifetimeValue: null,
      balance: 0,
      rc: '16/00-1234567B16',
      nif: '001616012345678',
    };

    render(
      <CustomerFormModal
        isOpen={true}
        onClose={onClose}
        onSave={onSave}
        editingCustomer={existingCustomer}
      />
    );

    expect(screen.getByText('تعديل بيانات الزبون')).toBeDefined();
    expect(screen.getByDisplayValue('مؤسسة النور للتوزيع')).toBeDefined();
    expect(screen.getByDisplayValue('16/00-1234567B16')).toBeDefined();
    expect(screen.getByDisplayValue('001616012345678')).toBeDefined();

    const saveBtn = screen.getByText('حفظ التعديلات');
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 99,
        name: 'مؤسسة النور للتوزيع',
        rc: '16/00-1234567B16',
        nif: '001616012345678',
      })
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps modal open and does not call onClose when onSave rejects (BUG-CUST-05)', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('Network error'));
    const onClose = vi.fn();

    render(<CustomerFormModal isOpen={true} onClose={onClose} onSave={onSave} />);

    const nameInput = screen.getByPlaceholderText('مثال: محمد بن عبد الله');
    fireEvent.change(nameInput, { target: { value: 'زبون تجريبي' } });

    const saveBtn = screen.getByText('إضافة الزبون');
    await act(async () => {
      fireEvent.click(saveBtn);
    });

    expect(onSave).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('إضافة زبون جديد')).toBeDefined();
  });
});
