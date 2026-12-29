const assert = require('node:assert/strict');
const test = require('node:test');
const { calculateAmounts } = require('../src/services/orderPayments');
const { normalizeCouponCode, normalizeItems } = require('../src/services/orderValidation');

test('checkout totals include shipping and apply percentage coupon to item subtotal only', () => {
  assert.deepEqual(
    calculateAmounts(10000, 10000, { discount_type: 'percent', discount_value: 10 }),
    {
      subtotalAmount: 100,
      shippingAmount: 100,
      discountAmount: 10,
      totalAmount: 190
    }
  );
});

test('fixed coupon discount is capped at the item subtotal', () => {
  assert.deepEqual(
    calculateAmounts(2500, 10000, { discount_type: 'fixed', discount_value: 50 }),
    {
      subtotalAmount: 25,
      shippingAmount: 100,
      discountAmount: 25,
      totalAmount: 100
    }
  );
});

test('coupon codes are normalized and cart quantities are merged safely', () => {
  assert.equal(normalizeCouponCode('  save_10 '), 'SAVE_10');
  assert.deepEqual(
    normalizeItems([{ productId: '2', quantity: 1 }, { productId: 2, quantity: 2 }]),
    [{ productId: 2, quantity: 3 }]
  );
  assert.throws(() => normalizeCouponCode('bad code'), { status: 400 });
});
