import { describe, it, expect } from 'vitest';
import { uuid } from '../uuid';

describe('uuid.ts', () => {
  it('generates a valid uuid', () => {
    const id1 = uuid();
    const id2 = uuid();
    expect(id1).toBeTruthy();
    expect(typeof id1).toBe('string');
    expect(id1).not.toBe(id2);
  });

  it('generates a valid uuid format using fallback crypto.getRandomValues', () => {
    const originalCrypto = global.crypto;
    Object.defineProperty(global, 'crypto', {
      value: {
        getRandomValues: (arr: Uint8Array) => {
          for (let i = 0; i < arr.length; i++) {
            arr[i] = Math.floor(Math.random() * 256);
          }
          return arr;
        },
      },
      configurable: true,
    });

    const id = uuid();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);

    Object.defineProperty(global, 'crypto', {
      value: originalCrypto,
      configurable: true,
    });
  });

  it('generates a fallback id when crypto is completely unavailable', () => {
    const originalCrypto = global.crypto;
    Object.defineProperty(global, 'crypto', {
      value: undefined,
      configurable: true,
    });

    const id = uuid();
    expect(id).toMatch(/^id-[0-9a-f]+-[0-9a-f]+$/);

    Object.defineProperty(global, 'crypto', {
      value: originalCrypto,
      configurable: true,
    });
  });
});
