const pool = require('../config/db');
const jwt = require('jsonwebtoken');

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ message: 'Authentication required.' });
  }

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ message: 'Invalid or expired token.' });
  }
}

async function requireAdmin(req, res, next) {
  try {
    const [rows] = await pool.execute('SELECT role FROM users WHERE id = ?', [req.user.id]);
    if (!rows[0]) return res.status(401).json({ message: 'User account no longer exists.' });
    if (rows[0].role !== 'admin') {
      return res.status(403).json({ message: 'Administrator access is required.' });
    }
    req.user.role = rows[0].role;
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { requireAdmin, requireAuth };
