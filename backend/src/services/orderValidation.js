function createHttpError(message, status) {
  return Object.assign(new Error(message), { status });
}

const addressLimits = {
  fullName: 120,
  phone: 30,
  line1: 255,
  city: 100,
  state: 100,
  postalCode: 20,
  country: 100
};

function normalizeItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
    throw createHttpError('Please provide between 1 and 50 cart items.', 400);
  }
  const quantities = new Map();
  for (const item of items) {
    const productId = Number(item?.productId);
    const quantity = Number(item?.quantity);
    if (!Number.isSafeInteger(productId) || productId < 1 ||
        !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 20) {
      throw createHttpError('Each item must have a valid productId and quantity (1–20).', 400);
    }
    const nextQuantity = (quantities.get(productId) || 0) + quantity;
    if (nextQuantity > 20) {
      throw createHttpError('A product quantity cannot exceed 20.', 400);
    }
    quantities.set(productId, nextQuantity);
  }
  return [...quantities.entries()]
    .sort(([leftId], [rightId]) => leftId - rightId)
    .map(([productId, quantity]) => ({ productId, quantity }));
}

function normalizeAddress(address) {
  if (!address || typeof address !== 'object' || Array.isArray(address)) {
    throw createHttpError('A valid shipping address is required.', 400);
  }
  const normalized = {};
  for (const [field, maxLength] of Object.entries(addressLimits)) {
    const value = typeof address[field] === 'string' ? address[field].trim() : '';
    if (!value || value.length > maxLength) {
      throw createHttpError(`Please provide a valid ${field} (up to ${maxLength} characters).`, 400);
    }
    normalized[field] = value;
  }
  if (!/^[+()\d .-]{7,30}$/.test(normalized.phone)) {
    throw createHttpError('Please provide a valid phone number.', 400);
  }
  return normalized;
}

function normalizeCouponCode(code) {
  if (code === undefined || code === null || code === '') return null;
  if (typeof code !== 'string' || !/^[a-z0-9_-]{3,40}$/i.test(code.trim())) {
    throw createHttpError('Enter a valid coupon code.', 400);
  }
  return code.trim().toUpperCase();
}

module.exports = { normalizeAddress, normalizeCouponCode, normalizeItems };
