const express = require('express');
const pool = require('../config/db');
const { requireAdmin, requireAuth } = require('../middleware/auth');
const { cancelPlacedCodOrder } = require('../services/orderPayments');

const router = express.Router();
router.use(requireAuth, requireAdmin);

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function parseId(value, label) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw httpError(`Invalid ${label} id.`, 400);
  return id;
}

function validateProduct(body, partial = false) {
  const values = {};
  const supplied = (key) => Object.prototype.hasOwnProperty.call(body || {}, key);
  if (!partial || supplied('name')) {
    values.name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (values.name.length < 2 || values.name.length > 180) throw httpError('Product name must be 2–180 characters.', 400);
  }
  if (!partial || supplied('description')) {
    values.description = typeof body?.description === 'string' ? body.description.trim() : '';
    if (values.description.length > 10000) throw httpError('Product description is too long.', 400);
  }
  if (!partial || supplied('category')) {
    values.category = typeof body?.category === 'string' ? body.category.trim() : '';
    if (!values.category || values.category.length > 100) throw httpError('Enter a product category (up to 100 characters).', 400);
  }
  if (!partial || supplied('price')) {
    values.price = Number(body?.price);
    if (!Number.isFinite(values.price) || values.price < 0 || values.price > 99999999.99) throw httpError('Enter a valid product price.', 400);
  }
  if (!partial || supplied('stock')) {
    values.stock = Number(body?.stock);
    if (!Number.isSafeInteger(values.stock) || values.stock < 0 || values.stock > 4294967295) throw httpError('Enter a valid stock quantity.', 400);
  }
  if (!partial || supplied('imageUrl')) {
    values.image_url = typeof body?.imageUrl === 'string' ? body.imageUrl.trim() : '';
    if (values.image_url.length > 500) throw httpError('Product image URL is too long.', 400);
    if (values.image_url) {
      let parsed;
      try {
        parsed = new URL(values.image_url);
      } catch {
        throw httpError('Enter a valid product image URL.', 400);
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) throw httpError('Product image URL must use HTTP or HTTPS.', 400);
    }
  }
  if (supplied('isActive')) {
    if (typeof body.isActive !== 'boolean') throw httpError('Product active status must be true or false.', 400);
    values.is_active = body.isActive;
  } else if (!partial) {
    values.is_active = true;
  }
  return values;
}

function validateCoupon(body) {
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  const discountType = body?.discountType;
  const discountValue = Number(body?.discountValue);
  const minimumSubtotal = Number(body?.minimumSubtotal ?? 0);
  const maxUses = body?.maxUses === '' || body?.maxUses === null || body?.maxUses === undefined
    ? null
    : Number(body.maxUses);
  const normalizeDate = (value) => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) {
      throw httpError('Coupon dates must be valid date/time values.', 400);
    }
    return new Date(value).toISOString().slice(0, 19).replace('T', ' ');
  };
  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) throw httpError('Coupon code must be 3–40 letters, numbers, underscores, or hyphens.', 400);
  if (!['percent', 'fixed'].includes(discountType) || !Number.isFinite(discountValue) ||
      discountValue <= 0 || discountValue > 99999999.99 ||
      (discountType === 'percent' && discountValue > 100)) {
    throw httpError('Enter a valid coupon discount.', 400);
  }
  if (!Number.isFinite(minimumSubtotal) || minimumSubtotal < 0 || minimumSubtotal > 99999999.99) {
    throw httpError('Enter a valid minimum subtotal.', 400);
  }
  if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses < 1)) {
    throw httpError('Maximum uses must be a positive whole number or unlimited.', 400);
  }
  const startsAt = normalizeDate(body?.startsAt);
  const expiresAt = normalizeDate(body?.expiresAt);
  if (startsAt && expiresAt && new Date(expiresAt) <= new Date(startsAt)) {
    throw httpError('Coupon expiry must be after its start date.', 400);
  }
  return { code, discountType, discountValue, minimumSubtotal, maxUses, startsAt, expiresAt };
}

