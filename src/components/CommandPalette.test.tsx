import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { CommandPalette } from './CommandPalette';

afterEach(cleanup);

describe('CommandPalette', () => {
  it('is not visible by default', () => {
    render(<CommandPalette />);
    expect(screen.queryByTestId('command-palette-overlay')).toBeNull();
  });

  it('opens on Ctrl+K', () => {
    render(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-overlay')).toBeTruthy();
  });

  it('opens on Meta+K (mac)', () => {
    render(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByTestId('command-palette-overlay')).toBeTruthy();
  });

  it('toggles closed on second Ctrl+K press', () => {
    render(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.queryByTestId('command-palette-overlay')).toBeNull();
  });

  it('closes on Escape', () => {
    render(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('command-palette-overlay')).toBeNull();
  });

  it('allows typing in the search input', () => {
    render(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = screen.getByTestId('command-palette-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'منتج' } });
    expect(input.value).toBe('منتج');
  });

  it('closes when clicking the overlay backdrop', () => {
    render(<CommandPalette />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const overlay = screen.getByTestId('command-palette-overlay');
    fireEvent.click(overlay);
    expect(screen.queryByTestId('command-palette-overlay')).toBeNull();
  });
});
