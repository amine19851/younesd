const fs = require('fs');
const path = require('path');

describe('money cents migration audit documentation', () => {
  test('audit document exists and includes required migration phases', () => {
    const rootDir = process.cwd().endsWith('server')
      ? path.join(process.cwd(), '..')
      : process.cwd();
    const auditPath = path.join(rootDir, 'docs', 'money-cents-migration-audit.md');
    const source = fs.readFileSync(auditPath, 'utf8');
    expect(source).toContain('SuperPOS Money Cents Migration Audit');
    expect(source).toContain('M1');
    expect(source).toContain('Expand schema');
    expect(source).toContain('M2');
    expect(source).toContain('Dual-write');
    expect(source).toContain('M3');
    expect(source).toContain('Read-from-cents');
    expect(source).toContain('M4');
    expect(source).toContain('Frontend/domain migration');
    expect(source).toContain('M5');
    expect(source).toContain('Deprecate old REAL');
  });
});
