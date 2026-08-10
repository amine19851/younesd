import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '../password';
import bcrypt from 'bcryptjs';

describe('password utils', () => {
  describe('hashPassword', () => {
    it('returns empty string if plain is empty', () => {
      expect(hashPassword('')).toBe('');
    });

    it('returns a valid bcrypt hash', () => {
      const hash = hashPassword('secret');
      expect(hash.startsWith('$2a$') || hash.startsWith('$2b$')).toBe(true);
    });
  });

  describe('verifyPassword', () => {
    it('returns false if plain or hash is empty', () => {
      expect(verifyPassword('', 'hash')).toBe(false);
      expect(verifyPassword('plain', '')).toBe(false);
    });

    it('returns false if hash does not start with a valid bcrypt prefix', () => {
      expect(verifyPassword('plain', 'plain')).toBe(false);
      expect(verifyPassword('plain', 'md5hash')).toBe(false);
    });

    it('returns true for a correct password', () => {
      const hash = bcrypt.hashSync('correct', 10);
      expect(verifyPassword('correct', hash)).toBe(true);
    });

    it('returns false for an incorrect password', () => {
      const hash = bcrypt.hashSync('correct', 10);
      expect(verifyPassword('wrong', hash)).toBe(false);
    });
  });
});
