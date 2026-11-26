import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import { OutboxManagerModal } from '../OutboxManagerModal';
import * as outboxModule from '../../db/outbox';

vi.mock('../../db/database', () => ({
  db: {
    outbox: {
      orderBy: vi.fn(() => ({
        reverse: vi.fn(() => ({
          toArray: vi.fn().mockResolvedValue([]),
        })),
      })),
    },
  },
}));

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: vi.fn(),
}));

vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

import { useLiveQuery } from 'dexie-react-hooks';

describe('OutboxManagerModal Component', () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when isOpen is false', () => {
    vi.mocked(useLiveQuery).mockReturnValue([]);
    const { container } = render(<OutboxManagerModal isOpen={false} onClose={onClose} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders empty state when there are 0 outbox items', () => {
    vi.mocked(useLiveQuery).mockReturnValue([]);
    render(<OutboxManagerModal isOpen={true} onClose={onClose} />);
    expect(screen.getByText('إدارة حركات صندوق الصادر (Offline Queue)')).toBeInTheDocument();
    expect(screen.getByText('صندوق الصادر فارغ')).toBeInTheDocument();
  });

  it('renders outbox items with friendly action labels, badges, and error details', () => {
    vi.mocked(useLiveQuery).mockReturnValue([
      {
        id: 1,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: { amount: 500 },
        idempotencyKey: 'key-1',
        status: 'blocked',
        retries: 1,
        lastError: 'Auth 401 — session expired',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
      },
      {
        id: 2,
        endpoint: '/api/expenses',
        method: 'POST',
        payload: { cost: 200 },
        idempotencyKey: 'key-2',
        status: 'deadletter',
        retries: 5,
        lastError: 'Forbidden 403 — requires admin',
        createdAt: 1700000005000,
        updatedAt: 1700000005000,
      },
    ]);

    render(<OutboxManagerModal isOpen={true} onClose={onClose} />);

    expect(screen.getByText('تسجيل بيع (كاشير)')).toBeInTheDocument();
    expect(screen.getByText('سند مصروفات')).toBeInTheDocument();
    expect(screen.getByText('محظور (انتهت الجلسة)')).toBeInTheDocument();
    expect(screen.getByText('محجور نهائياً (خطأ بيانات)')).toBeInTheDocument();
    expect(screen.getByText('Auth 401 — session expired')).toBeInTheDocument();
  });

  it('triggers resumeBlockedItems on "مزامنة الكل الآن"', async () => {
    vi.mocked(useLiveQuery).mockReturnValue([
      {
        id: 1,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k',
        status: 'blocked',
        retries: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
    const resumeSpy = vi.spyOn(outboxModule, 'resumeBlockedItems').mockResolvedValue();

    render(<OutboxManagerModal isOpen={true} onClose={onClose} />);
    const syncBtn = screen.getByText('مزامنة الكل الآن');
    fireEvent.click(syncBtn);

    await waitFor(() => {
      expect(resumeSpy).toHaveBeenCalledTimes(1);
    });
  });

  it('triggers replayItem when clicking replay on an item', async () => {
    vi.mocked(useLiveQuery).mockReturnValue([
      {
        id: 42,
        endpoint: '/api/checkout',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k',
        status: 'failed',
        retries: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
    const replaySpy = vi.spyOn(outboxModule, 'replayItem').mockResolvedValue();

    render(<OutboxManagerModal isOpen={true} onClose={onClose} />);
    const replayBtn = screen.getByText('إعادة الإرسال');
    fireEvent.click(replayBtn);

    expect(replaySpy).toHaveBeenCalledWith(42);
  });

  it('triggers deleteOutboxItem when user confirms delete via inline dialog', async () => {
    vi.mocked(useLiveQuery).mockReturnValue([
      {
        id: 99,
        endpoint: '/api/loans',
        method: 'POST',
        payload: {},
        idempotencyKey: 'k',
        status: 'deadletter',
        retries: 5,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      },
    ]);
    const deleteSpy = vi.spyOn(outboxModule, 'deleteOutboxItem').mockResolvedValue();

    render(<OutboxManagerModal isOpen={true} onClose={onClose} />);
    const deleteBtn = screen.getByTitle('حذف من الصندوق');
    fireEvent.click(deleteBtn);

    const confirmBtn = screen.getByTestId('outbox-confirm-action');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(99);
    });
  });

  it('calls onClose when close button is clicked', () => {
    vi.mocked(useLiveQuery).mockReturnValue([]);
    render(<OutboxManagerModal isOpen={true} onClose={onClose} />);
    const closeBtn = screen.getByText('إغلاق');
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
