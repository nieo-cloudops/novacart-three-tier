import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import api from './api';

const StoreContext = createContext(null);

function readSavedProducts(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(saved) ? saved.filter((product) => product && product.id) : [];
  } catch {
    return [];
  }
}

export function StoreProvider({ children }) {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem('novacart_user') || 'null'); }
    catch { return null; }
  });
  const [authLoading, setAuthLoading] = useState(() => Boolean(localStorage.getItem('novacart_token')));
  const [notice, setNotice] = useState('');
  const [cart, setCart] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('novacart_cart') || '[]');
      return Array.isArray(saved) ? saved : [];
    }
    catch { return []; }
  });
  const [wishlist, setWishlist] = useState(() => readSavedProducts('novacart_wishlist'));
  const [recentlyViewed, setRecentlyViewed] = useState(() => readSavedProducts('novacart_recently_viewed'));

  useEffect(() => localStorage.setItem('novacart_cart', JSON.stringify(cart)), [cart]);
  useEffect(() => localStorage.setItem('novacart_wishlist', JSON.stringify(wishlist)), [wishlist]);
  useEffect(() => localStorage.setItem('novacart_recently_viewed', JSON.stringify(recentlyViewed)), [recentlyViewed]);

  useEffect(() => {
    if (!localStorage.getItem('novacart_token')) return;
    let active = true;
    api.get('/auth/me')
      .then(({ data }) => {
        if (active) {
          setUser(data.user);
          localStorage.setItem('novacart_user', JSON.stringify(data.user));
        }
      })
      .catch((error) => {
        if (active && error.response?.status === 401) {
          localStorage.removeItem('novacart_token');
          localStorage.removeItem('novacart_user');
          setUser(null);
        }
      })
      .finally(() => { if (active) setAuthLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3000);
    return () => clearTimeout(timer);
  }, [notice]);

  const login = (payload) => {
    localStorage.setItem('novacart_token', payload.token);
    localStorage.setItem('novacart_user', JSON.stringify(payload.user));
    setUser(payload.user);
    setAuthLoading(false);
  };

  const updateUser = (nextUser) => {
    localStorage.setItem('novacart_user', JSON.stringify(nextUser));
    setUser(nextUser);
  };

  const logout = () => {
    localStorage.removeItem('novacart_token');
    localStorage.removeItem('novacart_user');
    setUser(null);
  };

  const addToCart = (product) => {
    if (product.stock < 1) {
      setNotice(`${product.name} is currently out of stock.`);
      return;
    }
    const found = cart.find((item) => item.id === product.id);
    if (found) {
      if (found.quantity >= Math.min(product.stock, 20)) {
        setNotice(`Only ${Math.min(product.stock, 20)} available.`);
        return;
      }
      setCart((current) => current.map((item) => item.id === product.id
        ? { ...product, quantity: item.quantity + 1 }
        : item));
      setNotice(`${product.name} quantity updated.`);
      return;
    }
    setCart((current) => [...current, { ...product, quantity: 1 }]);
    setNotice(`${product.name} added to your cart.`);
  };

  const addItemsToCart = (items) => {
    const nextCart = [...cart];
    let added = 0;
    let skipped = 0;
    for (const { product, quantity } of items) {
      const requested = Number(quantity);
      const available = Math.min(Number(product.stock), 20);
      if (!Number.isSafeInteger(requested) || requested < 1 ||
          !Number.isFinite(available) || available < 1) {
        skipped += Math.max(1, requested || 0);
        continue;
      }

      const index = nextCart.findIndex((item) => item.id === product.id);
      const currentQuantity = index === -1 ? 0 : nextCart[index].quantity;
      const nextQuantity = Math.min(currentQuantity + requested, available);
      const quantityAdded = nextQuantity - currentQuantity;
      added += quantityAdded;
      skipped += requested - quantityAdded;
      if (quantityAdded < 1) continue;

      if (index === -1) nextCart.push({ ...product, quantity: nextQuantity });
      else nextCart[index] = { ...product, quantity: nextQuantity };
    }

    if (added > 0) setCart(nextCart);
    setNotice(skipped > 0
      ? `${added} item${added === 1 ? '' : 's'} added. Some items were unavailable or over the quantity limit.`
      : `${added} item${added === 1 ? '' : 's'} added to your cart.`);
    return { added, skipped };
  };

  const updateQuantity = (id, quantity) => {
    if (quantity < 1) return setCart((current) => current.filter((item) => item.id !== id));
    setCart((current) => current.flatMap((item) => {
      if (item.id !== id) return [item];
      const available = Math.min(Number(item.stock), 20);
      if (!Number.isFinite(available) || available < 1) return [];
      return [{ ...item, quantity: Math.min(Number(quantity), available) }];
    }));
  };

  const toggleWishlist = (product) => {
    const alreadySaved = wishlist.some((item) => item.id === product.id);
    setWishlist((current) => alreadySaved
      ? current.filter((item) => item.id !== product.id)
      : [product, ...current]);
    setNotice(alreadySaved ? `${product.name} removed from your wishlist.` : `${product.name} saved for later.`);
  };

  const recordProductView = (product) => {
    setRecentlyViewed((current) => {
      if (current[0]?.id === product.id) return current;
      return [product, ...current.filter((item) => item.id !== product.id)].slice(0, 4);
    });
  };

  const value = useMemo(() => ({
    user, authLoading, notice, setNotice, cart, wishlist, recentlyViewed,
    login, logout, updateUser, addToCart, addItemsToCart, updateQuantity, toggleWishlist, recordProductView,
    clearCart: () => setCart((current) => current.length ? [] : current),
    cartCount: cart.reduce((sum, item) => sum + item.quantity, 0),
    cartTotal: cart.reduce((sum, item) => sum + Number(item.price) * item.quantity, 0)
  }), [user, authLoading, notice, cart, wishlist, recentlyViewed]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const value = useContext(StoreContext);
  if (!value) throw new Error('useStore must be used inside StoreProvider');
  return value;
}
