const {
  validateCheckout,
  validateProduct,
  validateCustomer,
  validateExpense,
  validateLoan,
} = require('../middleware/validate');

function mockReq(body) {
  return { body };
}

function mockRes() {
  const res = {
    _status: null,
    _json: null,
    status(code) {
      res._status = code;
      return res;
    },
    json(data) {
      res._json = data;
      return res;
    },
  };
  return res;
}

describe('Validation middleware guards', () => {
  describe('validateCheckout', () => {
    it('rejects missing idempotencyKey', () => {
      const res = mockRes();
      validateCheckout(mockReq({ cart: [{ id: 1, qty: 1 }] }), res, () => {});
      expect(res._status).toBe(400);
      expect(res._json.code).toBe('VALIDATION_ERROR');
    });

    it('accepts empty cart array (for cashflow intercepts)', () => {
      let called = false;
      const res = mockRes();
      validateCheckout(mockReq({ idempotencyKey: 'k1', cart: [] }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
      expect(res._status).toBeNull();
    });

    it('rejects non-array cart', () => {
      const res = mockRes();
      validateCheckout(mockReq({ idempotencyKey: 'k1', cart: 'not-array' }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('rejects item with negative qty', () => {
      const res = mockRes();
      validateCheckout(
        mockReq({ idempotencyKey: 'k1', cart: [{ id: 1, qty: -5 }] }),
        res,
        () => {}
      );
      expect(res._status).toBe(400);
    });

    it('accepts valid checkout body', () => {
      const res = mockRes();
      let called = false;
      validateCheckout(mockReq({ idempotencyKey: 'k1', cart: [{ id: 1, qty: 2 }] }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
      expect(res._status).toBeNull();
    });
  });

  describe('validateProduct', () => {
    it('rejects missing name', () => {
      const res = mockRes();
      validateProduct(mockReq({ buyPrice: 100 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('rejects NaN buyPrice when provided', () => {
      const res = mockRes();
      validateProduct(mockReq({ name: 'Test', buyPrice: 'abc' }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid product with only name', () => {
      let called = false;
      const res = mockRes();
      validateProduct(mockReq({ name: 'Test' }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
    });
  });

  describe('validateCustomer', () => {
    it('rejects missing name', () => {
      const res = mockRes();
      validateCustomer(mockReq({}), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid customer', () => {
      let called = false;
      const res = mockRes();
      validateCustomer(mockReq({ name: 'Ahmed' }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
    });
  });

  describe('validateExpense', () => {
    it('rejects missing idempotencyKey', () => {
      const res = mockRes();
      validateExpense(mockReq({ amount: 500 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('rejects negative amount', () => {
      const res = mockRes();
      validateExpense(mockReq({ idempotencyKey: 'e1', amount: -100 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid expense', () => {
      let called = false;
      const res = mockRes();
      validateExpense(mockReq({ idempotencyKey: 'e1', amount: 500 }), res, () => {
        called = true;
      });
      expect(called).toBe(true);
    });
  });

  describe('validateLoan', () => {
    it('rejects missing employeeName', () => {
      const res = mockRes();
      validateLoan(mockReq({ idempotencyKey: 'l1', totalAmount: 5000 }), res, () => {});
      expect(res._status).toBe(400);
    });

    it('accepts valid loan', () => {
      let called = false;
      const res = mockRes();
      validateLoan(
        mockReq({ idempotencyKey: 'l1', employeeName: 'Ali', totalAmount: 5000 }),
        res,
        () => {
          called = true;
        }
      );
      expect(called).toBe(true);
    });
  });

  describe('Missing body edge cases', () => {
    it('rejects missing body across all guards', () => {
      [validateCheckout, validateProduct, validateCustomer, validateExpense, validateLoan].forEach(
        guard => {
          const res = mockRes();
          guard(mockReq(undefined), res, () => {});
          expect(res._status).toBe(400);
        }
      );
    });
  });
});
