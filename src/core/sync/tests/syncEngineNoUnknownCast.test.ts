import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';

describe('syncEngine type-safety regression checks', () => {
  test('syncEngine does not use as unknown casts', () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), 'src/core/sync/syncEngine.ts'),
      'utf8'
    );
    expect(source).not.toContain('as unknown');
  });
});
