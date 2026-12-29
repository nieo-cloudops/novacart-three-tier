const express = require('express');
const { requireAuth } = require('../middleware/auth');
const {
  cancelPendingOrder,
  getOrderForUser,
  markPaymentPaid,
  processProviderEvent
} = require('../services/orderPayments');
const {
  getPaymentMethods,
  getStripeSession,
  isValidRazorpayPaymentSignature,
  isValidRazorpayWebhookSignature,
  isValidStripeWebhookSignature
} = require('../services/paymentProviders');

const router = express.Router();
const PROVIDER_PAYMENT_WINDOW_MS = 32 * 60 * 1000;

function isExpired(order) {
  const reservationExpired = !order.payment_expires_at ||
    new Date(order.payment_expires_at).getTime() <= Date.now();
  const providerExpired = new Date(order.created_at).getTime() + PROVIDER_PAYMENT_WINDOW_MS <= Date.now();
  return reservationExpired || providerExpired;
}

router.get('/methods', (req, res) => {
  res.json({ methods: getPaymentMethods() });
});

router.post('/razorpay/verify', requireAuth, async (req, res, next) => {
  try {
    const orderId = Number(req.body?.orderId);
    const providerOrderId = req.body?.razorpay_order_id;
    const paymentId = req.body?.razorpay_payment_id;
    const signature = req.body?.razorpay_signature;
    if (!Number.isSafeInteger(orderId) || orderId < 1 ||
        typeof providerOrderId !== 'string' || typeof paymentId !== 'string') {
      return res.status(400).json({ message: 'Payment verification details are invalid.' });
    }

    const order = await getOrderForUser(orderId, req.user.id);
    if (!order || order.payment_method !== 'razorpay' ||
        order.payment_provider_order_id !== providerOrderId) {
      return res.status(404).json({ message: 'Payment order was not found.' });
    }
    if (!isValidRazorpayPaymentSignature(providerOrderId, paymentId, signature)) {
      return res.status(400).json({ message: 'Payment signature is invalid.' });
    }

    const payment = await markPaymentPaid({
      orderId,
      providerOrderId,
      paymentId,
      userId: req.user.id
    });
    res.json({ message: 'Payment verified.', ...payment });
  } catch (error) {
    next(error);
  }
});

router.post('/retry', requireAuth, async (req, res, next) => {
  try {
    const orderId = Number(req.body?.orderId);
    if (!Number.isSafeInteger(orderId) || orderId < 1) {
      return res.status(400).json({ message: 'A valid order id is required.' });
    }
    const order = await getOrderForUser(orderId, req.user.id);
    if (!order) return res.status(404).json({ message: 'Order not found.' });
    if (order.status !== 'pending_payment') {
      return res.status(409).json({ message: 'This order is not awaiting payment.' });
    }
    if (isExpired(order)) {
      await cancelPendingOrder(orderId);
      return res.status(410).json({ message: 'The payment session expired. Please place the order again.' });
    }
    if (order.payment_method === 'razorpay') {
      const methods = getPaymentMethods();
      if (!methods.razorpay.enabled) {
        return res.status(503).json({ message: 'Razorpay checkout is not configured.' });
      }
      return res.json({
        orderId: order.id,
        providerOrderId: order.payment_provider_order_id,
        keyId: methods.razorpay.keyId,
        amount: Math.round(Number(order.total_amount) * 100),
        currency: 'INR',
        paymentMethod: 'razorpay'
      });
    }
    if (order.payment_method === 'stripe') {
      const session = await getStripeSession(order.payment_provider_order_id);
      if (session.status === 'expired') {
        await cancelPendingOrder(orderId);
        return res.status(410).json({ message: 'The payment session expired. Please place the order again.' });
      }
      if (session.payment_status === 'paid') {
        const payment = await markPaymentPaid({
          orderId,
          providerOrderId: session.id,
          paymentId: session.payment_intent,
          userId: req.user.id
        });
        return res.json({ ...payment, paymentMethod: 'stripe' });
      }
      if (session.status !== 'open' || !session.url) {
        return res.status(409).json({ message: 'This payment session cannot be resumed.' });
      }
      return res.json({
        orderId: order.id,
        providerOrderId: session.id,
        checkoutUrl: session.url,
        paymentMethod: 'stripe'
      });
    }
    return res.status(400).json({ message: 'This order does not use an online payment method.' });
  } catch (error) {
    next(error);
  }
});

