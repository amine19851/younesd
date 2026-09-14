import React, { useMemo, useState } from 'react';
import { POSLayout } from '../../../components/layouts/POSLayout';
import { CategorySidebar } from './components/new/CategorySidebar';
import { VirtualProductGrid } from './components/new/VirtualProductGrid';
import { FastCartPanel } from './components/new/FastCartPanel';
import { useStore } from '../../../store/useStore';
import { useCartLogic } from './hooks/useCartLogic';
import type { Product } from '../../../shared/types';
import type { AppState } from '../../../store/storeTypes';
import toast from 'react-hot-toast';

export const NewPOS: React.FC = () => {
  const products = useStore((state: AppState) => state.products);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('الكل');

  const { cart, total, addToCart, removeFromCart, clearCart } = useCartLogic();

  const categories = useMemo(() => {
    const cats = new Set(products.map((p: Product) => p.category).filter(Boolean));
    return Array.from(cats) as string[];
  }, [products]);

  const filteredProducts = useMemo(() => {
    return products.filter((p: Product) => {
      const matchCat = selectedCategory === 'الكل' || p.category === selectedCategory;
      const matchSearch =
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.barcode === searchQuery;
      return matchCat && matchSearch;
    });
  }, [products, selectedCategory, searchQuery]);

  const handlePayExact = () => {
    if (cart.length === 0) return;
    toast.success('تم الدفع بنجاح (محاكاة)');
    clearCart();
  };

  const handlePayQuickCash = (amountCents: number) => {
    if (cart.length === 0) return;
    if (amountCents < total) {
      toast.error('المبلغ المدفوع أقل من الفاتورة');
      return;
    }
    const change = amountCents - total;
    toast.success(`تم الدفع. الباقي: ${(change / 100).toFixed(2)} د.ج`);
    clearCart();
  };

  return (
    <POSLayout>
      <div className="flex h-full w-full overflow-hidden relative">
        <CategorySidebar
          categories={categories}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
        <VirtualProductGrid
          products={filteredProducts}
          onAddToCart={(p: Product) => addToCart(p, 1)}
        />
        <FastCartPanel
          cart={cart}
          cartTotal={total}
          onPayExact={handlePayExact}
          onPayQuickCash={handlePayQuickCash}
          onClear={clearCart}
          onRemoveItem={removeFromCart}
        />
      </div>
    </POSLayout>
  );
};

export default NewPOS;
