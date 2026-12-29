const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const {
  cancelPendingOrder,
  createOrder,
  getCheckoutQuote,
  getOrderForUser,
  saveProviderOrderId
} = require('../services/orderPayments');
const { createProviderCheckout, isConfigured } = require('../services/paymentProviders');
const { normalizeAddress, normalizeCouponCode, normalizeItems } = require('../services/orderValidation');

const router = express.Router();
const paymentMethods = new Set(['cod', 'razorpay', 'stripe']);

router.post('/quote', async (req, res, next) => {
  try {
    const items = normalizeItems(req.body?.items);
    const couponCode = normalizeCouponCode(req.body?.couponCode);
    res.json({ quote: await getCheckoutQuote(items, couponCode) });
  } catch (error) {
    next(error);
  }
});

router.post('/', requireAuth, async (req, res, next) => {
  let createdOrder;
  const paymentMethod = req.body?.paymentMethod || 'cod';
  try {
    if (!paymentMethods.has(paymentMethod)) {
      return res.status(400).json({ message: 'Choose a supported payment method.' });
    }
    if (!isConfigured(paymentMethod)) {
      return res.status(503).json({ message: `${paymentMethod} checkout is not configured yet.` });
    }

    const items = normalizeItems(req.body?.items);
    const shippingAddress = normalizeAddress(req.body?.shippingAddress);
    const couponCode = normalizeCouponCode(req.body?.couponCode);
    createdOrder = await createOrder({
      userId: req.user.id,
      items,
      shippingAddress,
      paymentMethod,
      couponCode
    });

    if (paymentMethod === 'cod') {
      return res.status(201).json({
        message: 'Order placed successfully.',
        orderId: createdOrder.orderId,
        totalAmount: createdOrder.totalAmount,
        subtotalAmount: createdOrder.subtotalAmount,
        shippingAmount: createdOrder.shippingAmount,
        discountAmount: createdOrder.discountAmount,
        couponCode: createdOrder.couponCode,
        paymentMethod,
        status: 'placed',
        paymentStatus: 'pending'
      });
    }

    const provider = await createProviderCheckout({
      method: paymentMethod,
      ...createdOrder
    });
    await saveProviderOrderId(createdOrder.orderId, provider.providerOrderId);
    res.status(201).json({
      orderId: createdOrder.orderId,
      totalAmount: createdOrder.totalAmount,
      subtotalAmount: createdOrder.subtotalAmount,
      shippingAmount: createdOrder.shippingAmount,
      discountAmount: createdOrder.discountAmount,
      couponCode: createdOrder.couponCode,
      paymentMethod,
      ...provider
    });
  } catch (error) {
    if (createdOrder && paymentMethod !== 'cod') {
      try {
        await cancelPendingOrder(createdOrder.orderId);
      } catch (cleanupError) {
        console.error(`Could not release inventory for order ${createdOrder.orderId}.`, cleanupError);
      }
    }
    next(error);
  }
});

router.get('/my', requireAuth, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT o.id, o.total_amount, o.subtotal_amount, o.shipping_amount, o.discount_amount,
              c.code AS coupon_code, o.status, o.payment_status, o.payment_method, o.created_at,
              o.shipping_full_name, o.shipping_city, o.shipping_state,
              i.id AS item_id, i.product_id, i.product_name, i.unit_price, i.quantity
       FROM orders o
       LEFT JOIN coupons c ON c.id = o.coupon_id
       LEFT JOIN order_items i ON i.order_id = o.id
       WHERE o.user_id = ?
       ORDER BY o.created_at DESC, o.id DESC, i.id`,
      [req.user.id]
    );
    const ordersById = new Map();
    for (const row of rows) {
      if (!ordersById.has(row.id)) {
        ordersById.set(row.id, {
          id: row.id,
          total_amount: row.total_amount,
          subtotal_amount: row.subtotal_amount,
          shipping_amount: row.shipping_amount,
          discount_amount: row.discount_amount,
          coupon_code: row.coupon_code,
          status: row.status,
          payment_status: row.payment_status,
          payment_method: row.payment_method,
          created_at: row.created_at,
          shipping_full_name: row.shipping_full_name,
          shipping_city: row.shipping_city,
          shipping_state: row.shipping_state,
          items: []
        });
      }
      if (row.item_id) {
        ordersById.get(row.id).items.push({
          product_id: row.product_id,
          product_name: row.product_name,
          unit_price: row.unit_price,
          quantity: row.quantity
        });
      }
    }
    res.json({ orders: [...ordersById.values()] });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isSafeInteger(orderId) || orderId < 1) {
      return res.status(400).json({ message: 'Invalid order id.' });
    }
    const order = await getOrderForUser(orderId, req.user.id);
    if (!order) return res.status(404).json({ message: 'Order not found.' });
    const [items] = await pool.execute(
      'SELECT product_id, product_name, unit_price, quantity FROM order_items WHERE order_id = ?',
      [order.id]
    );
    res.json({
      order: {
        id: order.id,
        total_amount: order.total_amount,
        subtotal_amount: order.subtotal_amount,
        shipping_amount: order.shipping_amount,
        discount_amount: order.discount_amount,
        coupon_code: order.coupon_code,
        status: order.status,
        payment_status: order.payment_status,
        payment_method: order.payment_method,
        items
      }
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
