const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
const reviewSummary = `LEFT JOIN (
  SELECT product_id, AVG(rating) AS rating_average, COUNT(*) AS review_count
  FROM product_reviews WHERE is_visible = TRUE GROUP BY product_id
) review_summary ON review_summary.product_id = products.id`;

router.get('/', async (req, res, next) => {
  try {
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim();
    const sort = String(req.query.sort || 'newest');
    const page = Number(req.query.page || 1);
    const limit = Number(req.query.limit || 12);
    const sortColumns = {
      newest: 'id DESC',
      'price-asc': 'price ASC, id DESC',
      'price-desc': 'price DESC, id DESC',
      'name-asc': 'name ASC, id DESC'
    };
    if (!sortColumns[sort]) return res.status(400).json({ message: 'Unsupported product sort order.' });
    if (!Number.isSafeInteger(page) || page < 1 ||
        !Number.isSafeInteger(limit) || limit < 1 || limit > 48) {
      return res.status(400).json({ message: 'Page must be positive and limit must be between 1 and 48.' });
    }

    const filters = ['is_active = TRUE'];
    const params = [];

    if (search) {
      filters.push('(name LIKE ? OR description LIKE ?)');
      params.push(`%${search}%`, `%${search}%`);
    }
    if (category) {
      filters.push('category = ?');
      params.push(category);
    }
    const where = filters.join(' AND ');
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM products WHERE ${where}`,
      params
    );
    const offset = (page - 1) * limit;
    const [products] = await pool.execute(
      `SELECT products.id, name, description, category, price, image_url, stock,
              COALESCE(review_summary.rating_average, 0) AS rating_average,
              COALESCE(review_summary.review_count, 0) AS review_count
       FROM products ${reviewSummary} WHERE ${where}
       ORDER BY ${sortColumns[sort]} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );
    const total = Number(countRows[0].total);
    res.json({
      products,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) {
    next(error);
  }
});

router.get('/categories', async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT DISTINCT category FROM products WHERE is_active = TRUE ORDER BY category'
    );
    res.json({ categories: rows.map((row) => row.category) });
  } catch (error) {
    next(error);
  }
});

router.get('/:id/reviews', async (req, res, next) => {
  try {
    const productId = Number(req.params.id);
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return res.status(400).json({ message: 'Invalid product id.' });
    }
    const [productRows] = await pool.execute(
      'SELECT id FROM products WHERE id = ? AND is_active = TRUE',
      [productId]
    );
    if (!productRows[0]) return res.status(404).json({ message: 'Product not found.' });
    const [reviews] = await pool.execute(
      `SELECT r.id, r.rating, r.title, r.body, r.created_at, r.updated_at, u.name AS customer_name
       FROM product_reviews r JOIN users u ON u.id = r.user_id
       WHERE r.product_id = ? AND r.is_visible = TRUE
       ORDER BY r.created_at DESC, r.id DESC LIMIT 50`,
      [productId]
    );
    res.json({ reviews });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/reviews', requireAuth, async (req, res, next) => {
  try {
    const productId = Number(req.params.id);
    const rating = Number(req.body?.rating);
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return res.status(400).json({ message: 'Invalid product id.' });
    }
    if (!Number.isSafeInteger(rating) || rating < 1 || rating > 5 ||
        title.length < 2 || title.length > 120 || body.length < 10 || body.length > 2000) {
      return res.status(400).json({ message: 'Add a 1–5 star rating, a short title, and a review of 10–2000 characters.' });
    }
    const [products] = await pool.execute(
      'SELECT id FROM products WHERE id = ? AND is_active = TRUE',
      [productId]
    );
    if (!products[0]) return res.status(404).json({ message: 'Product not found.' });
    await pool.execute(
      `INSERT INTO product_reviews (product_id, user_id, rating, title, body)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE rating = VALUES(rating), title = VALUES(title),
                               body = VALUES(body)`,
      [productId, req.user.id, rating, title, body]
    );
    const [reviews] = await pool.execute(
      `SELECT r.id, r.rating, r.title, r.body, r.created_at, r.updated_at, u.name AS customer_name
       FROM product_reviews r JOIN users u ON u.id = r.user_id
       WHERE r.product_id = ? AND r.user_id = ?`,
      [productId, req.user.id]
    );
    res.status(201).json({ review: reviews[0] });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const productId = Number(req.params.id);
    if (!Number.isSafeInteger(productId) || productId < 1) {
      return res.status(400).json({ message: 'Invalid product id.' });
    }
    const [rows] = await pool.execute(
      `SELECT products.id, name, description, category, price, image_url, stock,
              COALESCE(review_summary.rating_average, 0) AS rating_average,
              COALESCE(review_summary.review_count, 0) AS review_count
       FROM products ${reviewSummary} WHERE products.id = ? AND is_active = TRUE`,
      [productId]
    );
    if (!rows[0]) return res.status(404).json({ message: 'Product not found.' });
    res.json({ product: rows[0] });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
