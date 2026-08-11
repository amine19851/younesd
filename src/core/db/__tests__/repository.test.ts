import { describe, it, expect, vi, beforeEach } from 'vitest';
import { safeClearAndBulkPut, safeBulkPut, safePut, safeDelete } from '../repository';
import { logger } from '../../../shared/utils/logger';

vi.mock('../../../shared/utils/logger', () => ({
  logger: {
    error: vi.fn(),
  },
}));

describe('repository.ts', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockTable: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockTable = {
      clear: vi.fn().mockResolvedValue(undefined),
      bulkPut: vi.fn().mockResolvedValue(undefined),
      put: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockResolvedValue(undefined),
    };
  });

  it('safeClearAndBulkPut works', async () => {
    await safeClearAndBulkPut(mockTable, [{ id: 1 }], 'test_context');
    expect(mockTable.clear).toHaveBeenCalled();
    expect(mockTable.bulkPut).toHaveBeenCalledWith([{ id: 1 }]);

    mockTable.clear.mockRejectedValueOnce(new Error('test error'));
    await safeClearAndBulkPut(mockTable, [{ id: 1 }], 'test_context');
    expect(logger.error).toHaveBeenCalled();
  });

  it('safeBulkPut works', async () => {
    await safeBulkPut(mockTable, [{ id: 2 }], 'test_context');
    expect(mockTable.bulkPut).toHaveBeenCalledWith([{ id: 2 }]);

    mockTable.bulkPut.mockRejectedValueOnce(new Error('test error'));
    await safeBulkPut(mockTable, [{ id: 2 }], 'test_context');
    expect(logger.error).toHaveBeenCalled();
  });

  it('safePut works', async () => {
    await safePut(mockTable, { id: 3 }, 'test_context');
    expect(mockTable.put).toHaveBeenCalledWith({ id: 3 });

    mockTable.put.mockRejectedValueOnce(new Error('test error'));
    await safePut(mockTable, { id: 3 }, 'test_context');
    expect(logger.error).toHaveBeenCalled();
  });

  it('safeDelete works', async () => {
    await safeDelete(mockTable, 4, 'test_context');
    expect(mockTable.delete).toHaveBeenCalledWith(4);

    mockTable.delete.mockRejectedValueOnce(new Error('test error'));
    await safeDelete(mockTable, 4, 'test_context');
    expect(logger.error).toHaveBeenCalled();
  });
});
