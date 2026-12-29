require('dotenv').config();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const pool = require('./config/db');
const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const orderRoutes = require('./routes/orders');
const paymentsRoutes = require('./routes/payments');
const addressesRoutes = require('./routes/addresses');
const couponsRoutes = require('./routes/coupons');
const adminRoutes = require('./routes/admin');
const { expirePendingOrders } = require('./services/orderPayments');

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 24) {
  throw new Error('JWT_SECRET must be set to a random value of at least 24 characters.');
}

const app = express();
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN || 'http://localhost:5173'
}));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false }));

app.post('/api/payments/stripe/webhook', express.raw({ type: 'application/json' }), paymentsRoutes.stripeWebhook);
app.post('/api/payments/razorpay/webhook', express.raw({ type: 'application/json' }), paymentsRoutes.razorpayWebhook);
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (error) {
    console.error('Health check database query failed.', error);
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/addresses', addressesRoutes);
app.use('/api/coupons', couponsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/payments', paymentsRoutes.router);

app.use((req, res) => res.status(404).json({ message: 'Route not found.' }));
app.use((error, req, res, next) => {
  console.error(error);
  res.status(error.status || 500).json({
    message: error.status ? error.message : 'Internal server error.'
  });
});

const port = Number(process.env.PORT || 5000);
app.listen(port, () => {
  console.log(`NovaCart API listening on port ${port}`);
  const expireOrders = () => expirePendingOrders().catch((error) => {
    console.error('Could not expire pending payment orders.', error);
  });
  expireOrders();
  setInterval(expireOrders, 60 * 1000).unref();
});
