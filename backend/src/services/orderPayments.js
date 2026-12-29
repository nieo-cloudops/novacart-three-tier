const pool = require('../config/db');

const RESERVATION_MINUTES = 40;

function createHttpError(message, status) {
  return Object.assign(new Error(message), { status });
}

async function releaseInventory(connection, orderId) {
  const [items] = await connection.execute(
    'SELECT product_id, quantity FROM order_items WHERE order_id = ?',
    [orderId]
  );
  for (const item of items) {
    await connection.execute(
      'UPDATE products SET stock = stock + ? WHERE id = ?',
      [item.quantity, item.product_id]
    );
  }
}

async function releaseCouponUsage(connection, orderId) {
  const [orders] = await connection.execute(
    'SELECT coupon_id FROM orders WHERE id = ?',
    [orderId]
  );
  if (orders[0]?.coupon_id) {
    await connection.execute(
      'UPDATE coupons SET used_count = GREATEST(used_count - 1, 0) WHERE id = ?',
      [orders[0].coupon_id]
    );
  }
}

async function readShippingFee(connection) {
  const [rows] = await connection.execute(
    'SELECT setting_value FROM store_settings WHERE setting_key = ?',
    ['shipping_fee']
  );
  const amount = Number(rows[0]?.setting_value);
  if (!Number.isFinite(amount) || amount < 0) {
    throw createHttpError('Store shipping fee is not configured correctly.', 500);
  }
  return Math.round(amount * 100);
}

async function readCoupon(connection, code, subtotalMinorUnits, lock = false) {
  if (!code) return null;
  const [rows] = await connection.execute(
    `SELECT id, code, discount_type, discount_value, minimum_subtotal, max_uses, used_count, is_active,
            (starts_at IS NULL OR starts_at <= UTC_TIMESTAMP()) AS started,
            (expires_at IS NULL OR expires_at > UTC_TIMESTAMP()) AS unexpired
     FROM coupons WHERE code = ? ${lock ? 'FOR UPDATE' : ''}`,
    [code]
  );
  const coupon = rows[0];
  if (!coupon || !coupon.is_active) {
    throw createHttpError('That coupon code is not available.', 400);
  }
  if (coupon.started !== 1 && coupon.started !== true) {
    throw createHttpError('That coupon is not active yet.', 400);
  }
  if (coupon.unexpired !== 1 && coupon.unexpired !== true) {
    throw createHttpError('That coupon has expired.', 400);
  }
  if (coupon.max_uses !== null && Number(coupon.used_count) >= Number(coupon.max_uses)) {
    throw createHttpError('That coupon has reached its usage limit.', 400);
  }
  const minimumMinorUnits = Math.round(Number(coupon.minimum_subtotal) * 100);
  if (subtotalMinorUnits < minimumMinorUnits) {
    throw createHttpError(
      `Add items worth ₹${(minimumMinorUnits / 100).toFixed(2)} to use this coupon.`,
      400
    );
  }
  return coupon;
}

function calculateAmounts(subtotalMinorUnits, shippingMinorUnits, coupon) {
  let discountMinorUnits = 0;
  if (coupon) {
    const discountValue = Number(coupon.discount_value);
    discountMinorUnits = coupon.discount_type === 'percent'
      ? Math.round(subtotalMinorUnits * discountValue / 100)
      : Math.round(discountValue * 100);
    discountMinorUnits = Math.min(subtotalMinorUnits, discountMinorUnits);
  }
  return {
    subtotalAmount: subtotalMinorUnits / 100,
    shippingAmount: shippingMinorUnits / 100,
    discountAmount: discountMinorUnits / 100,
    totalAmount: (subtotalMinorUnits + shippingMinorUnits - discountMinorUnits) / 100
  };
}

async function getCheckoutQuote(items, couponCode) {
  const ids = items.map((item) => item.productId);
  const placeholders = ids.map(() => '?').join(', ');
  const [products] = await pool.execute(
    `SELECT id, name, price, stock FROM products
     WHERE id IN (${placeholders}) AND is_active = TRUE`,
    ids
  );
  const productsById = new Map(products.map((product) => [Number(product.id), product]));
  let subtotalMinorUnits = 0;
  for (const item of items) {
    const product = productsById.get(item.productId);
    if (!product) throw createHttpError(`Product ${item.productId} is unavailable.`, 400);
    if (Number(product.stock) < item.quantity) {
      throw createHttpError(`Insufficient stock for ${product.name}.`, 409);
    }
    subtotalMinorUnits += Math.round(Number(product.price) * 100) * item.quantity;
  }
  const shippingMinorUnits = await readShippingFee(pool);
  const coupon = couponCode ? await readCoupon(pool, couponCode, subtotalMinorUnits) : null;
  return {
    ...calculateAmounts(subtotalMinorUnits, shippingMinorUnits, coupon),
    couponCode: coupon?.code || null
  };
}

