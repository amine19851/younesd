const { validateNewPin, isWeakPin } = require('../services/pinPolicy');

describe('pinPolicy', () => {
  describe('validateNewPin', () => {
    it('rejects invalid format (non-string, letters, empty, 13 digits)', () => {
      expect(validateNewPin(1234)).toEqual({ ok: false, code: 'PIN_INVALID_FORMAT' });
      expect(validateNewPin('12a4')).toEqual({ ok: false, code: 'PIN_INVALID_FORMAT' });
      expect(validateNewPin('')).toEqual({ ok: false, code: 'PIN_INVALID_FORMAT' });
      expect(validateNewPin('1234567890123')).toEqual({ ok: false, code: 'PIN_INVALID_FORMAT' });
    });

    it('validates length correctly', () => {
      expect(validateNewPin('123')).toEqual({ ok: false, code: 'PIN_TOO_SHORT' });
      expect(validateNewPin('12345')).toEqual({ ok: false, code: 'PIN_TOO_SHORT' });
      expect(validateNewPin('135790').ok).toBe(true); // 6 digits accepted
      expect(validateNewPin('123456789012').ok).toBe(true); // 12 digits accepted
    });

    it('rejects repetitions', () => {
      const cases = ['111111', '000000', '121212', '123123', '12341234'];
      cases.forEach(pin => {
        expect(validateNewPin(pin)).toEqual({ ok: false, code: 'PIN_TOO_WEAK' });
      });
    });

    it('rejects sequences', () => {
      const cases = ['123456', '654321', '234567', '987654'];
      cases.forEach(pin => {
        expect(validateNewPin(pin)).toEqual({ ok: false, code: 'PIN_TOO_WEAK' });
      });
    });

    it('accepts OK cases', () => {
      const cases = ['135790', '482915', '951268', '121315', '73910294'];
      cases.forEach(pin => {
        expect(validateNewPin(pin)).toEqual({ ok: true });
      });
    });
  });

  describe('isWeakPin', () => {
    it('returns true for weak pins', () => {
      expect(isWeakPin('1111')).toBe(true);
      expect(isWeakPin('1234')).toBe(true);
    });
    it('returns false for strong pins', () => {
      expect(isWeakPin('1235')).toBe(false);
      expect(isWeakPin('4827')).toBe(false);
    });
  });
});
