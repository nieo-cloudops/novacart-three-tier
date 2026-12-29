const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const {
  isValidRazorpayPaymentSignature,
  isValidRazorpayWebhookSignature,
  isValidStripeWebhookSignature
} = require('../src/services/paymentProviders');

function withEnvironment(key, value, run) {
  const previous = process.env[key];
  process.env[key] = value;
  try {
    run();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

test('Razorpay payment verification accepts only the matching signed order and payment', () => {
  withEnvironment('RAZORPAY_KEY_SECRET', 'razorpay-test-secret', () => {
    const orderId = 'order_test_123';
    const paymentId = 'pay_test_456';
    const signature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    assert.equal(isValidRazorpayPaymentSignature(orderId, paymentId, signature), true);
    assert.equal(isValidRazorpayPaymentSignature(orderId, 'pay_other', signature), false);
    assert.equal(isValidRazorpayPaymentSignature(orderId, paymentId, 'invalid'), false);
  });
});

test('Razorpay webhook verification rejects a modified payload', () => {
  withEnvironment('RAZORPAY_WEBHOOK_SECRET', 'razorpay-webhook-test-secret', () => {
    const rawBody = Buffer.from('{"event":"order.paid"}');
    const signature = crypto.createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');

    assert.equal(isValidRazorpayWebhookSignature(rawBody, signature), true);
    assert.equal(isValidRazorpayWebhookSignature(Buffer.from('{"event":"order.expired"}'), signature), false);
  });
});

test('Stripe webhook verification checks both signature and timestamp', () => {
  withEnvironment('STRIPE_WEBHOOK_SECRET', 'stripe-webhook-test-secret', () => {
    const rawBody = Buffer.from('{"id":"evt_test_123","type":"checkout.session.completed"}');
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = crypto.createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
      .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
      .digest('hex');

    assert.equal(isValidStripeWebhookSignature(rawBody, `t=${timestamp},v1=${signature}`), true);
    assert.equal(isValidStripeWebhookSignature(rawBody, `t=${timestamp - 600},v1=${signature}`), false);
    assert.equal(isValidStripeWebhookSignature(Buffer.from('{}'), `t=${timestamp},v1=${signature}`), false);
  });
});