router.get('/dashboard', async (req, res, next) => {
  try {
    const [[products]] = await pool.execute(
      'SELECT COUNT(*) AS total, SUM(stock <= 5 AND is_active = TRUE) AS low_stock FROM products'
    );
    const [[orders]] = await pool.execute(
      `SELECT COUNT(*) AS total,
              SUM(status IN ('placed','processing')) AS open_orders,
              COALESCE(SUM(CASE WHEN payment_status = 'paid' THEN total_amount ELSE 0 END), 0) AS paid_revenue
       FROM orders`
    );
    const [[customers]] = await pool.execute(
      `SELECT COUNT(*) AS total FROM users WHERE role = 'customer'`
    );
    const [recentOrders] = await pool.execute(
      `SELECT o.id, o.total_amount, o.status, o.payment_status, o.payment_method,
              o.created_at, u.name AS customer_name
       FROM orders o JOIN users u ON u.id = o.user_id
       ORDER BY o.created_at DESC, o.id DESC LIMIT 8`
    );
    res.json({
      summary: {
        productCount: Number(products.total),
        lowStockCount: Number(products.low_stock || 0),
        orderCount: Number(orders.total),
        openOrderCount: Number(orders.open_orders || 0),
        paidRevenue: Number(orders.paid_revenue),
        customerCount: Number(customers.total)
      },
      recentOrders
    });
  } catch (error) {
    next(error);
  }
});

router.get('/products', async (req, res, next) => {
  try {
    const [products] = await pool.execute(
      `SELECT p.id, p.name, p.description, p.category, p.price, p.image_url, p.stock, p.is_active,
              COALESCE(r.review_count, 0) AS review_count
       FROM products p
       LEFT JOIN (
         SELECT product_id, COUNT(*) AS review_count FROM product_reviews GROUP BY product_id
       ) r ON r.product_id = p.id
       ORDER BY p.id DESC`
    );
    res.json({ products });
  } catch (error) {
    next(error);
  }
});

router.post('/products', async (req, res, next) => {
  try {
    const product = validateProduct(req.body);
    const [result] = await pool.execute(
      `INSERT INTO products (name, description, category, price, image_url, stock, is_active)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [product.name, product.description, product.category, product.price, product.image_url, product.stock, product.is_active]
    );
    res.status(201).json({ product: { id: result.insertId, ...product } });
  } catch (error) {
    next(error);
  }
});

router.patch('/products/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id, 'product');
    const product = validateProduct(req.body, true);
    const fields = Object.keys(product);
    if (!fields.length) return res.status(400).json({ message: 'Provide at least one product field to update.' });
    const [result] = await pool.execute(
      `UPDATE products SET ${fields.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`,
      [...fields.map((field) => product[field]), id]
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'Product not found.' });
    const [rows] = await pool.execute(
      `SELECT id, name, description, category, price, image_url, stock, is_active
       FROM products WHERE id = ?`,
      [id]
    );
    res.json({ product: rows[0] });
  } catch (error) {
    next(error);
  }
});

router.get('/orders', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const statuses = new Set(['pending_payment', 'placed', 'processing', 'shipped', 'delivered', 'cancelled']);
    if (status && !statuses.has(status)) return res.status(400).json({ message: 'Unsupported order status filter.' });
    const filterSql = status ? 'WHERE o.status = ?' : '';
    const [rows] = await pool.execute(
      `SELECT o.id, o.total_amount, o.subtotal_amount, o.shipping_amount, o.discount_amount,
              o.status, o.payment_status, o.payment_method, o.created_at,
              o.shipping_full_name, o.shipping_city, o.shipping_state,
              u.name AS customer_name, u.email AS customer_email,
              i.product_id, i.product_name, i.unit_price, i.quantity
       FROM orders o JOIN users u ON u.id = o.user_id
       LEFT JOIN order_items i ON i.order_id = o.id
       ${filterSql}
       ORDER BY o.created_at DESC, o.id DESC, i.id LIMIT 500`,
      status ? [status] : []
    );
    const orders = new Map();
    for (const row of rows) {
      if (!orders.has(row.id)) {
        orders.set(row.id, {
          id: row.id,
          total_amount: row.total_amount,
          subtotal_amount: row.subtotal_amount,
          shipping_amount: row.shipping_amount,
          discount_amount: row.discount_amount,
          status: row.status,
          payment_status: row.payment_status,
          payment_method: row.payment_method,
          created_at: row.created_at,
          shipping_full_name: row.shipping_full_name,
          shipping_city: row.shipping_city,
          shipping_state: row.shipping_state,
          customer_name: row.customer_name,
          customer_email: row.customer_email,
          items: []
        });
      }
      if (row.product_id) {
        orders.get(row.id).items.push({
          product_id: row.product_id,
          product_name: row.product_name,
          unit_price: row.unit_price,
          quantity: row.quantity
        });
      }
    }
    res.json({ orders: [...orders.values()] });
  } catch (error) {
    next(error);
  }
});

router.patch('/orders/:id/status', async (req, res, next) => {
  try {
    const id = parseId(req.params.id, 'order');
    const status = req.body?.status;
    if (status === 'cancelled') {
      await cancelPlacedCodOrder(id);
      return res.json({ message: 'Order cancelled and reserved stock released.' });
    }
    const transitions = new Map([
      ['processing', 'placed'],
      ['shipped', 'processing'],
      ['delivered', 'shipped']
    ]);
    if (!transitions.has(status)) return res.status(400).json({ message: 'Unsupported order status transition.' });
    const previousStatus = transitions.get(status);
    const [result] = await pool.execute(
      'UPDATE orders SET status = ? WHERE id = ? AND status = ?',
      [status, id, previousStatus]
    );
    if (!result.affectedRows) throw httpError('Order was not found or is not in the required previous status.', 409);
    res.json({ message: `Order marked ${status}.` });
  } catch (error) {
    next(error);
  }
});

router.get('/coupons', async (req, res, next) => {
  try {
    const [coupons] = await pool.execute(
      `SELECT id, code, discount_type, discount_value, minimum_subtotal, max_uses,
              used_count, starts_at, expires_at, is_active, created_at
       FROM coupons ORDER BY created_at DESC, id DESC`
    );
    res.json({ coupons });
  } catch (error) {
    next(error);
  }
});

router.post('/coupons', async (req, res, next) => {
  try {
    const coupon = validateCoupon(req.body);
    const [result] = await pool.execute(
      `INSERT INTO coupons
       (code, discount_type, discount_value, minimum_subtotal, max_uses, starts_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        coupon.code, coupon.discountType, coupon.discountValue, coupon.minimumSubtotal,
        coupon.maxUses, coupon.startsAt, coupon.expiresAt
      ]
    );
    res.status(201).json({ id: result.insertId, ...coupon, isActive: true, usedCount: 0 });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ message: 'That coupon code already exists.' });
    next(error);
  }
});