async function createOrder({ userId, items, shippingAddress, paymentMethod, couponCode }) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const orderLines = [];
    let subtotalMinorUnits = 0;

    for (const item of items) {
      const [rows] = await connection.execute(
        'SELECT id, name, price, stock FROM products WHERE id = ? AND is_active = TRUE FOR UPDATE',
        [item.productId]
      );
      const product = rows[0];
      if (!product) throw createHttpError(`Product ${item.productId} is unavailable.`, 400);
      if (product.stock < item.quantity) {
        throw createHttpError(`Insufficient stock for ${product.name}.`, 409);
      }

      const unitPrice = Math.round(Number(product.price) * 100) / 100;
      subtotalMinorUnits += Math.round(unitPrice * 100) * item.quantity;
      orderLines.push({ id: product.id, name: product.name, quantity: item.quantity, unitPrice });
    }

    const shippingMinorUnits = await readShippingFee(connection);
    const coupon = couponCode
      ? await readCoupon(connection, couponCode, subtotalMinorUnits, true)
      : null;
    const amounts = calculateAmounts(subtotalMinorUnits, shippingMinorUnits, coupon);
    if (coupon) {
      const [couponResult] = await connection.execute(
        `UPDATE coupons SET used_count = used_count + 1
         WHERE id = ? AND (max_uses IS NULL OR used_count < max_uses)`,
        [coupon.id]
      );
      if (couponResult.affectedRows !== 1) {
        throw createHttpError('That coupon has reached its usage limit.', 400);
      }
    }
    const isOnlinePayment = paymentMethod !== 'cod';
    const [orderResult] = await connection.execute(
      `INSERT INTO orders
       (user_id, total_amount, subtotal_amount, shipping_amount, discount_amount, coupon_id,
        status, payment_method, payment_expires_at,
        shipping_full_name, shipping_phone, shipping_line1, shipping_city,
        shipping_state, shipping_postal_code, shipping_country)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${isOnlinePayment ? `DATE_ADD(UTC_TIMESTAMP(), INTERVAL ${RESERVATION_MINUTES} MINUTE)` : 'NULL'},
               ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        amounts.totalAmount,
        amounts.subtotalAmount,
        amounts.shippingAmount,
        amounts.discountAmount,
        coupon?.id || null,
        isOnlinePayment ? 'pending_payment' : 'placed',
        paymentMethod,
        shippingAddress.fullName,
        shippingAddress.phone,
        shippingAddress.line1,
        shippingAddress.city,
        shippingAddress.state,
        shippingAddress.postalCode,
        shippingAddress.country
      ]
    );

    for (const line of orderLines) {
      const [stockResult] = await connection.execute(
        'UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?',
        [line.quantity, line.id, line.quantity]
      );
      if (stockResult.affectedRows !== 1) {
        throw createHttpError(`Insufficient stock for ${line.name}.`, 409);
      }
      await connection.execute(
        `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity)
         VALUES (?, ?, ?, ?, ?)`,
        [orderResult.insertId, line.id, line.name, line.unitPrice, line.quantity]
      );
    }

    await connection.commit();
    return {
      orderId: orderResult.insertId,
      ...amounts,
      couponCode: coupon?.code || null,
      items: orderLines
    };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function saveProviderOrderId(orderId, providerOrderId) {
  const [result] = await pool.execute(
    `UPDATE orders SET payment_provider_order_id = ?
     WHERE id = ? AND status = 'pending_payment' AND payment_status = 'pending'`,
    [providerOrderId, orderId]
  );
  if (result.affectedRows !== 1) {
    throw createHttpError('Could not link the payment provider order.', 500);
  }
}

async function getOrderForUser(orderId, userId) {
  const [orders] = await pool.execute(
    `SELECT o.id, o.user_id, o.total_amount, o.subtotal_amount, o.shipping_amount,
            o.discount_amount, c.code AS coupon_code, o.status, o.payment_status, o.payment_method,
            o.payment_provider_order_id, o.payment_expires_at, o.created_at
     FROM orders o LEFT JOIN coupons c ON c.id = o.coupon_id
     WHERE o.id = ? AND o.user_id = ?`,
    [orderId, userId]
  );
  return orders[0] || null;
}

async function markPaymentPaid({ orderId, providerOrderId, paymentId, userId }) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const params = userId === undefined
      ? [orderId, providerOrderId]
      : [orderId, providerOrderId, userId];
    const userClause = userId === undefined ? '' : ' AND user_id = ?';
    const [orders] = await connection.execute(
      `SELECT id, status, payment_status
       FROM orders
       WHERE id = ? AND payment_provider_order_id = ?${userClause}
       FOR UPDATE`,
      params
    );
    const order = orders[0];
    if (!order) throw createHttpError('Payment order was not found.', 404);
    if (order.payment_status === 'paid') {
      await connection.commit();
      return { orderId: order.id, paymentStatus: 'paid' };
    }
    if (order.status !== 'pending_payment') {
      throw createHttpError('This order is no longer awaiting payment.', 409);
    }

    await connection.execute(
      `UPDATE orders
       SET status = 'placed', payment_status = 'paid',
           payment_provider_payment_id = ?, payment_expires_at = NULL
       WHERE id = ?`,
      [paymentId, order.id]
    );
    await connection.commit();
    return { orderId: order.id, paymentStatus: 'paid' };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function cancelPendingOrder(orderId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      `SELECT id FROM orders WHERE id = ? AND status = 'pending_payment' FOR UPDATE`,
      [orderId]
    );
    if (!orders[0]) {
      await connection.commit();
      return false;
    }

    await releaseInventory(connection, orderId);
    await releaseCouponUsage(connection, orderId);
    await connection.execute(
      `UPDATE orders
       SET status = 'cancelled', payment_status = 'failed', payment_expires_at = NULL
       WHERE id = ?`,
      [orderId]
    );
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function processProviderEvent({ provider, eventId, eventType, providerOrderId, paymentId, outcome }) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    let order = null;
    if (providerOrderId) {
      const [orders] = await connection.execute(
        `SELECT id, status, payment_status FROM orders
         WHERE payment_method = ? AND payment_provider_order_id = ? FOR UPDATE`,
        [provider, providerOrderId]
      );
      order = orders[0] || null;
    }

    try {
      await connection.execute(
        `INSERT INTO payment_events (provider, provider_event_id, order_id, event_type)
         VALUES (?, ?, ?, ?)`,
        [provider, eventId, order ? order.id : null, eventType]
      );
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      await connection.commit();
      return { duplicate: true };
    }

    if (order && order.status === 'pending_payment') {
      if (outcome === 'paid') {
        await connection.execute(
          `UPDATE orders
           SET status = 'placed', payment_status = 'paid',
               payment_provider_payment_id = ?, payment_expires_at = NULL
           WHERE id = ?`,
          [paymentId || null, order.id]
        );
      } else if (outcome === 'failed') {
        await releaseInventory(connection, order.id);
        await releaseCouponUsage(connection, order.id);
        await connection.execute(
          `UPDATE orders
           SET status = 'cancelled', payment_status = 'failed', payment_expires_at = NULL
           WHERE id = ?`,
          [order.id]
        );
      }
    }

    await connection.commit();
    return { duplicate: false };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function expirePendingOrders() {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      `SELECT id FROM orders
       WHERE status = 'pending_payment'
         AND payment_expires_at <= UTC_TIMESTAMP()
       ORDER BY payment_expires_at
       LIMIT 100
       FOR UPDATE`
    );
    for (const order of orders) {
      await releaseInventory(connection, order.id);
      await releaseCouponUsage(connection, order.id);
      await connection.execute(
        `UPDATE orders
         SET status = 'cancelled', payment_status = 'failed', payment_expires_at = NULL
         WHERE id = ?`,
        [order.id]
      );
    }
    await connection.commit();
    return orders.length;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function cancelPlacedCodOrder(orderId) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [orders] = await connection.execute(
      `SELECT id, payment_method, payment_status
       FROM orders WHERE id = ? AND status = 'placed' FOR UPDATE`,
      [orderId]
    );
    const order = orders[0];
    if (!order) throw createHttpError('Only placed orders can be cancelled.', 409);
    if (order.payment_method !== 'cod' || order.payment_status === 'paid') {
      throw createHttpError('Paid or online orders require a refund review before cancellation.', 409);
    }
    await releaseInventory(connection, orderId);
    await releaseCouponUsage(connection, orderId);
    await connection.execute(
      `UPDATE orders SET status = 'cancelled', payment_status = 'failed' WHERE id = ?`,
      [orderId]
    );
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  calculateAmounts,
  cancelPlacedCodOrder,
  cancelPendingOrder,
  createOrder,
  expirePendingOrders,
  getCheckoutQuote,
  getOrderForUser,
  markPaymentPaid,
  processProviderEvent,
  saveProviderOrderId
};
