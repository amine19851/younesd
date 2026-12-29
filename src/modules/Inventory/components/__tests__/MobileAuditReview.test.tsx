import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MobileAuditReview } from '../MobileAuditReview';
import { MobileAPI } from '../../../../api/client';
import { notify } from '../../../../shared/notify';

vi.mock('../../../../api/client', () => ({
  getApiBase: () => 'http://localhost:3000',
  apiFetch: vi.fn().mockResolvedValue({ ip: '192.168.1.50', boundHost: '0.0.0.0', allowLan: true }),
  MobileAPI: {
    getPendingCounts: vi.fn(),
    approveCount: vi.fn(),
    rejectCount: vi.fn(),
    bulkApproveCounts: vi.fn(),
    registerDevice: vi.fn(),
    getDevices: vi.fn(),
    updateDevice: vi.fn(),
    revokeDevice: vi.fn(),
  },
}));

vi.mock('../../../../shared/notify', () => ({
  notify: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
  notifyError: vi.fn(),
}));

const mockPendingCounts = [
  {
    id: 101,
    event_id: 'EVT-101',
    product_id: 1,
    product_name: 'حليب معقم 1 لتر',
    barcode: '6130001001',
    counted_quantity: 15,
    current_stock: 10,
    device_id: 'HANDHELD-ZEBRA-01',
    device_name: 'جهاز المستودع 1',
    created_at: Date.now(),
    status: 'pending' as const,
  },
  {
    id: 102,
    event_id: 'EVT-102',
    product_id: 2,
    product_name: 'زيت نباتي 5 لتر',
    barcode: '6130001002',
    counted_quantity: 8,
    current_stock: 12,
    device_id: 'HANDHELD-ZEBRA-01',
    device_name: 'جهاز المستودع 1',
    created_at: Date.now(),
    status: 'pending' as const,
  },
  {
    id: 103,
    event_id: 'EVT-103',
    product_id: 3,
    product_name: 'سكر أبيض 1 كغ',
    barcode: '6130001003',
    counted_quantity: 20,
    current_stock: 20,
    device_id: 'HANDHELD-ZEBRA-02',
    device_name: 'جهاز الصالة 2',
    created_at: Date.now(),
    status: 'pending' as const,
  },
];

