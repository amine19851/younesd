import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { UnsentSalesBadge } from '../UnsentSalesBadge';

// Mock useServerConnection & useUnsentCount
vi.mock('../../hooks/useServerConnection', () => ({
  useServerConnection: vi.fn(() => ({ isOnline: true })),
}));

vi.mock('../../db/outbox', () => ({
  useUnsentCount: vi.fn(() => 0),
}));

describe('UnsentSalesBadge Component (ARCH-1 PR1)', () => {
  it('is completely hidden when count is 0', () => {
    const { container } = render(<UnsentSalesBadge count={0} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders amber badge with Arabic text when items are merely queued and online', () => {
    render(<UnsentSalesBadge count={4} isOnline={true} lang="ar" />);

    const badge = screen.getByTestId('unsent-sales-badge');
    expect(badge).toBeDefined();
    expect(badge.textContent).toContain('⚠️ 4 مبيعات بانتظار الإرسال');
    expect(badge.className).toContain('bg-amber-100');
    expect(badge.className).toContain('text-amber-900');
  });

  it('renders rose pulsating badge when server is unreachable', () => {
    render(<UnsentSalesBadge count={3} isOnline={false} lang="ar" />);

    const badge = screen.getByTestId('unsent-sales-badge');
    expect(badge).toBeDefined();
    expect(badge.textContent).toContain('⚠️ 3 مبيعات بانتظار الإرسال');
    expect(badge.className).toContain('bg-rose-600');
    expect(badge.className).toContain('text-white');
    expect(badge.className).toContain('animate-pulse');
  });

  it('renders French text when lang is fr', () => {
    render(<UnsentSalesBadge count={2} isOnline={true} lang="fr" />);

    const badge = screen.getByTestId('unsent-sales-badge');
    expect(badge.textContent).toContain("⚠️ 2 vente(s) en attente d'envoi");
  });

  it('renders prominent crimson deadletter alert when quarantined failures exist', () => {
    render(<UnsentSalesBadge count={3} deadletterCount={2} isOnline={true} lang="ar" />);

    const badge = screen.getByTestId('unsent-sales-badge');
    expect(badge.getAttribute('data-deadletter-count')).toBe('2');
    expect(badge.textContent).toContain('2 فشل مزامنة محجور');
    expect(badge.className).toContain('bg-rose-700');
  });
});