router.patch('/coupons/:id', async (req, res, next) => {
  try {
    const id = parseId(req.params.id, 'coupon');
    if (typeof req.body?.isActive !== 'boolean') {
      return res.status(400).json({ message: 'Coupon active status must be true or false.' });
    }
    const [result] = await pool.execute('UPDATE coupons SET is_active = ? WHERE id = ?', [req.body.isActive, id]);
    if (!result.affectedRows) return res.status(404).json({ message: 'Coupon not found.' });
    res.json({ message: 'Coupon status updated.' });
  } catch (error) {
    next(error);
  }
});

router.get('/reviews', async (req, res, next) => {
  try {
    const [reviews] = await pool.execute(
      `SELECT r.id, r.rating, r.title, r.body, r.is_visible, r.created_at,
              p.id AS product_id, p.name AS product_name, u.name AS customer_name
       FROM product_reviews r
       JOIN products p ON p.id = r.product_id
       JOIN users u ON u.id = r.user_id
       ORDER BY r.created_at DESC, r.id DESC LIMIT 200`
    );
    res.json({ reviews });
  } catch (error) {
    next(error);
  }
});

router.patch('/reviews/:id/visibility', async (req, res, next) => {
  try {
    const id = parseId(req.params.id, 'review');
    if (typeof req.body?.isVisible !== 'boolean') {
      return res.status(400).json({ message: 'Review visibility must be true or false.' });
    }
    const [result] = await pool.execute(
      'UPDATE product_reviews SET is_visible = ? WHERE id = ?',
      [req.body.isVisible, id]
    );
    if (!result.affectedRows) return res.status(404).json({ message: 'Review not found.' });
    res.json({ message: 'Review visibility updated.' });
  } catch (error) {
    next(error);
  }
});

router.get('/settings', async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT setting_value FROM store_settings WHERE setting_key = ?',
      ['shipping_fee']
    );
    if (!rows[0]) throw httpError('Store shipping fee is not configured.', 500);
    res.json({ shippingFee: Number(rows[0].setting_value) });
  } catch (error) {
    next(error);
  }
});

router.put('/settings/shipping', async (req, res, next) => {
  try {
    const shippingFee = Number(req.body?.shippingFee);
    if (!Number.isFinite(shippingFee) || shippingFee < 0 || shippingFee > 999999.99) {
      return res.status(400).json({ message: 'Enter a valid shipping fee.' });
    }
    const normalized = Math.round(shippingFee * 100) / 100;
    await pool.execute(
      `INSERT INTO store_settings (setting_key, setting_value) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      ['shipping_fee', normalized.toFixed(2)]
    );
    res.json({ shippingFee: normalized });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
