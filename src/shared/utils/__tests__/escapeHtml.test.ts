import { describe, it, expect } from 'vitest';
import { escapeHtml } from '../escapeHtml';

describe('escapeHtml', () => {
  it('escapes dangerous HTML characters', () => {
    expect(escapeHtml('<script>alert("XSS & theft\'s")</script>')).toBe(
      '&lt;script&gt;alert(&quot;XSS &amp; theft&#039;s&quot;)&lt;/script&gt;'
    );
  });

  it('handles null and undefined', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('handles numbers correctly', () => {
    expect(escapeHtml(123.45)).toBe('123.45');
    expect(escapeHtml(0)).toBe('0');
  });

  it('handles regular text safely', () => {
    expect(escapeHtml('Hello World')).toBe('Hello World');
  });
});
