// @ts-check
const { db } = require('../db');
const {
  suspendCart,
  listSuspendedCarts,
  resumeCart,
  cancelSuspendedCart,
} = require('../services/suspendedCart.service');

const cashier = { id: 1, role: { permissions: ['sale:create'] } };
const unauthorized = { id: 2, role: { permissions: [] } };

beforeEach(() => {
  db.prepare(`DELETE FROM documents WHERE type='suspended_sale'`).run();
});

describe('Suspended Carts (Held Carts)', () => {
  it('suspends a cart and allows listing it', () => {
    const items = [{ productId: 1, qty: 2, unitPriceCents: 500 }];
    const result = suspendCart(db, cashier, items, { customerId: 99, note: 'Wait' });
    expect(result.ok).toBe(true);

    const list = listSuspendedCarts(db, cashier);
    expect(list.ok).toBe(true);
    expect(list.carts.length).toBe(1);
    expect(list.carts[0].id).toBe(result.suspendedCartId);
    expect(list.carts[0].cart).toEqual(items);
    expect(list.carts[0].customerId).toBe(99);
    expect(list.carts[0].cashierUserId).toBe(1);
  });

  it('prevents double-resume of the same suspended cart via the atomic status guard', () => {
    const suspend = suspendCart(db, cashier, [{ productId: 1, qty: 1, unitPriceCents: 500 }]);
    const first = resumeCart(db, cashier, suspend.suspendedCartId);
    const second = resumeCart(db, cashier, suspend.suspendedCartId);
    expect(first.ok).toBe(true);
    expect(first.cart.id).toBe(suspend.suspendedCartId);
    expect(second).toEqual({ ok: false, code: 'ALREADY_RESOLVED' });
  });

  it('prevents cancel after resume via the same atomic status guard', () => {
    const suspend = suspendCart(db, cashier, [{ productId: 1, qty: 1, unitPriceCents: 500 }]);
    resumeCart(db, cashier, suspend.suspendedCartId);
    const cancel = cancelSuspendedCart(db, cashier, suspend.suspendedCartId);
    expect(cancel).toEqual({ ok: false, code: 'ALREADY_RESOLVED' });
  });

  it('enforces RBAC permissions', () => {
    const suspend = suspendCart(db, unauthorized, [{ productId: 1, qty: 1, unitPriceCents: 500 }]);
    expect(suspend).toEqual({ ok: false, code: 'FORBIDDEN' });

    const list = listSuspendedCarts(db, unauthorized);
    expect(list).toEqual({ ok: false, code: 'FORBIDDEN' });

    const resume = resumeCart(db, unauthorized, 'some-id');
    expect(resume).toEqual({ ok: false, code: 'FORBIDDEN' });

    const cancel = cancelSuspendedCart(db, unauthorized, 'some-id');
    expect(cancel).toEqual({ ok: false, code: 'FORBIDDEN' });
  });
});
