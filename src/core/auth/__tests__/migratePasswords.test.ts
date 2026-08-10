import { describe, it, expect, vi, beforeEach } from 'vitest';
import { migratePasswords } from '../migratePasswords';
import { useStore } from '../../../store/useStore';
import * as passwordModule from '../password';

// Mock the store
vi.mock('../../../store/useStore', () => ({
  useStore: {
    getState: vi.fn(),
  },
}));

describe('migratePasswords', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('migrates unencrypted passwords and pins', () => {
    const mockSetUsers = vi.fn();
    const mockUsers = [
      { id: '1', password: 'plain', pin: '1234' },
      { id: '2', password: '$2bcryptHash', pin: '$2bcryptHashPin' },
    ];

    (useStore.getState as import('vitest').Mock).mockReturnValue({
      users: mockUsers,
      setUsers: mockSetUsers,
    });

    const hashSpy = vi.spyOn(passwordModule, 'hashPassword').mockReturnValue('$2newHash');

    migratePasswords();

    expect(hashSpy).toHaveBeenCalledTimes(2);
    expect(mockSetUsers).toHaveBeenCalledWith([
      { id: '1', password: '$2newHash', pin: '$2newHash' },
      { id: '2', password: '$2bcryptHash', pin: '$2bcryptHashPin' },
    ]);
  });
});
