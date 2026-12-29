const express = require('express');
const { normalizeCouponCode, normalizeItems } = require('../services/orderValidation');
const { getCheckoutQuote } = require('../services/orderPayments');

const router = express.Router();

router.post('/validate', async (req, res, next) => {
  try {
    const items = normalizeItems(req.body?.items);
    const couponCode = normalizeCouponCode(req.body?.couponCode);
    if (!couponCode) {
      return res.status(400).json({ message: 'Enter a coupon code.' });
    }
    const quote = await getCheckoutQuote(items, couponCode);
    res.json({ quote });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
