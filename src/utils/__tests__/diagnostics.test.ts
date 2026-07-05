import { describe, it, expect, vi, beforeEach } from 'vitest';
import { logDiagnostic, exportDiagnostics } from '../diagnostics';
import { db } from '../../db/database';

vi.mock('../../db/database', () => ({
  db: {
    diagnostics_log: {
      add: vi.fn().mockResolvedValue(1),
      count: vi.fn().mockResolvedValue(10),
      orderBy: vi.fn().mockReturnValue({
        limit: vi.fn().mockReturnValue({
          primaryKeys: vi.fn().mockResolvedValue([1, 2]),
        }),
        reverse: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([{ ts: 123, level: 'error', message: 'test' }]),
        }),
      }),
      bulkDelete: vi.fn().mockResolvedValue(true),
    },
  },
}));

describe('diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('logs diagnostic successfully', async () => {
    await logDiagnostic('error', 'Test error', { foo: 'bar' });
    expect(db.diagnostics_log.add).toHaveBeenCalled();
  });

  it('exports diagnostics safely', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:url');
    const revokeObjectURL = vi.fn();
    global.URL.createObjectURL = createObjectURL;
    global.URL.revokeObjectURL = revokeObjectURL;

    // mock document.createElement
    const aElement = { click: vi.fn(), href: '', download: '' };
    vi.spyOn(document, 'createElement').mockReturnValue(aElement as unknown as HTMLAnchorElement);

    await exportDiagnostics();
    expect(createObjectURL).toHaveBeenCalled();
    expect(aElement.click).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalled();
  });
});
