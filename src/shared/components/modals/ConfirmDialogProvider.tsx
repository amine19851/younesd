import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  ReactNode,
  useEffect,
} from 'react';
import { Modal } from '../Modal';

interface ConfirmDialogOptions {
  title: ReactNode;
  message: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'info' | 'success';
}

interface ConfirmDialogContextType {
  confirmDialog: (options: ConfirmDialogOptions) => Promise<boolean>;
}

const ConfirmDialogContext = createContext<ConfirmDialogContextType | null>(null);

export const useConfirmDialog = () => {
  const context = useContext(ConfirmDialogContext);
  if (!context) {
    throw new Error('useConfirmDialog must be used within a ConfirmDialogProvider');
  }
  return context.confirmDialog;
};

export const ConfirmDialogProvider = ({ children }: { children: ReactNode }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<ConfirmDialogOptions | null>(null);
  const [resolver, setResolver] = useState<{ resolve: (value: boolean) => void } | null>(null);

  const confirmDialog = useCallback((opts: ConfirmDialogOptions) => {
    return new Promise<boolean>(resolve => {
      // If there is an existing dialog open, resolve it as false before opening the new one
      setResolver(prev => {
        if (prev) prev.resolve(false);
        return { resolve };
      });
      setOptions(opts);
      setIsOpen(true);
    });
  }, []);

  const handleConfirm = useCallback(() => {
    setIsOpen(false);
    if (resolver) resolver.resolve(true);
    setResolver(null);
  }, [resolver]);

  const handleCancel = useCallback(() => {
    setIsOpen(false);
    if (resolver) resolver.resolve(false);
    setResolver(null);
  }, [resolver]);

  // Clean up any pending promise on unmount to prevent leaks
  useEffect(() => {
    return () => {
      if (resolver) {
        resolver.resolve(false);
      }
    };
  }, [resolver]);

  const getVariantStyles = (variant: ConfirmDialogOptions['variant'] = 'danger') => {
    switch (variant) {
      case 'danger':
        return 'bg-red-600 hover:bg-red-700 text-white shadow-sm shadow-red-200';
      case 'warning':
        return 'bg-amber-500 hover:bg-amber-600 text-white shadow-sm shadow-amber-200';
      case 'info':
        return 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-200';
      case 'success':
        return 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm shadow-emerald-200';
      default:
        return 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm shadow-indigo-200';
    }
  };

  return (
    <ConfirmDialogContext.Provider value={{ confirmDialog }}>
      {children}
      {options && (
        <Modal isOpen={isOpen} onClose={handleCancel} title={options.title} maxWidth="max-w-md">
          <div className="p-6">
            <div className="text-slate-600 dark:text-slate-300 mb-8 leading-relaxed text-[15px]">
              {options.message}
            </div>
            <div className="flex justify-end gap-3 mt-4" dir="rtl">
              <button
                onClick={handleCancel}
                className="px-5 py-2.5 text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors font-bold active:scale-95 text-sm"
              >
                {options.cancelLabel || 'إلغاء'}
              </button>
              <button
                onClick={handleConfirm}
                className={`px-5 py-2.5 rounded-xl transition-colors font-bold active:scale-95 text-sm ${getVariantStyles(
                  options.variant
                )}`}
              >
                {options.confirmLabel || 'تأكيد'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </ConfirmDialogContext.Provider>
  );
};
