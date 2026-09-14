import { describe, it, expect } from 'vitest';
import { cn } from './cn';

describe('cn utility', () => {
  it('merges plain class names', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4');
  });

  it('handles conditional/falsy classes', () => {
    const isHidden = false;
    expect(cn('base', isHidden && 'hidden', 'visible')).toBe('base visible');
  });

  it('resolves conflicting tailwind utility classes', () => {
    expect(cn('text-red-500', 'text-blue-500')).toBe('text-blue-500');
  });

  it('handles undefined and null inputs safely', () => {
    expect(cn('base', undefined, null, '')).toBe('base');
  });
});
