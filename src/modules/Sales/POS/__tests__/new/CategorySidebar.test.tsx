import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { CategorySidebar } from '../../components/new/CategorySidebar';

afterEach(cleanup);

describe('CategorySidebar', () => {
  it('renders search input and categories', () => {
    const onSelect = () => {};
    const onSearch = () => {};
    render(
      <CategorySidebar
        categories={['مشروبات', 'حلويات']}
        selectedCategory="الكل"
        onSelectCategory={onSelect}
        searchQuery=""
        onSearchChange={onSearch}
      />
    );
    expect(screen.getByPlaceholderText('ابحث عن منتج...')).toBeTruthy();
    expect(screen.getByText('الكل')).toBeTruthy();
    expect(screen.getByText('مشروبات')).toBeTruthy();
  });
});
