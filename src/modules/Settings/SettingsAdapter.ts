export interface TaxRule {
  id: string;
  name: string;
  ratePermille: number;
  mode: 'inclusive' | 'exclusive';
}

export interface HardwareDevice {
  id: string;
  name: string;
  role: string;
  ip?: string;
  port?: number;
}

export const adaptOldSettingsToNew = (oldSettings: Record<string, unknown>) => {
  const taxPercent = Number(oldSettings?.taxPercent ?? 0);
  const taxRules: TaxRule[] = [
    { id: 'default', name: `Tax ${taxPercent}%`, ratePermille: taxPercent * 10, mode: 'exclusive' },
  ];

  const devices: HardwareDevice[] = [
    {
      id: 'default_receipt',
      name: 'Default Receipt Printer',
      role: 'receipt',
      ip: (oldSettings?.printerIp as string) || '192.168.1.100',
      port: Number(oldSettings?.printerPort ?? 9100),
    },
  ];

  return { taxRules, devices };
};
