import { describe, it, expect } from 'vitest';
import { getMobileAppUrl } from '../mobileUrl';

describe('getMobileAppUrl', () => {
  it('should return default URL based on host', () => {
    // Vitest runs in JSDOM, window.location.hostname is usually 'localhost' or ''
    const url = getMobileAppUrl();
    expect(url).toContain('5174');
  });
});
