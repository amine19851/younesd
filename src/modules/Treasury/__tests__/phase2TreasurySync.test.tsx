import 'fake-indexeddb/auto';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import Treasury from '../index';
import { db } from '../../../db/database';
import { useStore } from '../../../store/useStore';
import { mergeWithPendingDocuments } from '../../../core/sync/pendingOverlay';

vi.mock('../../../shared/notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    confirm: vi.fn().mockResolvedValue(true),
  },
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, className, ...props }: React.ComponentPropsWithRef<'div'>) => (
      <div className={className} {...props}>
        {children}
      </div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe('Phase 2 Treasury & Sync Hardening', () => {
  beforeEach(async () => {
    await db.outbox.clear();
    await db.documents.clear();
    await db.ledger.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does NOT double-count synced tmp_ ledger rows when db.outbox is empty and serverBalances is loaded', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      text: async () =>
        JSON.stringify({
          success: true,
          balances: {
            cash: { balance: 10000, balanceCents: 1000000 },
            safe: { balance: 20000, balanceCents: 2000000 },
            bank: { balance: 0, balanceCents: 0 },
          },
          totalLiquidity: 30000,
          totalLiquidityCents: 3000000,
        }),
    });

    // Simulate a legacy synced ledger row that kept its tmp_ id in SQLite + Zustand
    useStore.setState({
      ledger: [
        {
          id: 'TX-TRF-tmp_synced_already',
          date: '2026-11-26',
          account: 'cash',
          debit: 5000,
          debitCents: 500000,
          credit: 0,
          creditCents: 0,
          description: 'synced transfer',
          documentRef: 'TRF-tmp_synced_already',
        },
      ],
      documents: [],
    });

    render(<Treasury />);

    await waitFor(() => {
      // Must stay strictly 10,000 (not 15,000!) because outbox is empty
      expect(screen.getAllByText(/10[\s\u202f]*000/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/15[\s\u202f]*000/)).toBeNull();

    // Also blocks fractional transfers and locked dates inside TreasuryTransferModal
    act(() => {
      useStore.setState({
        settings: {
          ...useStore.getState().settings,
          lockDate: '2099-12-31',
        },
      });
    });
    fireEvent.click(screen.getByRole('button', { name: /تحويل مالي جديد/ }));
    const amountInput = screen.getByPlaceholderText('0');
    fireEvent.change(amountInput, { target: { value: '150.75' } });
    fireEvent.click(screen.getByRole('button', { name: /تأكيد المعاملة/ }));
    expect(screen.getByPlaceholderText('0')).toBeInTheDocument();
  });

  it('preserves pending outbox documents when merging authoritative server list', async () => {
    const pendingDoc = {
      id: 'DOC-LOCAL-TMP-1',
      type: 'sale',
      date: '2026-11-26',
      amount: 1200,
    };
    await db.outbox.add({
      endpoint: '/api/checkout',
      method: 'POST',
      payload: { newDoc: pendingDoc },
      idempotencyKey: 'DOC-LOCAL-TMP-1',
      status: 'pending',
      retries: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const merged = await mergeWithPendingDocuments(
      [{ id: 'DOC-SERVER-1', type: 'sale', date: '2026-11-25', amount: 500 }],
      [pendingDoc]
    );

    expect(merged.map(d => d.id)).toEqual(['DOC-LOCAL-TMP-1', 'DOC-SERVER-1']);
  });
});
