import { describe, it, expect } from 'vitest';
import { adaptOldSettingsToNew } from '../SettingsAdapter';

describe('SettingsAdapter', () => {
  it('adapts old settings correctly', () => {
    const oldSettings = { taxPercent: 19, printerIp: '192.168.1.50', printerPort: 9000 };
    const { taxRules, devices } = adaptOldSettingsToNew(oldSettings);

    expect(taxRules[0]!.ratePermille).toBe(190);
    expect(devices[0]!.ip).toBe('192.168.1.50');
    expect(devices[0]!.port).toBe(9000);
  });

  it('handles missing settings', () => {
    const oldSettings = {};
    const { taxRules, devices } = adaptOldSettingsToNew(oldSettings);

    expect(taxRules[0]!.ratePermille).toBe(0);
    expect(devices[0]!.ip).toBe('192.168.1.100');
    expect(devices[0]!.port).toBe(9100);
  });
});
