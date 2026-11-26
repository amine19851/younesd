import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import UsersSettings from '../UsersSettings';
import { UsersAPI } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';

vi.mock('../../../../api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../../api/client')>();
  return {
    ...actual,
    UsersAPI: {
      getAll: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
  };
});

describe('UsersSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows access restriction notice for non-admin user without calling UsersAPI', () => {
    useStore.setState({
      currentUser: {
        id: 2,
        fullName: 'Cashier',
        role: { id: 1, name: 'cashier', permissions: ['sale:create'] },
      },
    });
    render(<UsersSettings />);
    expect(screen.getByText(/متاحة حصرياً لمدير النظام/)).toBeTruthy();
    expect(UsersAPI.getAll).not.toHaveBeenCalled();
  });

  it('renders users and supports creating a new cashier with valid PIN for admin', async () => {
    useStore.setState({
      currentUser: {
        id: 1,
        fullName: 'Admin',
        role: { id: 3, name: 'admin', permissions: ['*'] },
      },
    });
    vi.mocked(UsersAPI.getAll).mockResolvedValue([
      {
        id: 1,
        username: 'admin',
        display_name: 'Admin',
        fullName: 'Admin',
        role: 'admin',
        roleId: 3,
        status: 'active',
        isActive: 1,
      },
      {
        id: 2,
        username: 'cashier_1',
        display_name: 'كاشير 1',
        fullName: 'كاشير 1',
        role: 'cashier',
        roleId: 1,
        status: 'active',
        isActive: 1,
      },
    ]);
    vi.mocked(UsersAPI.create).mockResolvedValue({ success: true, id: 3 });

    render(<UsersSettings />);
    await waitFor(() => expect(screen.getByText('كاشير 1')).toBeTruthy());

    fireEvent.click(screen.getByText('إضافة مستخدم جديد'));
    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد الكاشير'), {
      target: { value: 'يوسف الموظف' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••'), {
      target: { value: '482715' },
    });
    fireEvent.click(screen.getByText('حفظ المستخدم'));

    await waitFor(() =>
      expect(UsersAPI.create).toHaveBeenCalledWith({
        fullName: 'يوسف الموظف',
        username: undefined,
        role: 'cashier',
        pin: '482715',
      })
    );
  });

  it('supports changing roles, toggling account status, resetting PIN, and deleting non-primary users', async () => {
    useStore.setState({
      currentUser: {
        id: 1,
        fullName: 'Admin',
        role: { id: 3, name: 'admin', permissions: ['*'] },
      },
    });
    vi.mocked(UsersAPI.getAll).mockResolvedValue([
      {
        id: 1,
        username: 'admin',
        display_name: 'Admin',
        fullName: 'Admin',
        role: 'admin',
        roleId: 3,
        status: 'active',
        isActive: 1,
      },
      {
        id: 2,
        username: 'cashier_1',
        display_name: 'كاشير 1',
        fullName: 'كاشير 1',
        role: 'cashier',
        roleId: 1,
        status: 'active',
        isActive: 1,
        mustChangeCredentials: true,
      },
      {
        id: 3,
        username: 'cashier_off',
        display_name: 'كاشير معطل',
        fullName: 'كاشير معطل',
        role: 'cashier',
        roleId: 1,
        status: 'inactive',
        isActive: 0,
      },
    ]);
    vi.mocked(UsersAPI.update).mockResolvedValue({ success: true });
    vi.mocked(UsersAPI.delete).mockResolvedValue({ success: true });

    render(<UsersSettings />);
    await waitFor(() => expect(screen.getByText('كاشير 1')).toBeTruthy());

    // Role change
    const roleSelect = screen.getByLabelText('دور كاشير 1') as HTMLSelectElement;
    fireEvent.change(roleSelect, { target: { value: 'manager' } });
    await waitFor(() => expect(UsersAPI.update).toHaveBeenCalledWith(2, { role: 'manager' }));

    // Toggle active -> inactive and inactive -> active
    const disableBtns = screen.getAllByText('تعطيل');
    fireEvent.click(disableBtns[1]!);
    await waitFor(() => expect(UsersAPI.update).toHaveBeenCalledWith(2, { status: 'inactive' }));

    fireEvent.click(screen.getByText('تفعيل'));
    await waitFor(() => expect(UsersAPI.update).toHaveBeenCalledWith(3, { status: 'active' }));

    // Open Reset PIN modal, validate short PIN, then submit valid PIN
    const resetPinBtns = screen.getAllByText('تغيير PIN');
    fireEvent.click(resetPinBtns[1]!);
    const pinInputs = screen.getAllByPlaceholderText('••••••');
    const resetPinInput = pinInputs[pinInputs.length - 1]!;
    fireEvent.change(resetPinInput, { target: { value: '123' } });
    fireEvent.click(screen.getByText('تعيين الرمز'));
    expect(screen.getByText('الرمز السري الجديد يجب أن يتكون من 6 إلى 12 رقماً')).toBeTruthy();

    fireEvent.change(resetPinInput, { target: { value: '٩١٨٢٧٣' } });
    fireEvent.click(screen.getByText('تعيين الرمز'));
    await waitFor(() =>
      expect(UsersAPI.update).toHaveBeenCalledWith(2, {
        new_pin: '918273',
        force_password_change: true,
      })
    );

    // Delete user (opens confirmation modal first)
    fireEvent.click(screen.getByLabelText('حذف كاشير 1'));
    await waitFor(() => expect(screen.getByTestId('confirm-delete-user-btn')).toBeTruthy());
    fireEvent.click(screen.getByTestId('confirm-delete-user-btn'));
    await waitFor(() => expect(UsersAPI.delete).toHaveBeenCalledWith(2));
  });

  it('validates create modal fields, handles cancel, empty state, and API errors cleanly', async () => {
    useStore.setState({
      currentUser: {
        id: 1,
        fullName: 'Admin',
        role: { id: 3, name: 'admin', permissions: ['*'] },
      },
    });
    vi.mocked(UsersAPI.getAll).mockRejectedValueOnce(new Error('فشل الشبكة'));

    const view = render(<UsersSettings />);
    await waitFor(() => expect(screen.getByText('فشل الشبكة')).toBeTruthy());

    // Open create modal and test validation, API error & cancel
    fireEvent.click(screen.getByRole('button', { name: /إضافة مستخدم جديد/ }));
    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد الكاشير'), {
      target: { value: '   ' },
    });
    fireEvent.change(screen.getByPlaceholderText('••••••'), {
      target: { value: '123' },
    });
    fireEvent.submit(screen.getByText('حفظ المستخدم').closest('form')!);
    expect(screen.getByText('يرجى إدخال اسم الموظف الكامل')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('مثال: أحمد الكاشير'), {
      target: { value: 'أمين' },
    });
    fireEvent.change(screen.getByPlaceholderText('cashier_2'), {
      target: { value: 'amin_mgr' },
    });
    fireEvent.submit(screen.getByText('حفظ المستخدم').closest('form')!);
    expect(screen.getByText('الرمز السري (PIN) يجب أن يتكون من 6 إلى 12 رقماً')).toBeTruthy();

    vi.mocked(UsersAPI.create).mockRejectedValueOnce(new Error('اسم مكرر'));
    const comboboxes = screen.getAllByRole('combobox');
    fireEvent.change(comboboxes[comboboxes.length - 1]!, { target: { value: 'manager' } });
    fireEvent.change(screen.getByPlaceholderText('••••••'), {
      target: { value: '482715' },
    });
    fireEvent.submit(screen.getByText('حفظ المستخدم').closest('form')!);
    await waitFor(() => expect(screen.getByText('اسم مكرر')).toBeTruthy());
    const createCancelBtns = screen.getAllByText('إلغاء');
    fireEvent.click(createCancelBtns[0]!);
    view.unmount();
  });

  it('shows empty state message and handles reset-cancel and mutation failures', async () => {
    useStore.setState({
      currentUser: {
        id: 1,
        fullName: 'Admin',
        role: { id: 3, name: 'admin', permissions: ['*'] },
      },
    });
    vi.mocked(UsersAPI.getAll).mockResolvedValueOnce([]);
    const view = render(<UsersSettings />);
    await waitFor(() => expect(screen.getByText('لا توجد حسابات مسجلة حالياً.')).toBeTruthy());
    view.unmount();

    vi.mocked(UsersAPI.getAll).mockResolvedValue([
      {
        id: 4,
        username: 'u4',
        display_name: 'مستخدم 4',
        fullName: 'مستخدم 4',
        role: 'cashier',
        roleId: 1,
        status: 'active',
        isActive: 1,
      },
    ]);
    vi.mocked(UsersAPI.update).mockRejectedValue(new Error('فشل التحديث'));
    vi.mocked(UsersAPI.delete).mockRejectedValue(new Error('فشل الحذف'));

    render(<UsersSettings />);
    await waitFor(() => expect(screen.getByText('مستخدم 4')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('دور مستخدم 4'), { target: { value: 'manager' } });
    fireEvent.click(screen.getByText('تعطيل'));
    fireEvent.click(screen.getByLabelText('حذف مستخدم 4'));
    await waitFor(() => expect(screen.getByTestId('confirm-delete-user-btn')).toBeTruthy());
    fireEvent.click(screen.getByTestId('confirm-delete-user-btn'));
    fireEvent.click(screen.getByText('تغيير PIN'));
    const cancelBtns = screen.getAllByText('إلغاء');
    fireEvent.click(cancelBtns[cancelBtns.length - 1]!);
    await waitFor(() => expect(UsersAPI.delete).toHaveBeenCalledWith(4));
  });
});
