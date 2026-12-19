import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ModuleErrorBoundary } from '../ModuleErrorBoundary';

function Boom({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('simulated module crash');
  }
  return <div>محتوى القسم سليم</div>;
}

describe('ModuleErrorBoundary', () => {
  it('isolates crashes inside a single module and supports retry and returning to POS', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onBackToPos = vi.fn();
    let shouldThrow = true;

    const { rerender } = render(
      <ModuleErrorBoundary moduleName="التقارير" onBackToPos={onBackToPos}>
        <Boom shouldThrow={shouldThrow} />
      </ModuleErrorBoundary>
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/تعذّر عرض قسم التقارير/)).toBeTruthy();
    expect(screen.getByText('simulated module crash')).toBeTruthy();

    // Retry after fixing underlying crash
    shouldThrow = false;
    rerender(
      <ModuleErrorBoundary moduleName="التقارير" onBackToPos={onBackToPos}>
        <Boom shouldThrow={shouldThrow} />
      </ModuleErrorBoundary>
    );
    fireEvent.click(screen.getByText('إعادة المحاولة'));
    expect(screen.getByText('محتوى القسم سليم')).toBeTruthy();

    // Crash again and navigate back to POS
    shouldThrow = true;
    rerender(
      <ModuleErrorBoundary moduleName="التقارير" onBackToPos={onBackToPos}>
        <Boom shouldThrow={shouldThrow} />
      </ModuleErrorBoundary>
    );
    fireEvent.click(screen.getByText('العودة إلى نقطة البيع'));
    expect(onBackToPos).toHaveBeenCalledTimes(1);

    consoleSpy.mockRestore();
  });
});
