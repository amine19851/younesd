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
});
