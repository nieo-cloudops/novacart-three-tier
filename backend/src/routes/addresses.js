const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { normalizeAddress } = require('../services/orderValidation');

const router = express.Router();
router.use(requireAuth);

function normalizeLabel(label) {
  const value = typeof label === 'string' ? label.trim() : 'Home';
  if (!value || value.length > 80) {
    throw Object.assign(new Error('Address label must be between 1 and 80 characters.'), { status: 400 });
  }
  return value;
}

function parseId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw Object.assign(new Error('Invalid address id.'), { status: 400 });
  }
  return id;
}

async function listAddresses(userId) {
  const [rows] = await pool.execute(
    `SELECT id, label, full_name, phone, line1, city, state, postal_code,
            country, is_default, created_at, updated_at
     FROM addresses WHERE user_id = ? ORDER BY is_default DESC, updated_at DESC, id DESC`,
    [userId]
  );
  return rows;
}

router.get('/', async (req, res, next) => {
  try {
    res.json({ addresses: await listAddresses(req.user.id) });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  let connection;
  try {
    connection = await pool.getConnection();
    const address = normalizeAddress(req.body);
    const label = normalizeLabel(req.body?.label);
    const connectionDefault = req.body?.isDefault === true;
    await connection.beginTransaction();
    await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    const [existing] = await connection.execute(
      'SELECT id FROM addresses WHERE user_id = ? FOR UPDATE',
      [req.user.id]
    );
    if (existing.length >= 20) {
      throw Object.assign(new Error('You can save up to 20 addresses.'), { status: 409 });
    }
    const isDefault = connectionDefault || existing.length === 0;
    if (isDefault) {
      await connection.execute('UPDATE addresses SET is_default = FALSE WHERE user_id = ?', [req.user.id]);
    }
    await connection.execute(
      `INSERT INTO addresses
       (user_id, label, full_name, phone, line1, city, state, postal_code, country, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id, label, address.fullName, address.phone, address.line1,
        address.city, address.state, address.postalCode, address.country, isDefault
      ]
    );
    await connection.commit();
    res.status(201).json({ addresses: await listAddresses(req.user.id) });
  } catch (error) {
    if (connection) await connection.rollback();
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

router.put('/:id', async (req, res, next) => {
  let connection;
  try {
    connection = await pool.getConnection();
    const addressId = parseId(req.params.id);
    const address = normalizeAddress(req.body);
    const label = normalizeLabel(req.body?.label);
    const isDefault = req.body?.isDefault === true;
    await connection.beginTransaction();
    await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    const [rows] = await connection.execute(
      'SELECT id, is_default FROM addresses WHERE id = ? AND user_id = ? FOR UPDATE',
      [addressId, req.user.id]
    );
    if (!rows[0]) {
      throw Object.assign(new Error('Address not found.'), { status: 404 });
    }
    if (isDefault) {
      await connection.execute(
        'UPDATE addresses SET is_default = FALSE WHERE user_id = ? AND id <> ?',
        [req.user.id, addressId]
      );
    }
    await connection.execute(
      `UPDATE addresses
       SET label = ?, full_name = ?, phone = ?, line1 = ?, city = ?, state = ?,
           postal_code = ?, country = ?, is_default = ?
       WHERE id = ? AND user_id = ?`,
      [
        label, address.fullName, address.phone, address.line1, address.city,
        address.state, address.postalCode, address.country, isDefault, addressId, req.user.id
      ]
    );
    if (!isDefault && rows[0].is_default) {
      const [nextDefault] = await connection.execute(
        `SELECT id FROM addresses WHERE user_id = ? AND id <> ?
         ORDER BY updated_at DESC, id DESC LIMIT 1`,
        [req.user.id, addressId]
      );
      if (nextDefault[0]) {
        await connection.execute('UPDATE addresses SET is_default = TRUE WHERE id = ?', [nextDefault[0].id]);
      }
    }
    await connection.commit();
    res.json({ addresses: await listAddresses(req.user.id) });
  } catch (error) {
    if (connection) await connection.rollback();
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

router.delete('/:id', async (req, res, next) => {
  let connection;
  try {
    connection = await pool.getConnection();
    const addressId = parseId(req.params.id);
    await connection.beginTransaction();
    await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [req.user.id]);
    const [rows] = await connection.execute(
      'SELECT id, is_default FROM addresses WHERE id = ? AND user_id = ? FOR UPDATE',
      [addressId, req.user.id]
    );
    if (!rows[0]) {
      throw Object.assign(new Error('Address not found.'), { status: 404 });
    }
    await connection.execute('DELETE FROM addresses WHERE id = ? AND user_id = ?', [addressId, req.user.id]);
    if (rows[0].is_default) {
      const [nextDefault] = await connection.execute(
        `SELECT id FROM addresses WHERE user_id = ?
         ORDER BY updated_at DESC, id DESC LIMIT 1`,
        [req.user.id]
      );
      if (nextDefault[0]) {
        await connection.execute('UPDATE addresses SET is_default = TRUE WHERE id = ?', [nextDefault[0].id]);
      }
    }
    await connection.commit();
    res.json({ addresses: await listAddresses(req.user.id) });
  } catch (error) {
    if (connection) await connection.rollback();
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;
