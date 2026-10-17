export interface ProductCategoryItem {
  label: string;
  emoji: string;
}

export const PRODUCT_CATEGORIES: ProductCategoryItem[] = [
  { label: 'مواد أساسية', emoji: '📦' },
  { label: 'ألبان', emoji: '🥛' },
  { label: 'مشروبات', emoji: '🥤' },
  { label: 'قهوة وشاي', emoji: '☕' },
  { label: 'حلويات', emoji: '🍬' },
  { label: 'منظفات', emoji: '🧴' },
];

export const PRODUCT_CATEGORY_NAMES: string[] = PRODUCT_CATEGORIES.map(c => c.label);
