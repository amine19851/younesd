import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { cn } from '../shared/utils/cn';
import { useStore } from '../store/useStore';

interface CommandItem {
  id: string;
  title: string;
  category: string;
  icon: string;
  action: () => void;
  keywords?: string[];
}

const COMMAND_ITEMS: CommandItem[] = [
  {
    id: 'pos',
    title: 'نقطة البيع (الكاشير - POS)',
    category: 'تنقل سريع',
    icon: '🛒',
    action: () => {
      window.location.hash = '#/pos';
    },
    keywords: ['كاشير', 'بيع', 'pos', 'sale'],
  },
  {
    id: 'inventory',
    title: 'المخزون والمنتجات (Inventory)',
    category: 'تنقل سريع',
    icon: '📦',
    action: () => {
      window.location.hash = '#/inventory';
    },
    keywords: ['مخزن', 'منتج', 'سلعة', 'stock'],
  },
  {
    id: 'customers',
    title: 'الزبائن والديون (Customers)',
    category: 'تنقل سريع',
    icon: '👥',
    action: () => {
      window.location.hash = '#/customers';
    },
    keywords: ['عميل', 'دين', 'كريدي', 'client'],
  },
  {
    id: 'suppliers',
    title: 'الموردين وفواتير الشراء (Suppliers)',
    category: 'تنقل سريع',
    icon: '🏢',
    action: () => {
      window.location.hash = '#/suppliers';
    },
    keywords: ['مورد', 'شراء', 'فاتورة', 'fournisseur'],
  },
  {
    id: 'treasury',
    title: 'الخزينة والسيولة النقدية (Treasury)',
    category: 'تنقل سريع',
    icon: '🏛️',
    action: () => {
      window.location.hash = '#/treasury';
    },
    keywords: ['صندوق', 'تحويل', 'بنك', 'safe', 'caisse'],
  },
  {
    id: 'expenses',
    title: 'المصاريف والنفقات (Expenses)',
    category: 'تنقل سريع',
    icon: '💸',
    action: () => {
      window.location.hash = '#/expenses';
    },
    keywords: ['مصروف', 'نفقات', 'charge'],
  },
  {
    id: 'reports',
    title: 'التقارير والإحصائيات المالية (Reports)',
    category: 'تنقل سريع',
    icon: '📊',
    action: () => {
      window.location.hash = '#/reports';
    },
    keywords: ['تقرير', 'إحصائيات', 'أرباح', 'bilan'],
  },
  {
    id: 'settings',
    title: 'إعدادات النظام والأجهزة (Settings)',
    category: 'تنقل سريع',
    icon: '⚙️',
    action: () => {
      window.location.hash = '#/settings';
    },
    keywords: ['طابعة', 'ضبط', 'مستخدمين', 'config'],
  },
  {
    id: 'dashboard',
    title: 'لوحة التحكم والمؤشرات (Dashboard)',
    category: 'تنقل سريع',
    icon: '📈',
    action: () => {
      window.location.hash = '#/dashboard';
    },
    keywords: ['رئيسية', 'مؤشرات', 'accueil'],
  },
  {
    id: 'drawer',
    title: 'فتح درج النقود (F11)',
    category: 'إجراءات سريعة',
    icon: '🪙',
    action: () => {
      window.dispatchEvent(new CustomEvent('open-cash-drawer'));
    },
    keywords: ['درج', 'صندوق', 'كاش', 'tiroir'],
  },
];

export const CommandPalette: React.FC = () => {
  const currentUser = useStore(state => state.currentUser);
  const isCashier = currentUser?.role?.name === 'cashier';

  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  const baseItems = useMemo(() => {
    if (isCashier) {
      return COMMAND_ITEMS.filter(item => ['pos', 'drawer', 'dashboard'].includes(item.id));
    }
    return COMMAND_ITEMS;
  }, [isCashier]);

  const filteredItems = useMemo(() => {
    const q = (query || '').trim().toLowerCase();
    if (!q) return baseItems;
    return baseItems.filter(
      item =>
        item.title.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.keywords?.some(k => k.toLowerCase().includes(q))
    );
  }, [baseItems, query]);

  const executeItem = useCallback((item: CommandItem) => {
    item.action();
    setIsOpen(false);
    setQuery('');
    setSelectedIndex(0);
  }, []);

  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === 'k') {
        e.preventDefault();
        setIsOpen(prev => {
          if (!prev) {
            setQuery('');
            setSelectedIndex(0);
          }
          return !prev;
        });
        return;
      }
      if (!isOpen) return;

      if (e.key === 'Escape') {
        setIsOpen(false);
        return;
      }

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex(prev => (prev + 1) % Math.max(1, filteredItems.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex(
          prev => (prev - 1 + filteredItems.length) % Math.max(1, filteredItems.length)
        );
      } else if (e.key === 'Enter') {
        if (filteredItems.length > 0 && filteredItems[selectedIndex]) {
          e.preventDefault();
          executeItem(filteredItems[selectedIndex]);
        }
      }
    },
    [isOpen, filteredItems, selectedIndex, executeItem]
  );

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setQuery(e.target?.value ?? '');
    setSelectedIndex(0);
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
          'w-full max-w-xl rounded-2xl bg-white dark:bg-neutral-900 shadow-2xl',
          'border border-neutral-200 dark:border-neutral-700 overflow-hidden flex flex-col max-h-[70vh]'
        )}
        onClick={e => e.stopPropagation()}
        dir="rtl"
      >
        <div className="p-3 border-b border-neutral-100 dark:border-neutral-800 flex items-center gap-2">
          <span className="text-xl pl-1">🔍</span>
          <input
            autoFocus
            type="text"
            value={query ?? ''}
            onChange={handleChange}
            placeholder="ابحث عن أمر أو صفحة (مثال: كاشير، مخزون، موردين)..."
            data-testid="command-palette-input"
            className="w-full text-base font-bold outline-none bg-transparent text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 placeholder:font-normal"
          />
        </div>

        {/* Results list */}
        <div className="overflow-y-auto p-2 space-y-1">
          {filteredItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-neutral-400 font-bold">
              لا توجد نتائج مطابقة لبحثك
            </div>
          ) : (
            filteredItems.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <div
                  key={item.id}
                  onClick={() => executeItem(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={cn(
                    'flex items-center justify-between p-3 rounded-xl cursor-pointer transition-colors text-sm',
                    isSelected
                      ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200 font-bold'
                      : 'hover:bg-neutral-50 dark:hover:bg-neutral-800/60 text-neutral-700 dark:text-neutral-300'
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-lg">{item.icon}</span>
                    <span>{item.title}</span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-neutral-100 dark:bg-neutral-800 text-neutral-400">
                    {item.category}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-neutral-100 dark:border-neutral-800 px-4 py-2.5 text-xs text-neutral-400 flex items-center justify-between bg-neutral-50/50 dark:bg-neutral-800/30">
          <span>استخدم الأسهم ↑ ↓ للتنقل و Enter للاختيار</span>
          <span>اضغط Esc للإغلاق</span>
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
