import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import '@testing-library/jest-dom';
import { ErrorBoundary } from '../ErrorBoundary';
import { logger } from '../../../shared/utils/logger';

vi.mock('../../../shared/utils/logger', () => ({
  logger: {
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  },
}));

// Component that conditionally throws
const ThrowingComponent = ({
  shouldThrow,
  message,
}: {
  shouldThrow: boolean;
  message?: string;
}) => {
  if (shouldThrow) {
    throw new Error(message || 'Test crash');
  }
  return <div>محتوى سليم</div>;
};

// Parent helper to test retry mechanism
const ResettableCrashWrapper = () => {
  const [shouldThrow, setShouldThrow] = useState(true);

  return (
    <div>
      <button onClick={() => setShouldThrow(false)}>إصلاح الخلل</button>
      <ErrorBoundary>
        <ThrowingComponent shouldThrow={shouldThrow} message="عطل مؤقت" />
      </ErrorBoundary>
    </div>
  );
};

describe('ErrorBoundary', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let consoleErrorSpy: any;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  it('يعرض المحتوى الداخلي بشكل طبيعي عند عدم وجود أخطاء', () => {
    render(
      <ErrorBoundary>
        <div>محتوى سليم</div>
      </ErrorBoundary>
    );

    expect(screen.getByText('محتوى سليم')).toBeInTheDocument();
    expect(screen.queryByText('حدث خطأ غير متوقع')).not.toBeInTheDocument();
  });

  it('يلتقط الخطأ ويعرض واجهة الخطأ الافتراضية مع رسالة الخطأ', () => {
    render(
      <ErrorBoundary>
        <ThrowingComponent shouldThrow={true} message="خطأ مخصص في الرندر" />
      </ErrorBoundary>
    );

    expect(screen.getByText('حدث خطأ غير متوقع')).toBeInTheDocument();
    expect(screen.getByText('خطأ مخصص في الرندر')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /إعادة المحاولة/i })).toBeInTheDocument();
    expect(logger.error).toHaveBeenCalled();
  });

  it('يعرض الواجهة البديلة (fallback) المخصصة إذا تم تمريرها', () => {
    render(
      <ErrorBoundary fallback={<div data-testid="custom-fallback">واجهة بديلة مخصصة</div>}>
        <ThrowingComponent shouldThrow={true} />
      </ErrorBoundary>
    );

    expect(screen.getByTestId('custom-fallback')).toBeInTheDocument();
    expect(screen.getByText('واجهة بديلة مخصصة')).toBeInTheDocument();
    expect(screen.queryByText('حدث خطأ غير متوقع')).not.toBeInTheDocument();
  });

  it('يعيد المحاولة ويعرض المحتوى السليم بعد الضغط على زر إعادة المحاولة وإصلاح الخلل', () => {
    render(<ResettableCrashWrapper />);

    // Initially in error state
    expect(screen.getByText('حدث خطأ غير متوقع')).toBeInTheDocument();

    // Fix the error state in parent component
    fireEvent.click(screen.getByRole('button', { name: 'إصلاح الخلل' }));

    // Click retry on ErrorBoundary
    fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/i }));

    // Now it should display the healthy component
    expect(screen.getByText('محتوى سليم')).toBeInTheDocument();
    expect(screen.queryByText('حدث خطأ غير متوقع')).not.toBeInTheDocument();
  });

  it('يلتقط خطأ فشل تحميل الموديول الكسول ويعرض رسالة تحديث النظام مع زر إعادة التحميل', () => {
    render(
      <ErrorBoundary>
        <ThrowingComponent
          shouldThrow={true}
          message="Failed to fetch dynamically imported module: http://127.0.0.1:3000/assets/Dashboard-BfZ-XSra.js"
        />
      </ErrorBoundary>
    );

    expect(screen.getByText('تم تحديث ملفات النظام')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /تحديث وإعادة تحميل التطبيق/i })).toBeInTheDocument();
  });
});
