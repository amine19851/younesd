import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useStore } from '../../../store/useStore';
import { SettingsAPI } from '../../../api/client';
import toast from 'react-hot-toast';

vi.mock('../../../api/client', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../api/client')>();
  return {
    ...actual,
    SettingsAPI: {
      getAll: vi.fn(),
      saveSettings: vi.fn(),
    },
  };
});

vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('Settings Persistence - Real persistence & Error Rollback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updates store and shows success toast when server returns 200 OK', async () => {
    const mockSave = vi.mocked(SettingsAPI.saveSettings);
    mockSave.mockResolvedValueOnce({
      success: true,
      message: 'Settings saved successfully',
    });

    const res = await useStore.getState().saveSettings({
      storeName: 'سوبرماركت التميز',
      creditMarkupPct: 15,
      autoPrintInvoice: false,
    });

    expect(res.success).toBe(true);
    expect(mockSave).toHaveBeenCalledWith({
      storeName: 'سوبرماركت التميز',
      creditMarkupPct: 15,
      autoPrintInvoice: false,
    });

    const updatedSettings = useStore.getState().settings;
    expect(updatedSettings.storeName).toBe('سوبرماركت التميز');
    expect(updatedSettings.creditMarkupPct).toBe(15);
    expect(updatedSettings.autoPrintInvoice).toBe(false);

    expect(toast.success).toHaveBeenCalledWith('تم حفظ الإعدادات بنجاح');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('preserves old values and shows Arabic error toast when server call fails', async () => {
    const mockSave = vi.mocked(SettingsAPI.saveSettings);
    mockSave.mockResolvedValueOnce({
      success: false,
      message: 'Unauthorized - Admin role required',
    });

    // Set initial known values
    useStore.getState().updateSettings({
      storeName: 'المتجر الأصلي',
      creditMarkupPct: 5,
    });

    const res = await useStore.getState().saveSettings({
      storeName: 'اسم جديد لم يحفظ',
      creditMarkupPct: 25,
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('Unauthorized - Admin role required');

    // Store settings MUST retain the original values
    const currentSettings = useStore.getState().settings;
    expect(currentSettings.storeName).toBe('المتجر الأصلي');
    expect(currentSettings.creditMarkupPct).toBe(5);

    expect(toast.error).toHaveBeenCalledWith(
      expect.stringContaining('تعذر حفظ الإعدادات: Unauthorized - Admin role required')
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('preserves old values when network error/offline occurs', async () => {
    const mockSave = vi.mocked(SettingsAPI.saveSettings);
    mockSave.mockRejectedValueOnce(new Error('Failed to fetch'));

    useStore.getState().updateSettings({
      storePhone: '0550112233',
    });

    const res = await useStore.getState().saveSettings({
      storePhone: '0770998877',
    });

    expect(res.success).toBe(false);
    expect(res.error).toBe('Failed to fetch');

    // Phone remains old value
    expect(useStore.getState().settings.storePhone).toBe('0550112233');

    expect(toast.error).toHaveBeenCalledWith('تعذر حفظ الإعدادات: Failed to fetch');
    expect(toast.success).not.toHaveBeenCalled();
  });
});
