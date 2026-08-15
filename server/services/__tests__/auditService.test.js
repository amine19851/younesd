const { logAudit } = require('../auditService');
const { db } = require('../../db');

describe('Audit Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(db, 'prepare').mockReturnValue({ run: vi.fn() });
  });

  it('should log audit event successfully', () => {
    logAudit('admin', 'TEST_ACTION', 'document', 'doc1', { before: 1, after: 2 }, '127.0.0.1');
    expect(db.prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO audit_logs'));
  });

  it('should fallback to system actor if not provided', () => {
    logAudit(null, 'TEST_ACTION', 'document', 'doc1');
    expect(db.prepare).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO audit_logs'));
  });

  it('should catch error silently if DB fails', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.prepare.mockImplementationOnce(() => {
      throw new Error('DB Error');
    });

    logAudit('admin', 'TEST_ACTION', 'document', 'doc1');
    expect(consoleSpy).toHaveBeenCalledWith(
      '[AuditService] Failed to write audit log:',
      expect.any(Error)
    );
    consoleSpy.mockRestore();
  });
});
