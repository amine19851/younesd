import React, { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Product } from '../../../../../shared/types';
import { cn } from '../../../../../shared/utils/cn';

interface VirtualProductGridProps {
  products: Product[];
  onAddToCart: (product: Product) => void;
}

export const VirtualProductGrid: React.FC<VirtualProductGridProps> = ({
  products,
  onAddToCart,
}) => {
  const parentRef = useRef<HTMLDivElement>(null);

  // Simple grid approximation: 3 columns
  const columns = 3;
  const rows = Math.ceil(products.length / columns);

  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 140,
    overscan: 5,
  });

  if (products.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-neutral-500">
        لا توجد منتجات تطابق بحثك.
      </div>
    );
  }

  return (
    <div ref={parentRef} className="flex-1 overflow-y-auto p-4 bg-neutral-50 dark:bg-neutral-950">
      <div className="relative w-full" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
        {rowVirtualizer.getVirtualItems().map(virtualRow => {
          const startIndex = virtualRow.index * columns;
          const rowProducts = products.slice(startIndex, startIndex + columns);

          return (
            <div
              key={virtualRow.index}
              className="absolute top-0 left-0 w-full flex gap-4 px-2"
              style={{
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
            >
              {rowProducts.map(product => (
                <button
                  key={product.id}
                  onClick={() => onAddToCart(product)}
                  className={cn(
                    'flex-1 flex flex-col p-4 bg-white dark:bg-neutral-900 rounded-xl shadow-sm border border-neutral-100 dark:border-neutral-800 text-right',
                    'hover:shadow-md hover:border-indigo-200 dark:hover:border-indigo-900 transition-all active:scale-95',
                    product.shopStock <= 0 ? 'opacity-50 grayscale' : ''
                  )}
                >
                  <span className="font-bold text-sm text-neutral-800 dark:text-neutral-100 line-clamp-2 mb-2">
                    {product.name}
                  </span>
                  <div className="mt-auto flex justify-between items-end w-full">
                    <span className="text-xs text-neutral-500">{product.shopStock} حبة</span>
                    <span className="font-black text-indigo-600 dark:text-indigo-400">
                      {((product.sellPrice || 0) / 100).toFixed(2)} د.ج
                    </span>
                  </div>
                </button>
              ))}
              {/* Fill empty spots if last row isn't full */}
              {Array.from({ length: columns - rowProducts.length }).map((_, i) => (
                <div key={`empty-${i}`} className="flex-1" />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};