describe('MobileAuditReview UI Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(MobileAPI.getPendingCounts).mockResolvedValue({
      success: true,
      counts: mockPendingCounts,
    });
    vi.mocked(MobileAPI.getDevices).mockResolvedValue({
      success: true,
      devices: [],
    });
  });

  it('renders pending mobile counts and summary cards correctly', async () => {
    render(<MobileAuditReview lang="ar" />);

    expect(screen.getByText(/قراءات جرد الهاتف المعلقة/i)).toBeDefined();

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
      expect(screen.getByText('زيت نباتي 5 لتر')).toBeDefined();
      expect(screen.getByText('سكر أبيض 1 كغ')).toBeDefined();
    });

    // Check summary metrics
    expect(screen.getAllByText('3').length).toBeGreaterThan(0);
    expect(screen.getByText(/أصناف بها زيادة/i)).toBeDefined();
    expect(screen.getByText(/أصناف بها عجز/i)).toBeDefined();
    expect(screen.getByText(/أصناف مطابقة تماماً/i)).toBeDefined();
  });

  it('filters rows based on search input', async () => {
    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    const searchInput = screen.getByPlaceholderText(/البحث باسم المنتج/i);
    fireEvent.change(searchInput, { target: { value: 'سكر' } });

    expect(screen.getByText('سكر أبيض 1 كغ')).toBeDefined();
    expect(screen.queryByText('حليب معقم 1 لتر')).toBeNull();
    expect(screen.queryByText('زيت نباتي 5 لتر')).toBeNull();
  });

  it('handles approve action successfully and removes row from list', async () => {
    vi.mocked(MobileAPI.approveCount).mockResolvedValue({
      success: true,
      approved: true,
      newStock: 15,
    });

    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    const approveButtons = screen.getAllByTitle('اعتماد القراءة وتحديث المخزون');
    expect(approveButtons.length).toBeGreaterThan(0);

    fireEvent.click(approveButtons[0]!);

    await waitFor(() => {
      expect(MobileAPI.approveCount).toHaveBeenCalledWith(101);
      expect(screen.queryByText('حليب معقم 1 لتر')).toBeNull();
    });
  });

  it('handles reject action successfully and removes row from list', async () => {
    vi.mocked(MobileAPI.rejectCount).mockResolvedValue({
      success: true,
      rejected: true,
    });

    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('زيت نباتي 5 لتر')).toBeDefined();
    });

    const rejectButtons = screen.getAllByTitle('رفض القراءة');
    expect(rejectButtons.length).toBeGreaterThan(0);

    fireEvent.click(rejectButtons[1]!); // reject second item (id: 102)

    await waitFor(() => {
      expect(MobileAPI.rejectCount).toHaveBeenCalledWith(102);
      expect(screen.queryByText('زيت نباتي 5 لتر')).toBeNull();
    });
  });

  it('approves all eligible counts via handleApproveAll and supports mobile device registration pairing', async () => {
    vi.mocked(MobileAPI.approveCount).mockResolvedValue({
      success: true,
      approved: true,
      newStock: 15,
    });
    vi.mocked(MobileAPI.registerDevice).mockResolvedValue({
      success: true,
      message: 'Device registered',
      device_id: 'device-expo-9',
      token: 'tok-abc-123',
    });

    Object.assign(navigator, {
      clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
    });

    render(<MobileAuditReview lang="ar" />);

    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    // Open device pairing panel & register device
    fireEvent.click(screen.getByRole('button', { name: /ربط جهاز جوال/i }));
    const devIdInput = screen.getByPlaceholderText('device-expo-1');
    const devNameInput = screen.getByPlaceholderText('جهاز الجرد المحمول');
    fireEvent.change(devIdInput, { target: { value: 'device-expo-9' } });
    fireEvent.change(devNameInput, { target: { value: 'جهاز مستودع ب' } });
    fireEvent.click(screen.getByRole('button', { name: /توليد رمز الربط/i }));

    await waitFor(() => {
      expect(MobileAPI.registerDevice).toHaveBeenCalledWith('device-expo-9', 'جهاز مستودع ب');
      expect(screen.getByText('tok-abc-123')).toBeDefined();
    });

    fireEvent.click(screen.getByTitle('نسخ التوكن'));

    // Approve all eligible counts
    fireEvent.click(screen.getByRole('button', { name: /اعتماد الكل/i }));
    await waitFor(() => {
      expect(MobileAPI.approveCount).toHaveBeenCalledWith(101);
      expect(MobileAPI.approveCount).toHaveBeenCalledWith(102);
      expect(MobileAPI.approveCount).toHaveBeenCalledWith(103);
    });
  });

  it('[F-02] handles 409 STALE_MOBILE_COUNT by prompting confirmation before force approve', async () => {
    const staleErr = Object.assign(new Error('تعارض جرد الهاتف'), {
      status: 409,
      payload: { code: 'STALE_MOBILE_COUNT' },
    });
    vi.mocked(MobileAPI.approveCount)
      .mockRejectedValueOnce(staleErr)
      .mockResolvedValueOnce({ success: true, approved: true, newStock: 15 });

    render(<MobileAuditReview lang="ar" />);
    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    const approveButtons = screen.getAllByTitle('اعتماد القراءة وتحديث المخزون');
    fireEvent.click(approveButtons[0]!);

    await waitFor(() => {
      expect(MobileAPI.approveCount).toHaveBeenNthCalledWith(1, 101);
      expect(MobileAPI.approveCount).toHaveBeenNthCalledWith(2, 101, {
        force: true,
        resolutionMode: 'variance',
      });
    });
  });

  it('[Phase 4] calls MobileAPI.bulkApproveCounts when available to atomically approve all counts in one transaction', async () => {
    vi.mocked(MobileAPI.bulkApproveCounts).mockResolvedValueOnce({
      success: true,
      approvedCount: 3,
      approvedProducts: [],
      staleCount: 0,
    });

    render(<MobileAuditReview lang="ar" />);
    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /اعتماد الكل/i }));
    await waitFor(() => {
      expect(MobileAPI.bulkApproveCounts).toHaveBeenCalledWith({ ids: [101, 102, 103] });
    });
  });

  it('[STOCK-02] warns user when bulkApproveCounts reports missingCount > 0', async () => {
    vi.mocked(MobileAPI.bulkApproveCounts).mockResolvedValueOnce({
      success: true,
      approvedCount: 2,
      approvedProducts: [],
      staleCount: 0,
      missingCount: 1,
      missingIds: [102],
      missingBarcodes: ['613999000222'],
    });

    render(<MobileAuditReview lang="ar" />);
    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: /اعتماد الكل/i }));
    await waitFor(() => {
      expect(MobileAPI.bulkApproveCounts).toHaveBeenCalled();
      expect(notify.warning).toHaveBeenCalledWith(
        expect.stringContaining('لعدم مطابقة الباركود لأي منتج')
      );
    });
  });

  it('[Wave N3] displays negative book-stock badge + warning banner and prompts confirmation on approve', async () => {
    vi.mocked(MobileAPI.getPendingCounts).mockResolvedValueOnce({
      success: true,
      counts: [
        {
          id: 201,
          event_id: 'evt-neg-201',
          device_id: 'device-1',
          barcode: '613999000999',
          product_id: 99,
          product_name: 'معجون أسنان',
          current_stock: -3,
          counted_quantity: 2,
          status: 'pending',
          created_at: 1700000300,
        },
      ],
    });
    vi.mocked(notify.confirm).mockResolvedValueOnce(true);
    vi.mocked(MobileAPI.approveCount).mockResolvedValueOnce({
      success: true,
      approved: true,
      newStock: 2,
    });

    render(<MobileAuditReview lang="ar" />);
    await waitFor(() => {
      expect(screen.getByText('معجون أسنان')).toBeDefined();
    });

    expect(screen.getByText('رصيد دفتري سالب')).toBeDefined();
    expect(screen.getByText(/\+5 \(تغطية جردية\)/)).toBeDefined();
    expect(
      screen.getByRole('button', { name: /تغطية الأصناف السالبة بفاتورة شراء/ })
    ).toBeDefined();

    fireEvent.click(screen.getByTitle('اعتماد القراءة وتحديث المخزون'));
    await waitFor(() => {
      expect(notify.confirm).toHaveBeenCalledWith(
        expect.stringContaining('رصيده الدفتري سالب (-3)')
      );
      expect(MobileAPI.approveCount).toHaveBeenCalledWith(201);
    });
  });

  it('[M0] refreshes pending counts live on mobile-counts-updated and lists/blocks/revokes devices', async () => {
    vi.mocked(MobileAPI.getDevices).mockResolvedValue({
      success: true,
      devices: [
        {
          device_id: 'phone-m0-1',
          device_name: 'هاتف العامل 1',
          is_active: true,
          last_sync_at: 1700000500,
          created_at: 1700000000,
        },
      ],
    });
    vi.mocked(MobileAPI.updateDevice).mockResolvedValue({
      success: true,
      device: {
        device_id: 'phone-m0-1',
        device_name: 'هاتف العامل 1',
        is_active: false,
        last_sync_at: 1700000500,
        created_at: 1700000000,
      },
    });
    vi.mocked(MobileAPI.revokeDevice).mockResolvedValue({
      success: true,
      revoked: true,
      device_id: 'phone-m0-1',
    });

    render(<MobileAuditReview lang="ar" />);
    await waitFor(() => {
      expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
    });

    const beforeCalls = vi.mocked(MobileAPI.getPendingCounts).mock.calls.length;
    window.dispatchEvent(new CustomEvent('mobile-counts-updated'));
    await waitFor(() => {
      expect(vi.mocked(MobileAPI.getPendingCounts).mock.calls.length).toBeGreaterThan(beforeCalls);
    });

    fireEvent.click(screen.getByRole('button', { name: /ربط جهاز جوال/i }));
    await waitFor(() => {
      expect(screen.getByText('هاتف العامل 1')).toBeDefined();
    });

    fireEvent.click(screen.getByRole('button', { name: 'حظر' }));
    await waitFor(() => {
      expect(MobileAPI.updateDevice).toHaveBeenCalledWith('phone-m0-1', { is_active: false });
    });

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => {
      expect(MobileAPI.revokeDevice).toHaveBeenCalledWith('phone-m0-1');
    });
  });

  it('[M1-B] supports 5-min temporary pairing code QR, countdown timer, unique deviceId generation, and revoked badge UI', async () => {
    const createPairingCode = vi.fn().mockResolvedValue({
      success: true,
      pairingCode: 'TMP-PAIR-9988',
      device_id: 'device-expo-7f2a',
      device_name: 'جهاز الجرد المؤقت',
      expiresAt: Math.floor(Date.now() / 1000) + 300,
      ttlSeconds: 300,
    });
    (MobileAPI as Record<string, unknown>).createPairingCode = createPairingCode;
    try {
      vi.mocked(MobileAPI.getDevices).mockResolvedValue({
        success: true,
        devices: [
          {
            device_id: 'phone-revoked-1',
            device_name: 'هاتف ملغى قديم',
            is_active: false,
            is_revoked: true,
            revoked_at: 1700001000,
            last_sync_at: 1700000500,
            created_at: 1700000000,
          },
        ],
      });

      render(<MobileAuditReview lang="ar" />);
      await waitFor(() => {
        expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
      });

      fireEvent.click(screen.getByRole('button', { name: /ربط جهاز جوال/i }));

      // Unique auto-generated device ID instead of static 'device-expo-1'
      const devIdInput = screen.getByPlaceholderText('device-expo-1') as HTMLInputElement;
      expect(devIdInput.value).toMatch(/^device-expo-[a-z0-9]{4,}$/i);

      // Revoked device badge and re-pair action (no misleading 'تفعيل' button!)
      await waitFor(() => {
        expect(screen.getByText(/ملغى — يتطلب إعادة ربط/i)).toBeDefined();
      });
      expect(screen.queryByRole('button', { name: 'تفعيل' })).toBeNull();
      expect(screen.getByRole('button', { name: /إعادة ربط/i })).toBeDefined();

      // Generate temporary pairing code
      fireEvent.change(screen.getByPlaceholderText('جهاز الجرد المحمول'), {
        target: { value: 'جهاز الجرد المؤقت' },
      });
      fireEvent.click(screen.getByRole('button', { name: /توليد رمز الربط/i }));

      await waitFor(() => {
        expect(createPairingCode).toHaveBeenCalled();
        expect(screen.getByText('TMP-PAIR-9988')).toBeDefined();
        expect(screen.getByText(/صالح لمدة/i)).toBeDefined();
      });
    } finally {
      delete (MobileAPI as Record<string, unknown>).createPairingCode;
    }
  });

  it('[M1-C] excludes unmatched barcodes from surplus, shows warehouse & stale conflict badges, bulk-rejects selected rows, and manages ghost & failed events tabs', async () => {
    const bulkRejectCounts = vi.fn().mockResolvedValue({ success: true, rejectedCount: 1 });
    const getGhostItems = vi.fn().mockResolvedValue([
      {
        id: 501,
        barcode: '613GHOST-501',
        suggested_name: 'صنف مجهول بالرف',
        suggested_price_cents: 12000,
        counted_quantity: 4,
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
    ]);
    const resolveGhostItem = vi.fn().mockResolvedValue({ success: true, resolved: true });
    const dismissSyncEvent = vi.fn().mockResolvedValue({ success: true });

    const m = MobileAPI as Record<string, unknown>;
    m.bulkRejectCounts = bulkRejectCounts;
    m.getGhostItems = getGhostItems;
    m.resolveGhostItem = resolveGhostItem;
    m.dismissSyncEvent = dismissSyncEvent;

    try {
      vi.mocked(MobileAPI.getPendingCounts).mockResolvedValue({
        success: true,
        counts: [
          {
            id: 301,
            event_id: 'EVT-301',
            product_id: 11,
            product_name: 'سكر مستودع',
            barcode: '613WH301',
            location: 'warehouse',
            session_id: 'MOBSESS-WH-1',
            session_name: 'جرد المستودع أ',
            counted_quantity: 12,
            current_stock: 15,
            baseline_stock: 18,
            buyPriceCents: 10000,
            device_id: 'DEV-WH',
            device_name: 'هاتف المستودع',
            created_at: Date.now(),
            status: 'pending',
          },
          {
            id: 302,
            event_id: 'EVT-302',
            barcode: '613UNMATCHED99',
            counted_quantity: 5,
            current_stock: 0,
            device_id: 'DEV-WH',
            device_name: 'هاتف المستودع',
            created_at: Date.now(),
            status: 'pending',
          },
        ],
        failedEvents: [
          {
            event_id: 'EV-FAIL-1',
            device_id: 'DEV-WH',
            device_name: 'هاتف المستودع',
            entity_id: '613BAD',
            error_message: 'INVALID_QTY',
            created_at: Math.floor(Date.now() / 1000),
          },
        ],
      } as unknown as Awaited<ReturnType<typeof MobileAPI.getPendingCounts>>);

      render(<MobileAuditReview lang="ar" />);

      await waitFor(() => {
        expect(screen.getByText('سكر مستودع')).toBeDefined();
      });

      // Unmatched barcode MUST NOT inflate surplus metric ('0 صنف' inside surplus card)
      expect(screen.getByText(/تعارض رصيد/i)).toBeDefined();
      expect(screen.getAllByText(/المستودع/i).length).toBeGreaterThanOrEqual(1);
      const surplusLabel = screen.getByText('أصناف بها زيادة');
      expect(surplusLabel.parentElement?.textContent).toContain('0 صنف');

      // Multi-select checkbox + bulk-reject
      const checkboxes = screen.getAllByRole('checkbox');
      const rowCheckbox = checkboxes.find(
        el => (el as HTMLInputElement).getAttribute('aria-label') === 'تحديد القراءة 301'
      );
      expect(rowCheckbox).toBeDefined();
      fireEvent.click(rowCheckbox!);
      fireEvent.click(screen.getByRole('button', { name: /رفض المحدد/i }));

      await waitFor(() => {
        expect(bulkRejectCounts).toHaveBeenCalledWith([301]);
      });

      // Switch to Ghost Items tab & resolve
      fireEvent.click(screen.getByRole('button', { name: /أصناف مجهولة/i }));
      await waitFor(() => {
        expect(screen.getByText('صنف مجهول بالرف')).toBeDefined();
      });
      fireEvent.click(screen.getByRole('button', { name: /تجاهل/i }));
      await waitFor(() => {
        expect(resolveGhostItem).toHaveBeenCalledWith(501, { action: 'dismiss' });
      });

      // Switch to Failed Events tab & dismiss
      fireEvent.click(screen.getByRole('button', { name: /أحداث فاشلة/i }));
      await waitFor(() => {
        expect(screen.getByText('INVALID_QTY')).toBeDefined();
      });
      fireEvent.click(screen.getByRole('button', { name: /إغلاق الحدث/i }));
      await waitFor(() => {
        expect(dismissSyncEvent).toHaveBeenCalledWith('EV-FAIL-1');
      });
    } finally {
      delete m.bulkRejectCounts;
      delete m.getGhostItems;
      delete m.resolveGhostItem;
      delete m.dismissSyncEvent;
    }
  });

  it('[M1-C] covers filters, select-all, inline qty edit approve, expected stock toggle, ghost link/create, and failed event retry', async () => {
    const bulkRejectCounts = vi.fn().mockResolvedValue({ success: true, rejectedCount: 2 });
    const getGhostItems = vi.fn().mockResolvedValue([
      {
        id: 601,
        barcode: '613GHOST-601',
        suggested_name: 'جبن مقترح',
        suggested_price_cents: 18000,
        counted_quantity: 2,
        imageBase64: 'data:image/jpeg;base64,abc',
        notes: 'رف 2',
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
      {
        id: 602,
        barcode: '613GHOST-602',
        suggested_name: 'عسل طبيعي',
        suggested_price_cents: 95000,
        counted_quantity: 1,
        status: 'pending',
        createdAt: '2026-12-17T00:00:00.000Z',
      },
    ]);
    const resolveGhostItem = vi.fn().mockResolvedValue({ success: true, resolved: true });
    const retrySyncEvent = vi.fn().mockResolvedValue({ success: true, status: 'pending' });
    const dismissSyncEvent = vi.fn().mockResolvedValue({ success: true });

    const m = MobileAPI as Record<string, unknown>;
    m.bulkRejectCounts = bulkRejectCounts;
    m.getGhostItems = getGhostItems;
    m.resolveGhostItem = resolveGhostItem;
    m.retrySyncEvent = retrySyncEvent;
    m.dismissSyncEvent = dismissSyncEvent;

    try {
      vi.mocked(MobileAPI.approveCount).mockResolvedValue({
        success: true,
        approved: true,
        newStock: 22,
      });
      vi.mocked(MobileAPI.getPendingCounts).mockResolvedValue({
        success: true,
        counts: [
          {
            id: 401,
            event_id: 'EVT-401',
            product_id: 21,
            product_name: 'قهوة المستودع',
            barcode: '613WH401',
            location: 'warehouse',
            session_id: 'SESS-W1',
            session_name: 'جلسة المستودع',
            counted_quantity: 20,
            current_stock: 15,
            baseline_stock: 12,
            is_stale_hint: true,
            buyPriceCents: 10000,
            device_id: 'DEV-1',
            device_name: 'ماسح 1',
            created_at: Date.now(),
            status: 'pending',
          },
          {
            id: 402,
            event_id: 'EVT-402',
            product_id: 22,
            product_name: 'شاي المحل',
            barcode: '613SH402',
            location: 'shop',
            session_id: 'SESS-S1',
            session_name: 'جلسة المحل',
            counted_quantity: 10,
            current_stock: 10,
            buyPriceCents: 8000,
            device_id: 'DEV-1',
            device_name: 'ماسح 1',
            created_at: Date.now(),
            status: 'pending',
          },
        ],
        sessions: [
          {
            id: 'SESS-W1',
            device_id: 'DEV-1',
            name: 'جلسة المستودع',
            location: 'warehouse',
            count_mode: 'blind',
            status: 'open',
            started_at: 1700000000,
          },
        ],
        failedEvents: [
          {
            event_id: 'EV-FAIL-RETRY',
            device_id: 'DEV-1',
            entity_id: '613FAIL',
            error_message: 'TIMEOUT_ERR',
            created_at: 1700000000,
          },
        ],
      } as unknown as Awaited<ReturnType<typeof MobileAPI.getPendingCounts>>);

      render(<MobileAuditReview lang="ar" />);

      await waitFor(() => {
        expect(screen.getByText('قهوة المستودع')).toBeDefined();
        expect(screen.getByText('شاي المحل')).toBeDefined();
      });

      // Toggle expected stock setting
      fireEvent.click(screen.getByRole('button', { name: /وضع الجرد بالهاتف/i }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: /مساعد مسموح/i })).toBeDefined();
      });

      // Filters (location, session, conflicts)
      const selects = screen.getAllByRole('combobox');
      fireEvent.change(selects[0]!, { target: { value: 'warehouse' } });
      expect(screen.queryByText('شاي المحل')).toBeNull();
      fireEvent.change(selects[0]!, { target: { value: 'all' } });
      fireEvent.change(selects[1]!, { target: { value: 'SESS-S1' } });
      expect(screen.getByText('شاي المحل')).toBeDefined();
      fireEvent.change(selects[1]!, { target: { value: 'all' } });

      fireEvent.click(screen.getByRole('button', { name: /حالات التضارب فقط/i }));
      expect(screen.queryByText('شاي المحل')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: /حالات التضارب فقط/i }));

      // Inline quantity edit & approve
      const editBtns = screen.getAllByTitle('تعديل الكمية قبل الاعتماد');
      fireEvent.click(editBtns[0]!);
      const qtyInput = screen.getByDisplayValue('20');
      fireEvent.change(qtyInput, { target: { value: '22' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'اعتماد' })[0]!);
      await waitFor(() => {
        expect(MobileAPI.approveCount).toHaveBeenCalledWith(401, { countedQuantity: 22 });
      });

      // Select all remaining & bulk-reject
      const selectAllBox = screen.getByLabelText('تحديد جميع القراءات');
      fireEvent.click(selectAllBox);
      fireEvent.click(screen.getByRole('button', { name: /رفض المحدد/i }));
      await waitFor(() => {
        expect(bulkRejectCounts).toHaveBeenCalledWith([402]);
      });

      // Ghost items tab: link and create
      fireEvent.click(screen.getByRole('button', { name: /أصناف مجهولة/i }));
      await waitFor(() => {
        expect(screen.getByText('جبن مقترح')).toBeDefined();
      });

      const targetInputs = screen.getAllByPlaceholderText('معرف منتج للربط (ID)');
      fireEvent.change(targetInputs[0]!, { target: { value: '55' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'ربط بصنف' })[0]!);
      await waitFor(() => {
        expect(resolveGhostItem).toHaveBeenCalledWith(601, { action: 'link', targetProductId: 55 });
      });

      const priceInputs = screen.getAllByPlaceholderText('السعر (دج)');
      fireEvent.change(priceInputs[0]!, { target: { value: '950' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'إنشاء منتج' })[0]!);
      await waitFor(() => {
        expect(resolveGhostItem).toHaveBeenCalledWith(602, {
          action: 'create',
          name: 'عسل طبيعي',
          sellPriceCents: 95000,
        });
      });

      // Failed events tab: retry
      fireEvent.click(screen.getByRole('button', { name: /أحداث فاشلة/i }));
      await waitFor(() => {
        expect(screen.getByText('TIMEOUT_ERR')).toBeDefined();
      });
      fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/i }));
      await waitFor(() => {
        expect(retrySyncEvent).toHaveBeenCalledWith('EV-FAIL-RETRY');
      });
    } finally {
      delete m.bulkRejectCounts;
      delete m.getGhostItems;
      delete m.resolveGhostItem;
      delete m.retrySyncEvent;
      delete m.dismissSyncEvent;
    }
  });

  it('[INV-360-W4] covers MobileWriteoffsTab approve/reject, stale overwrite fallback, and ghost product sync', async () => {
    const m = MobileAPI as unknown as Record<string, unknown>;
    const getPendingWriteoffs = vi.fn().mockResolvedValue({
      success: true,
      writeoffs: [
        {
          event_id: 'woff-ev-1',
          device_id: 'DEV-W4',
          device_name: 'هاتف المستودع',
          product_id: 9,
          product_name: 'جبن منتهي',
          barcode: '613999001',
          location: 'shop',
          requested_quantity: 4,
          current_stock: 10,
          unit_cost_cents: 5000,
          estimated_loss_cents: 20000,
          batch_number: 'LOT-EXP-9',
          expiry_date: '2025-01-01',
          reason: 'منتهي الصلاحية',
          status: 'pending_approval',
          created_at: Math.floor(Date.now() / 1000),
        },
        {
          event_id: 'woff-ev-2',
          device_id: 'DEV-W4',
          device_name: 'هاتف المستودع',
          product_id: 10,
          product_name: 'عصير تالف',
          barcode: '613999002',
          location: 'warehouse',
          requested_quantity: 2,
          current_stock: 6,
          unit_cost_cents: 3000,
          estimated_loss_cents: 6000,
          batch_number: null,
          expiry_date: null,
          reason: 'عبوة ممزقة',
          status: 'pending_approval',
          created_at: Math.floor(Date.now() / 1000),
        },
      ],
    });
    const approveWriteoff = vi.fn().mockResolvedValue({
      success: true,
      approved: true,
      eventId: 'woff-ev-1',
      documentId: 'MOB-WOFF-1',
      product: {
        id: 9,
        name: 'جبن منتهي',
        barcode: '613999001',
        shopStock: 7,
        warehouseStock: 0,
        buyPrice: 50,
        sellPrice: 80,
        category: 'ألبان',
      },
    });
    const rejectWriteoff = vi.fn().mockResolvedValue({
      success: true,
      rejected: true,
      eventId: 'woff-ev-2',
    });
    const getGhostItems = vi.fn().mockResolvedValue([
      {
        id: 701,
        barcode: '613GHOST701',
        suggested_name: 'بسكويت جديد',
        suggested_price_cents: 12000,
        status: 'pending',
        createdAt: new Date().toISOString(),
      },
    ]);
    const resolveGhostItem = vi.fn().mockResolvedValue({
      success: true,
      resolved: true,
      action: 'create',
      productId: 777,
      product: {
        id: 777,
        name: 'بسكويت جديد',
        barcode: '613GHOST701',
        shopStock: 0,
        warehouseStock: 0,
        buyPrice: 0,
        sellPrice: 120,
        category: 'أخرى',
      },
    });

    m.getPendingWriteoffs = getPendingWriteoffs;
    m.approveWriteoff = approveWriteoff;
    m.rejectWriteoff = rejectWriteoff;
    m.getGhostItems = getGhostItems;
    m.resolveGhostItem = resolveGhostItem;

    try {
      // Stale conflict: decline variance, accept overwrite
      const staleErr = Object.assign(new Error('تعارض جرد الهاتف'), {
        status: 409,
        payload: {
          code: 'STALE_MOBILE_COUNT',
          details: { historicalBaseline: 10, currentStock: 7, netAfterScan: -3 },
        },
      });
      vi.mocked(MobileAPI.approveCount)
        .mockRejectedValueOnce(staleErr)
        .mockResolvedValueOnce({ success: true, approved: true, newStock: 15 });
      vi.mocked(notify.confirm)
        .mockResolvedValueOnce(false) // decline variance
        .mockResolvedValueOnce(true) // accept overwrite
        .mockResolvedValue(true); // confirm writeoff approve

      render(<MobileAuditReview lang="ar" />);
      await waitFor(() => {
        expect(screen.getByText('حليب معقم 1 لتر')).toBeDefined();
      });

      const approveButtons = screen.getAllByTitle('اعتماد القراءة وتحديث المخزون');
      fireEvent.click(approveButtons[0]!);
      await waitFor(() => {
        expect(MobileAPI.approveCount).toHaveBeenNthCalledWith(2, 101, {
          force: true,
          resolutionMode: 'overwrite',
        });
      });

      // Switch to writeoffs tab
      fireEvent.click(screen.getByRole('button', { name: /شطب التالف\/المنتهي/i }));
      await waitFor(() => {
        expect(screen.getByText('جبن منتهي')).toBeDefined();
        expect(screen.getByText('عصير تالف')).toBeDefined();
      });

      // Live refresh listener
      window.dispatchEvent(new CustomEvent('mobile-writeoffs-updated'));
      await waitFor(() => {
        expect(getPendingWriteoffs).toHaveBeenCalledTimes(2);
      });

      // Edit qty and approve first writeoff
      const qtyInput = screen.getByDisplayValue('4');
      fireEvent.change(qtyInput, { target: { value: '3' } });
      fireEvent.click(screen.getAllByRole('button', { name: 'اعتماد الشطب' })[0]!);
      await waitFor(() => {
        expect(approveWriteoff).toHaveBeenCalledWith('woff-ev-1', {
          quantity: 3,
          location: 'shop',
          batchNumber: 'LOT-EXP-9',
          reason: 'منتهي الصلاحية',
        });
      });

      // Reject second writeoff
      fireEvent.click(screen.getAllByRole('button', { name: 'رفض' })[0]!);
      await waitFor(() => {
        expect(rejectWriteoff).toHaveBeenCalledWith('woff-ev-2', 'تم الرفض من المراجعة المكتبية');
      });

      // Resolve ghost with returned product
      fireEvent.click(screen.getByRole('button', { name: /أصناف مجهولة/i }));
      await waitFor(() => {
        expect(screen.getByText('بسكويت جديد')).toBeDefined();
      });
      fireEvent.click(screen.getByRole('button', { name: 'إنشاء منتج' }));
      await waitFor(() => {
        expect(resolveGhostItem).toHaveBeenCalledWith(701, {
          action: 'create',
          name: 'بسكويت جديد',
          sellPriceCents: 12000,
        });
      });
    } finally {
      delete m.getPendingWriteoffs;
      delete m.approveWriteoff;
      delete m.rejectWriteoff;
      delete m.getGhostItems;
      delete m.resolveGhostItem;
    }
  });
});
