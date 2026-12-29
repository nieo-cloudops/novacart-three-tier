const crypto = require('crypto');

const PROVIDER_EXPIRY_SECONDS = 32 * 60;

function createHttpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function isConfigured(method) {
  if (method === 'razorpay') {
    return Boolean(
      process.env.RAZORPAY_KEY_ID &&
      process.env.RAZORPAY_KEY_SECRET &&
      process.env.RAZORPAY_WEBHOOK_SECRET
    );
  }
  if (method === 'stripe') {
    return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET);
  }
  return method === 'cod';
}

function getPaymentMethods() {
  return {
    cod: { enabled: true },
    razorpay: {
      enabled: isConfigured('razorpay'),
      keyId: isConfigured('razorpay') ? process.env.RAZORPAY_KEY_ID : null
    },
    stripe: { enabled: isConfigured('stripe') }
  };
}

async function parseProviderResponse(response, provider) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw createHttpError(`${provider} returned an invalid response.`, 502);
  }
  if (!response.ok) {
    console.error(`${provider} request failed with status ${response.status}.`);
    throw createHttpError(`Could not start ${provider} checkout. Please try again.`, 502);
  }
  return payload;
}

async function requestProvider(url, options, provider) {
  try {
    const response = await fetch(url, options);
    return await parseProviderResponse(response, provider);
  } catch (error) {
    if (error.status) throw error;
    console.error(`${provider} request could not be completed.`, error);
    throw createHttpError(`Could not connect to ${provider}. Please try again.`, 502);
  }
}

async function createProviderCheckout({ method, orderId, totalAmount, items }) {
  if (!isConfigured(method)) {
    throw createHttpError(`${method} checkout is not configured.`, 503);
  }

  if (method === 'razorpay') {
    const providerOrder = await requestProvider('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`).toString('base64')}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: Math.round(totalAmount * 100),
        currency: 'INR',
        receipt: String(orderId),
        expire_by: Math.floor(Date.now() / 1000) + PROVIDER_EXPIRY_SECONDS,
        notes: { novacart_order_id: String(orderId) }
      })
    }, 'Razorpay');
    if (typeof providerOrder.id !== 'string' || !Number.isSafeInteger(providerOrder.amount)) {
      throw createHttpError('Razorpay returned an incomplete order.', 502);
    }
    return {
      providerOrderId: providerOrder.id,
      keyId: process.env.RAZORPAY_KEY_ID,
      amount: providerOrder.amount,
      currency: providerOrder.currency
    };
  }

  const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
  const params = new URLSearchParams();
  params.set('mode', 'payment');
  params.set('client_reference_id', String(orderId));
  params.set('metadata[orderId]', String(orderId));
  params.set('success_url', `${frontendUrl}/order-success?provider=stripe&orderId=${orderId}&session_id={CHECKOUT_SESSION_ID}`);
  params.set('cancel_url', `${frontendUrl}/checkout?payment=cancelled&orderId=${orderId}`);
  params.set('expires_at', String(Math.floor(Date.now() / 1000) + PROVIDER_EXPIRY_SECONDS));
  params.set('line_items[0][price_data][currency]', 'inr');
  params.set('line_items[0][price_data][unit_amount]', String(Math.round(totalAmount * 100)));
  params.set('line_items[0][price_data][product_data][name]', `NovaCart order #${orderId}`);
  params.set(
    'line_items[0][price_data][product_data][description]',
    items.map((item) => `${item.quantity} × ${item.name}`).join(', ').slice(0, 500)
  );
  params.set('line_items[0][quantity]', '1');

  const session = await requestProvider('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: params
  }, 'Stripe');
  let checkoutUrl;
  try {
    checkoutUrl = new URL(session.url);
  } catch {
    throw createHttpError('Stripe returned an invalid checkout URL.', 502);
  }
  if (typeof session.id !== 'string' || checkoutUrl.protocol !== 'https:' ||
      !checkoutUrl.hostname.endsWith('.stripe.com')) {
    throw createHttpError('Stripe returned an incomplete checkout session.', 502);
  }
  return { providerOrderId: session.id, checkoutUrl: session.url };
}

async function getStripeSession(sessionId) {
  if (!isConfigured('stripe')) throw createHttpError('Stripe checkout is not configured.', 503);
  return requestProvider(
    `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
    { headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}` } },
    'Stripe'
  );
}

function isValidRazorpayPaymentSignature(orderId, paymentId, signature) {
  if (!process.env.RAZORPAY_KEY_SECRET ||
      typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

function isValidRazorpayWebhookSignature(rawBody, signature) {
  return isValidHmac(rawBody, signature, process.env.RAZORPAY_WEBHOOK_SECRET);
}

function isValidStripeWebhookSignature(rawBody, header) {
  if (typeof header !== 'string' || !process.env.STRIPE_WEBHOOK_SECRET) return false;
  const values = header.split(',').map((part) => part.trim().split('='));
  const timestamp = values.find(([key]) => key === 't')?.[1];
  const signatures = values.filter(([key]) => key === 'v1').map(([, value]) => value);
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]))
    .digest();
  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  });
}

function isValidHmac(rawBody, signature, secret) {
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature) || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

module.exports = {
  createProviderCheckout,
  getPaymentMethods,
  getStripeSession,
  isConfigured,
  isValidRazorpayPaymentSignature,
  isValidRazorpayWebhookSignature,
  isValidStripeWebhookSignature
};
