import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import HardwareSettings from '../HardwareSettings';

vi.mock('../../../../shared/retool/retoolClient', () => ({
  apiFetch: vi.fn(),
}));

describe('HardwareSettings', () => {
  it('renders hardware settings page', () => {
    render(<HardwareSettings />);
    expect(screen.getByText('الأجهزة والطابعات')).toBeDefined();
  });
});
