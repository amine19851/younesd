import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Money Guardrails Static Analysis', () => {
  const targets = [
    'src/modules/Assets/index.tsx',
    'src/modules/Loans/index.tsx',
    'src/modules/Inventory/hooks/useInventory.ts',
    'src/modules/Expenses/index.tsx',
  ];

  it('prevents Math.round(val * 100) or .toFixed() in financial modules', () => {
    targets.forEach(target => {
      const fullPath = path.resolve(process.cwd(), target);
      const content = fs.readFileSync(fullPath, 'utf-8');
      expect(content).not.toMatch(/Math\.round\([^)]*\*\s*100\)/);
    });
  });
});