router.post('/stripe/confirm', requireAuth, async (req, res, next) => {
  try {
    const orderId = Number(req.body?.orderId);
    const sessionId = req.body?.sessionId;
    if (!Number.isSafeInteger(orderId) || orderId < 1 || typeof sessionId !== 'string') {
      return res.status(400).json({ message: 'Stripe confirmation details are invalid.' });
    }
    const order = await getOrderForUser(orderId, req.user.id);
    if (!order || order.payment_method !== 'stripe' ||
        order.payment_provider_order_id !== sessionId) {
      return res.status(404).json({ message: 'Payment order was not found.' });
    }

    const session = await getStripeSession(sessionId);
    if (session.metadata?.orderId !== String(orderId) ||
        session.client_reference_id !== String(orderId)) {
      return res.status(400).json({ message: 'Stripe session does not match this order.' });
    }
    if (session.payment_status === 'paid') {
      const payment = await markPaymentPaid({
        orderId,
        providerOrderId: session.id,
        paymentId: session.payment_intent,
        userId: req.user.id
      });
      return res.json({ ...payment, paymentMethod: 'stripe' });
    }
    if (session.status === 'expired') {
      await cancelPendingOrder(orderId);
      return res.status(410).json({ message: 'The payment session expired.' });
    }
    res.status(202).json({ orderId, paymentStatus: 'pending' });
  } catch (error) {
    next(error);
  }
});

async function stripeWebhook(req, res, next) {
  try {
    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({ message: 'Expected a raw Stripe webhook payload.' });
    }
    if (!isValidStripeWebhookSignature(req.body, req.get('stripe-signature'))) {
      return res.status(400).json({ message: 'Stripe webhook signature is invalid.' });
    }

    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ message: 'Stripe webhook payload is invalid.' });
    }
    if (typeof event.id !== 'string' || typeof event.type !== 'string') {
      return res.status(400).json({ message: 'Stripe webhook event is incomplete.' });
    }

    const session = event.data?.object || {};
    let outcome = 'pending';
    if (event.type === 'checkout.session.completed' && session.payment_status === 'paid' ||
        event.type === 'checkout.session.async_payment_succeeded') {
      outcome = 'paid';
    } else if (event.type === 'checkout.session.expired' ||
        event.type === 'checkout.session.async_payment_failed') {
      outcome = 'failed';
    }
    await processProviderEvent({
      provider: 'stripe',
      eventId: event.id,
      eventType: event.type,
      providerOrderId: typeof session.id === 'string' ? session.id : null,
      paymentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
      outcome
    });
    res.json({ received: true });
  } catch (error) {
    next(error);
  }
}

async function razorpayWebhook(req, res, next) {
  try {
    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({ message: 'Expected a raw Razorpay webhook payload.' });
    }
    if (!isValidRazorpayWebhookSignature(req.body, req.get('x-razorpay-signature'))) {
      return res.status(400).json({ message: 'Razorpay webhook signature is invalid.' });
    }

    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ message: 'Razorpay webhook payload is invalid.' });
    }
    const eventId = req.get('x-razorpay-event-id');
    if (!eventId || typeof event.event !== 'string') {
      return res.status(400).json({ message: 'Razorpay webhook event is incomplete.' });
    }

    const payment = event.payload?.payment?.entity;
    const providerOrderId = payment?.order_id || event.payload?.order?.entity?.id || null;
    let outcome = 'pending';
    if (event.event === 'order.paid' || event.event === 'payment.captured') {
      outcome = 'paid';
    } else if (event.event === 'order.expired') {
      outcome = 'failed';
    }
    await processProviderEvent({
      provider: 'razorpay',
      eventId,
      eventType: event.event,
      providerOrderId,
      paymentId: payment?.id || null,
      outcome
    });
    res.json({ received: true });
  } catch (error) {
    next(error);
  }
}

module.exports = { router, razorpayWebhook, stripeWebhook };
