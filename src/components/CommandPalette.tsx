import React, { useEffect, useState, useCallback } from 'react';
import { cn } from '../shared/utils/cn';

export const CommandPalette: React.FC = () => {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === 'k') {
      e.preventDefault();
      setIsOpen(prev => !prev);
    }
    if (e.key === 'Escape') {
      setIsOpen(false);
    }
  }, []);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target?.value ?? '');
  }, []);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="command-palette-overlay"
      className="fixed inset-0 z-[9999] flex items-start justify-center bg-black/50 backdrop-blur-sm pt-[15vh]"
      onClick={() => setIsOpen(false)}
    >
      <div
        className={cn(
          'w-full max-w-xl rounded-xl bg-white dark:bg-neutral-900 shadow-2xl',
          'border border-neutral-200 dark:border-neutral-700 overflow-hidden'
        )}
        onClick={e => e.stopPropagation()}
        dir="rtl"
      >
        <input
          autoFocus
          type="text"
          value={query ?? ''}
          onChange={handleChange}
          placeholder="ابحث عن أمر أو صفحة..."
          data-testid="command-palette-input"
          className="w-full px-4 py-3 text-lg outline-none bg-transparent text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400"
        />
        <div className="border-t border-neutral-100 dark:border-neutral-800 px-4 py-2 text-xs text-neutral-400">
          اضغط Esc للإغلاق
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
