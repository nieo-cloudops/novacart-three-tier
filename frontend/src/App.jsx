import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Heart, LogOut, Minus,
  PackageCheck, Plus, Search, ShoppingBag, ShoppingCart, Trash2, UserRound
} from 'lucide-react';
import api from './api';
import Account from './Account';
import AdminDashboard from './AdminDashboard';
import { launchRazorpayCheckout } from './payments';
import { useStore } from './store';

const money = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
}).format(Number(value) || 0);

function getSavedDeliveryAddress() {
  const emptyAddress = {
    fullName: '', phone: '', line1: '', city: '', state: '', postalCode: '', country: 'India'
  };
  try {
    const saved = JSON.parse(localStorage.getItem('novacart_saved_address') || 'null');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return emptyAddress;
    return Object.fromEntries(Object.keys(emptyAddress).map((field) => [
      field,
      typeof saved[field] === 'string' ? saved[field] : emptyAddress[field]
    ]));
  } catch {
    return emptyAddress;
  }
}

function Header() {
  const { user, authLoading, logout, cartCount, wishlist } = useStore();
  return <header className="header">
    <Link className="brand" to="/" aria-label="NovaCart home">
      <span className="brand-mark">N</span> nova<span>cart</span>
    </Link>
    <nav aria-label="Main navigation">
      <NavLink to="/">Shop</NavLink>
      {user && <NavLink to="/orders">My orders</NavLink>}
      {user?.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
    </nav>
    <div className="header-actions">
      <Link className="icon-link saved-link" to="/wishlist" aria-label={`Wishlist, ${wishlist.length} saved items`}>
        <Heart size={18}/><span>Saved</span><b>{wishlist.length}</b>
      </Link>
      <Link className="icon-link cart-link" to="/cart" aria-label={`Cart, ${cartCount} items`}>
        <ShoppingCart size={19}/><span>Cart</span><b>{cartCount}</b>
      </Link>
      {authLoading ? <span className="header-loading">Checking account…</span> : user
        ? <>
          <Link className="account-shortcut" to="/account" aria-label="Customer dashboard"><UserRound size={17}/><span>Account</span></Link>
          <button className="user-button" onClick={logout} title="Sign out">
            <span>{user.name.split(' ')[0]}</span><LogOut size={15}/>
          </button>
        </>
        : <Link className="sign-in" to="/login">Sign in</Link>}
    </div>
  </header>;
}

function Layout({ children }) {
  const { notice, setNotice } = useStore();
  return <>
    <Header/>
    <main className="container">{children}</main>
    {notice && <div className="toast" role="status">
      <Check size={17}/><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss notification">×</button>
    </div>}
    <footer><div className="footer-inner">
      <strong>nova<span>cart</span></strong>
      <p>Thoughtful essentials. A smarter way to shop.</p>
      <small>Cash on delivery is available. Online payment options appear when configured by the store.</small>
    </div></footer>
  </>;
}

function ProductVisual({ product, className }) {
  const [failed, setFailed] = useState(false);
  if (failed || !product.image_url) {
    return <div className={`${className} product-placeholder`} role="img" aria-label={product.name}>
      <ShoppingBag size={36}/><strong>nova<em>cart</em></strong>
    </div>;
  }
  return <img className={className} src={product.image_url} alt={product.name}
    loading="lazy" onError={() => setFailed(true)}/>;
}

function ProductCard({ product, addToCart, wishlist, toggleWishlist }) {
  const isSaved = wishlist.some((item) => item.id === product.id);
  const outOfStock = Number(product.stock) < 1;
  return <article className="product-card">
    <div className="product-image">
      <Link to={`/products/${product.id}`} className="product-image-link">
        <ProductVisual product={product} className="product-card-visual"/>
        <span>{product.category}</span>
      </Link>
      <button className={isSaved ? 'wishlist-toggle saved' : 'wishlist-toggle'}
        onClick={() => toggleWishlist(product)} aria-pressed={isSaved}
        aria-label={isSaved ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}>
        <Heart size={17} fill={isSaved ? 'currentColor' : 'none'}/>
      </button>
    </div>
    <div className="product-info">
      <Link to={`/products/${product.id}`}><h3>{product.name}</h3></Link>
      {Number(product.review_count) > 0 && <p className="card-rating">
        <span aria-hidden="true">★</span> {Number(product.rating_average).toFixed(1)} ({product.review_count})
      </p>}
      <p className={outOfStock ? 'stock-label out-of-stock' : 'stock-label'}>
        {outOfStock ? 'Sold out' : Number(product.stock) <= 3 ? `Only ${product.stock} left` : 'In stock'}
      </p>
      <div className="product-bottom">
        <strong>{money(product.price)}</strong>
        <button className="add-button" onClick={() => addToCart(product)} disabled={outOfStock}
          aria-label={`Add ${product.name} to cart`}>
          <Plus size={18}/><span>Add</span>
        </button>
      </div>
    </div>
  </article>;
}

function Home() {
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [filters, setFilters] = useState({ search: '', category: '', sort: 'newest', page: 1 });
  const [pagination, setPagination] = useState({ page: 1, totalPages: 1, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const { addToCart, wishlist, toggleWishlist, recentlyViewed } = useStore();

  useEffect(() => {
    api.get('/products/categories')
      .then(({ data }) => setCategories(data.categories))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    const timer = setTimeout(() => {
      api.get('/products', {
        params: { ...filters, limit: 12 }
      })
        .then(({ data }) => {
          if (!active) return;
          setProducts(data.products);
          setPagination(data.pagination);
        })
        .catch((requestError) => {
          if (active) setError(requestError.response?.data?.message || 'We could not load the collection. Please try again.');
        })
        .finally(() => { if (active) setLoading(false); });
    }, filters.search ? 250 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [filters]);

  const changeFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value, page: 1 }));
  };

  return <>
    <section className="hero">
      <div className="hero-copy">
        <span className="eyebrow">THE EVERYDAY EDIT</span>
        <h1>Good finds.<br/><em>Better living.</em></h1>
        <p>Useful things, considered choices, and little upgrades that make every day better.</p>
        <a href="#products" className="primary-button">Explore collection <ArrowRight size={17}/></a>
        <div className="hero-benefits"><span><Check size={15}/> Carefully selected</span><span><Check size={15}/> Orders you can track</span></div>
      </div>
      <div className="hero-art" aria-label="NovaCart curated collection">
        <div className="hero-orbit"></div>
        <div className="hero-card"><ShoppingBag size={65}/><span>THE NOVACART EDIT</span></div>
        <span className="hero-note">Curated for everyday ↗</span>
      </div>
    </section>

    <section id="products" className="products-section">
      <div className="section-heading">
        <div><span className="eyebrow">CURATED FOR YOU</span><h2>Shop the collection</h2>
          <p className="result-count">{pagination.total} thoughtful finds</p>
        </div>
        <label className="search-box">
          <Search size={17}/>
          <span className="visually-hidden">Search products</span>
          <input value={filters.search} onChange={(event) => changeFilter('search', event.target.value)}
            placeholder="Search products" type="search"/>
        </label>
      </div>
      <div className="catalog-controls">
        <label>Category
          <select value={filters.category} onChange={(event) => changeFilter('category', event.target.value)}>
            <option value="">All categories</option>
            {categories.map((category) => <option value={category} key={category}>{category}</option>)}
          </select>
        </label>
        <label>Sort by
          <select value={filters.sort} onChange={(event) => changeFilter('sort', event.target.value)}>
            <option value="newest">Newest</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            <option value="name-asc">Name: A to Z</option>
          </select>
        </label>
      </div>
      {loading ? <div className="product-grid" aria-label="Loading products">
        {Array.from({ length: 4 }, (_, index) => <div className="product-skeleton" key={index}/>)}
      </div> : error ? <div className="catalog-state" role="alert">
        <p className="error-message">{error}</p>
        <button className="secondary-button" onClick={() => setFilters((current) => ({ ...current }))}>Try again</button>
      </div> : products.length ? <>
        <div className="product-grid">{products.map((product) =>
          <ProductCard key={product.id} product={product} addToCart={addToCart}
            wishlist={wishlist} toggleWishlist={toggleWishlist}/>)}</div>
        {pagination.totalPages > 1 && <div className="pagination">
          <button className="secondary-button" disabled={filters.page <= 1}
            onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>
            <ChevronLeft size={16}/> Previous
          </button>
          <span>Page {pagination.page} of {pagination.totalPages}</span>
          <button className="secondary-button" disabled={filters.page >= pagination.totalPages}
            onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>
            Next <ChevronRight size={16}/>
          </button>
        </div>}
      </> : <div className="catalog-state">
        <Search size={28}/><h3>No products found</h3><p>Try a different search or category.</p>
        <button className="secondary-button" onClick={() => setFilters({ search: '', category: '', sort: 'newest', page: 1 })}>
          Clear filters
        </button>
      </div>}
    </section>
    {recentlyViewed.length > 0 && <section className="recent-section">
      <div className="section-heading">
        <div><span className="eyebrow">PICK UP WHERE YOU LEFT OFF</span><h2>Recently viewed</h2></div>
      </div>
      <div className="product-grid">{recentlyViewed.map((product) =>
        <ProductCard key={product.id} product={product} addToCart={addToCart}
          wishlist={wishlist} toggleWishlist={toggleWishlist}/>)}</div>
    </section>}
  </>;
}

function ProductDetails() {
  const { id } = useParams();
  const [product, setProduct] = useState(null);
  const [relatedProducts, setRelatedProducts] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [reviewForm, setReviewForm] = useState({ rating: 5, title: '', body: '' });
  const [reviewError, setReviewError] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const { addToCart, wishlist, toggleWishlist, recordProductView, user } = useStore();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    api.get(`/products/${id}`)
      .then(({ data }) => {
        if (active) {
          setProduct(data.product);
          recordProductView(data.product);
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || 'Product not found.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    let active = true;
    api.get(`/products/${id}/reviews`)
      .then(({ data }) => { if (active) setReviews(data.reviews); })
      .catch(() => { if (active) setReviews([]); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!product) return undefined;
    let active = true;
    api.get('/products', { params: { category: product.category, sort: 'newest', limit: 5 } })
      .then(({ data }) => {
        if (active) setRelatedProducts(data.products.filter((item) => item.id !== product.id).slice(0, 4));
      })
      .catch(() => { if (active) setRelatedProducts([]); });
    return () => { active = false; };
  }, [product]);

  if (loading) return <p className="state-message">Loading product…</p>;
  if (error) return <div className="catalog-state" role="alert"><p className="error-message">{error}</p><Link to="/" className="secondary-button">Back to shop</Link></div>;
  const outOfStock = Number(product.stock) < 1;
  const submitReview = async (event) => {
    event.preventDefault();
    setReviewBusy(true);
    setReviewError('');
    try {
      const { data } = await api.post(`/products/${id}/reviews`, reviewForm);
      setReviews((current) => [data.review, ...current.filter((item) => item.id !== data.review.id)]);
      setReviewForm({ rating: 5, title: '', body: '' });
      const { data: refreshed } = await api.get(`/products/${id}`);
      setProduct(refreshed.product);
    } catch (requestError) {
      setReviewError(requestError.response?.data?.message || 'Could not save your review.');
    } finally {
      setReviewBusy(false);
    }
  };
  return <section className="detail-layout">
    <ProductVisual key={product.id} product={product} className="detail-image"/>
    <div className="detail-copy">
      <Link className="back-link" to="/"><ArrowLeft size={15}/> Back to collection</Link>
      <div className="detail-category-row">
        <span className="eyebrow">{product.category}</span>
        <button className={wishlist.some((item) => item.id === product.id) ? 'detail-save saved' : 'detail-save'}
          onClick={() => toggleWishlist(product)}
          aria-pressed={wishlist.some((item) => item.id === product.id)}>
          <Heart size={17} fill={wishlist.some((item) => item.id === product.id) ? 'currentColor' : 'none'}/>
          {wishlist.some((item) => item.id === product.id) ? 'Saved' : 'Save for later'}
        </button>
      </div>
      <h1>{product.name}</h1>
      <p className="rating-summary" aria-label={`${Number(product.rating_average).toFixed(1)} out of 5 stars`}>
        <span>{'★'.repeat(Math.round(Number(product.rating_average) || 0))}{'☆'.repeat(5 - Math.round(Number(product.rating_average) || 0))}</span>
        {Number(product.review_count) ? `${Number(product.rating_average).toFixed(1)} · ${product.review_count} review${Number(product.review_count) === 1 ? '' : 's'}` : 'No reviews yet'}
      </p>
      <p className="detail-price">{money(product.price)}</p>
      <p className="detail-description">{product.description}</p>
      <p className={outOfStock ? 'stock out-of-stock' : 'stock'}>
        {outOfStock ? 'Currently unavailable' : `${product.stock} available`}
      </p>
      <button className="primary-button" disabled={outOfStock} onClick={() => addToCart(product)}>
        Add to cart <ShoppingCart size={17}/>
      </button>
      <p className="detail-assurance"><PackageCheck size={16}/> Stock and final price are checked again at checkout.</p>
    </div>
    <section className="reviews-section">
      <div className="section-heading"><div><span className="eyebrow">CUSTOMER FEEDBACK</span><h2>Reviews</h2></div></div>
      {user ? <form className="review-form" onSubmit={submitReview}>
        <h3>Share your experience</h3>
        <div className="review-form-grid">
          <label>Rating
            <select value={reviewForm.rating} onChange={(event) => setReviewForm({ ...reviewForm, rating: Number(event.target.value) })}>
              {[5, 4, 3, 2, 1].map((rating) => <option key={rating} value={rating}>{rating} stars</option>)}
            </select>
          </label>
          <label>Title<input required minLength="2" maxLength="120" value={reviewForm.title}
            onChange={(event) => setReviewForm({ ...reviewForm, title: event.target.value })}/></label>
        </div>
        <label>Review<textarea required minLength="10" maxLength="2000" rows="4" value={reviewForm.body}
          onChange={(event) => setReviewForm({ ...reviewForm, body: event.target.value })}/></label>
        {reviewError && <p className="error-message" role="alert">{reviewError}</p>}
        <button className="primary-button" disabled={reviewBusy}>{reviewBusy ? 'Saving…' : 'Post review'}</button>
      </form> : <p className="muted-copy"><Link to="/login" state={{ from: { pathname: `/products/${id}` } }}>Sign in</Link> to leave a review.</p>}
      <div className="review-list">{reviews.map((review) => <article className="review-card" key={review.id}>
        <div><strong>{review.title}</strong><span className="review-stars">{'★'.repeat(review.rating)}{'☆'.repeat(5 - review.rating)}</span></div>
        <p>{review.body}</p><small>{review.customer_name} · {new Date(review.created_at).toLocaleDateString()}</small>
      </article>)}
      {!reviews.length && <p className="muted-copy">Be the first to share feedback about this product.</p>}</div>
    </section>
    {relatedProducts.length > 0 && <div className="related-products">
      <div className="section-heading">
        <div><span className="eyebrow">MORE TO EXPLORE</span><h2>You may also like</h2></div>
      </div>
      <div className="product-grid">{relatedProducts.map((item) =>
        <ProductCard key={item.id} product={item} addToCart={addToCart}
          wishlist={wishlist} toggleWishlist={toggleWishlist}/>)}</div>
    </div>}
  </section>;
}

function AuthPage({ mode }) {
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { login } = useStore();
  const navigate = useNavigate();
  const location = useLocation();
  const isRegister = mode === 'register';

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { data } = await api.post(`/auth/${isRegister ? 'register' : 'login'}`, form);
      login(data);
      navigate(location.state?.from?.pathname || '/', { replace: true });
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return <section className="auth-wrap">
    <form className="auth-card" onSubmit={submit}>
      <span className="eyebrow">WELCOME TO NOVACART</span>
      <h1>{isRegister ? 'Create your account' : 'Welcome back'}</h1>
      <p>{isRegister ? 'Join us and discover your next everyday favourite.' : 'Sign in to continue shopping.'}</p>
      {isRegister && <label>Full name
        <input required minLength="2" maxLength="120" autoComplete="name" value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Your name"/>
      </label>}
      <label>Email address
        <input required type="email" autoComplete="email" value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@example.com"/>
      </label>
      <label>Password
        <input required type="password" minLength="8" maxLength="128"
          autoComplete={isRegister ? 'new-password' : 'current-password'}
          value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })}
          placeholder="At least 8 characters"/>
      </label>
      {error && <p className="error-message" role="alert">{error}</p>}
      <button className="primary-button full-button" disabled={busy}>
        {busy ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'} <ArrowRight size={17}/>
      </button>
      <p className="auth-switch">{isRegister ? 'Already have an account?' : 'New to NovaCart?'}
        {' '}<Link to={isRegister ? '/login' : '/register'}>{isRegister ? 'Sign in' : 'Create an account'}</Link>
      </p>
    </form>
  </section>;
}

function Wishlist() {
  const { wishlist, toggleWishlist, addToCart } = useStore();
  if (!wishlist.length) return <section className="empty-state">
    <Heart size={42}/><h2>Your wishlist is empty</h2>
    <p>Save a few favourites and come back to them anytime.</p>
    <Link className="primary-button" to="/">Explore the collection</Link>
  </section>;
  return <section className="wishlist-page">
    <span className="eyebrow">SAVED FOR LATER</span>
    <h1>Your wishlist</h1>
    <p className="wishlist-intro">{wishlist.length} {wishlist.length === 1 ? 'item' : 'items'} you’ve saved.</p>
    <div className="product-grid">{wishlist.map((product) =>
      <ProductCard key={product.id} product={product} addToCart={addToCart}
        wishlist={wishlist} toggleWishlist={toggleWishlist}/>)}</div>
  </section>;
}

function Cart() {
  const { cart, updateQuantity, cartTotal, authLoading, user } = useStore();
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    if (!cart.length) {
      setQuote(null);
      return undefined;
    }
    let active = true;
    setQuoteError('');
    setQuote(null);
    api.post('/orders/quote', {
      items: cart.map((item) => ({ productId: item.id, quantity: item.quantity }))
    })
      .then(({ data }) => { if (active) setQuote(data.quote); })
      .catch((requestError) => {
        if (active) setQuoteError(requestError.response?.data?.message || 'Could not calculate delivery totals.');
      });
    return () => { active = false; };
  }, [cart]);

  if (!cart.length) return <section className="empty-state">
    <ShoppingCart size={42}/><h2>Your cart is waiting</h2>
    <p>Find something useful for your everyday.</p>
    <Link className="primary-button" to="/">Continue shopping</Link>
  </section>;
  return <section className="cart-page">
    <div>
      <span className="eyebrow">YOUR SELECTION</span><h1>Shopping cart</h1>
      <Link to="/" className="back-link"><ArrowLeft size={15}/> Continue shopping</Link>
      {cart.map((item) => <article className="cart-item" key={item.id}>
        <Link to={`/products/${item.id}`}><img src={item.image_url} alt={item.name}/></Link>
        <div className="cart-item-info">
          <Link to={`/products/${item.id}`}><h3>{item.name}</h3></Link>
          <strong>{money(item.price)}</strong>
          <div className="quantity-control">
            <button onClick={() => updateQuantity(item.id, item.quantity - 1)} aria-label={`Reduce ${item.name} quantity`}>
              <Minus size={14}/>
            </button>
            <span>{item.quantity}</span>
            <button onClick={() => updateQuantity(item.id, item.quantity + 1)}
              disabled={item.quantity >= Math.min(Number(item.stock), 20)} aria-label={`Increase ${item.name} quantity`}>
              <Plus size={14}/>
            </button>
          </div>
        </div>
        <strong className="line-total">{money(item.price * item.quantity)}</strong>
        <button className="remove-button" onClick={() => updateQuantity(item.id, 0)} aria-label={`Remove ${item.name}`}>
          <Trash2 size={17}/>
        </button>
      </article>)}
    </div>
    <aside className="summary-card">
      <h2>Order summary</h2>
      <div><span>Subtotal</span><strong>{money(quote?.subtotalAmount ?? cartTotal)}</strong></div>
      <div><span>Delivery fees</span><strong>{quote ? money(quote.shippingAmount) : 'Calculating…'}</strong></div>
      {quoteError && <p className="error-message">{quoteError}</p>}
      <div className="summary-total"><span>Total</span><strong>{money(quote?.totalAmount ?? cartTotal)}</strong></div>
      <button className="primary-button full-button" disabled={authLoading}
        onClick={() => navigate(user ? '/checkout' : '/login', { state: { from: { pathname: '/checkout' } } })}>
        {authLoading ? 'Checking account…' : 'Continue to checkout'} <ArrowRight size={17}/>
      </button>
      <small>Final stock and order totals are confirmed again at checkout.</small>
    </aside>
  </section>;
}

function Checkout() {
  const { cart, cartTotal, clearCart, user, authLoading } = useStore();
  const [address, setAddress] = useState(getSavedDeliveryAddress);
  const [rememberDetails, setRememberDetails] = useState(() => Boolean(localStorage.getItem('novacart_saved_address')));
  const [savedAddresses, setSavedAddresses] = useState([]);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [addressLabel, setAddressLabel] = useState('Home');
  const [addressMessage, setAddressMessage] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const [methods, setMethods] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('cod');
  const [couponInput, setCouponInput] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [couponMessage, setCouponMessage] = useState('');
  const [couponError, setCouponError] = useState('');
  const [couponBusy, setCouponBusy] = useState(false);
  const [quote, setQuote] = useState(null);
  const [quoteError, setQuoteError] = useState('');
  const [quoteLoading, setQuoteLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingOrderId, setPendingOrderId] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!authLoading && !user) {
      navigate('/login', { replace: true, state: { from: { pathname: '/checkout' } } });
    }
  }, [authLoading, user, navigate]);

  useEffect(() => {
    api.get('/payments/methods')
      .then(({ data }) => setMethods(data.methods))
      .catch(() => setError('Payment options are temporarily unavailable. Please try again.'));
  }, []);

  useEffect(() => {
    let active = true;
    api.get('/addresses')
      .then(({ data }) => {
        if (!active) return;
        setSavedAddresses(data.addresses);
        const defaultAddress = data.addresses.find((item) => item.is_default);
        if (defaultAddress && !address.fullName) {
          setAddress({
            fullName: defaultAddress.full_name,
            phone: defaultAddress.phone,
            line1: defaultAddress.line1,
            city: defaultAddress.city,
            state: defaultAddress.state,
            postalCode: defaultAddress.postal_code,
            country: defaultAddress.country
          });
          setSelectedAddressId(String(defaultAddress.id));
          setAddressLabel(defaultAddress.label);
        }
      })
      .catch((requestError) => {
        if (active) setAddressMessage(requestError.response?.data?.message || 'Saved addresses could not be loaded.');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setQuoteLoading(true);
    setQuoteError('');
    api.post('/orders/quote', {
      items: cart.map((item) => ({ productId: item.id, quantity: item.quantity })),
      couponCode: couponCode || null
    })
      .then(({ data }) => { if (active) setQuote(data.quote); })
      .catch((requestError) => {
        if (active) {
          setQuote(null);
          setQuoteError(requestError.response?.data?.message || 'Could not calculate the order total.');
        }
      })
      .finally(() => { if (active) setQuoteLoading(false); });
    return () => { active = false; };
  }, [cart, couponCode]);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.get('payment') === 'cancelled') {
      setPendingOrderId(query.get('orderId') || '');
      setError('Payment was not completed. Your order is saved; you can resume payment from My orders.');
    }
  }, [location.search]);

  if (authLoading) return <p className="state-message">Checking your account…</p>;
  if (!user) return <p className="state-message">Taking you to sign in…</p>;
  if (!cart.length) return <section className="empty-state">
    <ShoppingCart size={42}/><h2>Your cart is empty</h2><Link to="/" className="primary-button">Shop now</Link>
  </section>;

  const updateAddress = (field, value) => {
    setSelectedAddressId('');
    setAddress((current) => ({ ...current, [field]: value }));
  };

  const selectAddress = (addressId) => {
    setSelectedAddressId(addressId);
    const saved = savedAddresses.find((item) => String(item.id) === addressId);
    if (saved) {
      setAddress({
        fullName: saved.full_name,
        phone: saved.phone,
        line1: saved.line1,
        city: saved.city,
        state: saved.state,
        postalCode: saved.postal_code,
        country: saved.country
      });
      setAddressLabel(saved.label);
    } else {
      setAddress(getSavedDeliveryAddress());
      setAddressLabel('Home');
    }
  };

  const applyCoupon = async (event) => {
    event.preventDefault();
    setCouponBusy(true);
    setCouponError('');
    setCouponMessage('');
    try {
      const { data } = await api.post('/orders/quote', {
        items: cart.map((item) => ({ productId: item.id, quantity: item.quantity })),
        couponCode: couponInput
      });
      setCouponCode(data.quote.couponCode);
      setQuote(data.quote);
      setCouponMessage(`${data.quote.couponCode} applied.`);
    } catch (requestError) {
      setCouponError(requestError.response?.data?.message || 'Coupon could not be applied.');
    } finally {
      setCouponBusy(false);
    }
  };

  const saveAddressToAccount = async () => {
    setSavingAddress(true);
    setAddressMessage('');
    try {
      const { data } = await api.post('/addresses', {
        ...address,
        label: addressLabel,
        isDefault: false
      });
      setSavedAddresses(data.addresses);
      setAddressMessage('Address saved to your account.');
    } catch (requestError) {
      setAddressMessage(requestError.response?.data?.message || 'Could not save this address.');
    } finally {
      setSavingAddress(false);
    }
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/orders', {
        items: cart.map((item) => ({ productId: item.id, quantity: item.quantity })),
        shippingAddress: address,
        paymentMethod,
        couponCode: couponCode || null
      });
      if (rememberDetails) localStorage.setItem('novacart_saved_address', JSON.stringify(address));
      if (paymentMethod === 'stripe') {
        window.location.assign(data.checkoutUrl);
        return;
      }
      if (paymentMethod === 'razorpay') {
        const result = await launchRazorpayCheckout(data, user);
        if (result.cancelled) {
          setPendingOrderId(String(data.orderId));
          setError('Payment was not completed. Your order is saved; you can resume payment from My orders.');
          return;
        }
      }
      clearCart();
      navigate('/order-success', {
        replace: true,
        state: { orderId: data.orderId, paymentMethod, paymentStatus: paymentMethod === 'cod' ? 'pending' : 'paid' }
      });
    } catch (requestError) {
      setError(requestError.response?.data?.message || requestError.message || 'Could not place your order.');
    } finally {
      setBusy(false);
    }
  };

  return <section className="checkout-layout">
    <form className="checkout-form" onSubmit={submit}>
      <span className="eyebrow">CHECKOUT</span><h1>Delivery details</h1>
      <p className="checkout-intro">Where should we send your order?</p>
      {savedAddresses.length > 0 && <label>Choose a saved address
        <select value={selectedAddressId} onChange={(event) => selectAddress(event.target.value)}>
          <option value="">Enter a new address</option>
          {savedAddresses.map((item) => <option key={item.id} value={item.id}>
            {item.label}{item.is_default ? ' · Default' : ''} — {item.city}
          </option>)}
        </select>
      </label>}
      <div className="form-grid">
        <label>Full name
          <input required maxLength="120" autoComplete="name" value={address.fullName}
            onChange={(event) => updateAddress('fullName', event.target.value)}/>
        </label>
        <label>Phone
          <input required type="tel" maxLength="30" autoComplete="tel" value={address.phone}
            onChange={(event) => updateAddress('phone', event.target.value)}/>
        </label>
        <label className="wide">Address
          <input required maxLength="255" autoComplete="street-address" value={address.line1}
            onChange={(event) => updateAddress('line1', event.target.value)}/>
        </label>
        <label>City
          <input required maxLength="100" autoComplete="address-level2" value={address.city}
            onChange={(event) => updateAddress('city', event.target.value)}/>
        </label>
        <label>State
          <input required maxLength="100" autoComplete="address-level1" value={address.state}
            onChange={(event) => updateAddress('state', event.target.value)}/>
        </label>
        <label>Postal code
          <input required maxLength="20" autoComplete="postal-code" value={address.postalCode}
            onChange={(event) => updateAddress('postalCode', event.target.value)}/>
        </label>
        <label>Country
          <input required maxLength="100" autoComplete="country-name" value={address.country}
            onChange={(event) => updateAddress('country', event.target.value)}/>
        </label>
      </div>
      <label className="remember-address">
        <input type="checkbox" checked={rememberDetails} onChange={(event) => {
          setRememberDetails(event.target.checked);
          if (!event.target.checked) localStorage.removeItem('novacart_saved_address');
        }}/>
        <span><strong>Remember these details on this device</strong>
          <small>Saved only in this browser. Uncheck to remove them.</small>
        </span>
      </label>
      <div className="save-address-row">
        <label>Address label
          <input maxLength="80" value={addressLabel} onChange={(event) => setAddressLabel(event.target.value)}/>
        </label>
        <button type="button" className="secondary-button" disabled={savingAddress}
          onClick={saveAddressToAccount}>{savingAddress ? 'Saving…' : 'Save to my account'}</button>
      </div>
      {addressMessage && <p className="muted-copy">{addressMessage}</p>}
      <fieldset className="payment-options">
        <legend>Payment method</legend>
        {!methods ? <p className="state-message">Loading payment options…</p> : <>
          <label className={paymentMethod === 'cod' ? 'payment-option selected' : 'payment-option'}>
            <input type="radio" name="paymentMethod" value="cod" checked={paymentMethod === 'cod'}
              onChange={() => setPaymentMethod('cod')}/>
            <span><strong>Cash on delivery</strong><small>Pay when your order arrives</small></span>
            <Check size={17}/>
          </label>
          <label className={methods.razorpay.enabled
            ? paymentMethod === 'razorpay' ? 'payment-option selected' : 'payment-option'
            : 'payment-option unavailable'}>
            <input type="radio" name="paymentMethod" value="razorpay"
              checked={paymentMethod === 'razorpay'} disabled={!methods.razorpay.enabled}
              onChange={() => setPaymentMethod('razorpay')}/>
            <span><strong>Pay online with Razorpay</strong>
              <small>{methods.razorpay.enabled ? 'Cards, UPI and supported payment methods' : 'Online payments are not configured yet'}</small>
            </span>
            {paymentMethod === 'razorpay' && <Check size={17}/>}
          </label>
          <label className={methods.stripe.enabled
            ? paymentMethod === 'stripe' ? 'payment-option selected' : 'payment-option'
            : 'payment-option unavailable'}>
            <input type="radio" name="paymentMethod" value="stripe"
              checked={paymentMethod === 'stripe'} disabled={!methods.stripe.enabled}
              onChange={() => setPaymentMethod('stripe')}/>
            <span><strong>Pay securely with Stripe</strong>
              <small>{methods.stripe.enabled ? 'Secure hosted checkout' : 'Online payments are not configured yet'}</small>
            </span>
            {paymentMethod === 'stripe' && <Check size={17}/>}
          </label>
        </>}
      </fieldset>
      {error && <p className="error-message checkout-error" role="alert">{error}
        {pendingOrderId && <Link to="/orders"> View your order</Link>}
      </p>}
      <button className="primary-button" disabled={busy || !methods || quoteLoading || !quote}>
        {busy ? 'Preparing checkout…' : paymentMethod === 'cod' ? 'Place order' : 'Continue to payment'}
        <ArrowRight size={17}/>
      </button>
    </form>
    <aside className="summary-card">
      <h2>Your order</h2>
      {cart.map((item) => <div key={item.id}>
        <span>{item.name} × {item.quantity}</span><strong>{money(item.price * item.quantity)}</strong>
      </div>)}
      <form className="coupon-form" onSubmit={applyCoupon}>
        <label htmlFor="checkout-coupon">Coupon code</label>
        <div><input id="checkout-coupon" maxLength="40" value={couponInput}
          onChange={(event) => setCouponInput(event.target.value.toUpperCase())} placeholder="Enter code"/>
          <button className="secondary-button" disabled={couponBusy || !couponInput.trim()}>{couponBusy ? 'Checking…' : 'Apply'}</button></div>
        {couponMessage && <small className="success-message">{couponMessage}</small>}
        {couponError && <small className="error-message">{couponError}</small>}
        {couponCode && <button type="button" className="remove-coupon" onClick={() => {
          setCouponCode('');
          setCouponInput('');
          setCouponMessage('');
          setCouponError('');
        }}>Remove {couponCode}</button>}
      </form>
      {quoteLoading ? <p className="state-message">Calculating total…</p> : quoteError
        ? <p className="error-message">{quoteError}</p>
        : <>
          <div><span>Subtotal</span><strong>{money(quote?.subtotalAmount ?? cartTotal)}</strong></div>
          <div><span>Delivery</span><strong>{money(quote?.shippingAmount)}</strong></div>
          {Number(quote?.discountAmount) > 0 && <div><span>Discount{quote.couponCode ? ` · ${quote.couponCode}` : ''}</span><strong>−{money(quote.discountAmount)}</strong></div>}
          <div className="summary-total"><span>Total</span><strong>{money(quote?.totalAmount)}</strong></div>
        </>}
      <small>Delivery and discount totals are confirmed by the store at checkout.</small>
    </aside>
  </section>;
}

function OrderSuccess() {
  const location = useLocation();
  const { state } = location;
  const { clearCart, user, authLoading } = useStore();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const query = new URLSearchParams(location.search);
  const orderId = state?.orderId || query.get('orderId');
  const sessionId = query.get('session_id');

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setLoading(false);
      return;
    }
    let active = true;
    const confirmOrder = async () => {
      try {
        if (sessionId) {
          await api.post('/payments/stripe/confirm', { orderId: Number(orderId), sessionId });
        }
        const { data } = await api.get(`/orders/${orderId}`);
        if (!active) return;
        setOrder(data.order);
        if (data.order.payment_status === 'paid' || data.order.payment_method === 'cod') clearCart();
      } catch (requestError) {
        if (active) setError(requestError.response?.data?.message || 'We could not confirm this order yet.');
      } finally {
        if (active) setLoading(false);
      }
    };
    if (!orderId) {
      setError('Order details were not found.');
      setLoading(false);
      return () => { active = false; };
    }
    confirmOrder();
    return () => { active = false; };
  }, [orderId, sessionId, user, authLoading, clearCart]);

  if (authLoading) return <p className="state-message">Checking your account…</p>;
  if (!user) return <section className="empty-state"><h2>Sign in to view this order</h2><Link to="/login" className="primary-button">Sign in</Link></section>;
  if (loading) return <p className="state-message">Confirming your order…</p>;
  return <section className="empty-state success-state">
    <PackageCheck size={52}/>
    <span className="eyebrow">{order?.payment_status === 'paid' ? 'PAYMENT CONFIRMED' : 'ORDER RECEIVED'}</span>
    <h1>{order ? 'Thank you for your order!' : 'We’re checking your order'}</h1>
    {error && <p className="error-message" role="alert">{error}</p>}
    {order && <>
      <p>Order <strong>#{order.id}</strong> · {money(order.total_amount)}</p>
      <p className="order-status-message">
        {order.payment_method === 'cod' ? 'Pay when your order arrives.' :
          order.payment_status === 'paid' ? 'Your payment has been confirmed.' : 'Payment confirmation is pending.'}
      </p>
    </>}
    <div className="success-actions">
      <Link className="primary-button" to="/orders">View my orders</Link>
      <Link className="secondary-button" to="/">Continue shopping</Link>
    </div>
  </section>;
}

function OrderProgress({ status }) {
  const steps = ['placed', 'processing', 'shipped', 'delivered'];
  if (status === 'cancelled') return <p className="tracking-cancelled">This order was cancelled.</p>;
  const current = steps.indexOf(status);
  return <ol className="order-progress" aria-label={`Order status: ${status.replace('_', ' ')}`}>
    {steps.map((step, index) => <li className={index <= current ? 'complete' : ''} key={step}>
      <span/>{step}
    </li>)}
  </ol>;
}

function Orders() {
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyOrder, setBusyOrder] = useState(null);
  const [reorderingOrder, setReorderingOrder] = useState(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const { user, authLoading, addItemsToCart } = useStore();
  const navigate = useNavigate();

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate('/login', { replace: true, state: { from: { pathname: '/orders' } } });
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    api.get('/orders/my')
      .then(({ data }) => { if (active) setOrders(data.orders); })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load your orders.');
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user, authLoading, navigate, refreshKey]);

  const resumePayment = async (order) => {
    setBusyOrder(order.id);
    setError('');
    try {
      const { data } = await api.post('/payments/retry', { orderId: order.id });
      if (data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      if (data.paymentMethod === 'razorpay') {
        const payment = await launchRazorpayCheckout(data, user);
        if (!payment.cancelled) setRefreshKey((current) => current + 1);
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || requestError.message || 'Could not resume payment.');
      setRefreshKey((current) => current + 1);
    } finally {
      setBusyOrder(null);
    }
  };

  const buyAgain = async (order) => {
    setReorderingOrder(order.id);
    setError('');
    try {
      const currentItems = await Promise.all(order.items.map(async (item) => {
        try {
          const { data } = await api.get(`/products/${item.product_id}`);
          return { product: data.product, quantity: item.quantity };
        } catch (requestError) {
          if (requestError.response?.status === 404) return null;
          throw requestError;
        }
      }));
      const availableItems = currentItems.filter(Boolean);
      if (!availableItems.length) {
        setError('These products are no longer available.');
        return;
      }
      const result = addItemsToCart(availableItems);
      if (result.added < 1) {
        setError('These products are currently out of stock or already at the quantity limit.');
        return;
      }
      navigate('/cart');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not load products for this order.');
    } finally {
      setReorderingOrder(null);
    }
  };

  if (authLoading || !user) return <p className="state-message">Loading your account…</p>;
  return <section className="orders-page">
    <span className="eyebrow">YOUR ACCOUNT</span><h1>My orders</h1>
    {error && <p className="error-message" role="alert">{error}</p>}
    {loading ? <p className="state-message">Loading your orders…</p> : orders.length ? orders.map((order) => <article className="order-card" key={order.id}>
      <div className="order-card-head">
        <div><strong>Order #{order.id}</strong><span>{new Date(order.created_at).toLocaleString()}</span></div>
        <div><strong>{money(order.total_amount)}</strong>
          <span className="status">{order.status.replace('_', ' ')} · {order.payment_method === 'cod'
            ? 'cash on delivery' : `payment ${order.payment_status}`}</span>
        </div>
      </div>
      <p className="order-breakdown">
        Items {money(order.subtotal_amount)} · Delivery {money(order.shipping_amount)}
        {Number(order.discount_amount) > 0 && ` · Discount −${money(order.discount_amount)}`}
      </p>
      <OrderProgress status={order.status}/>
      <ul>{order.items.map((item, index) => <li key={`${order.id}-${index}`}>
        <span>{item.product_name} × {item.quantity}</span><strong>{money(item.unit_price * item.quantity)}</strong>
      </li>)}</ul>
      {order.status === 'pending_payment' && <button className="primary-button retry-payment"
        disabled={busyOrder === order.id} onClick={() => resumePayment(order)}>
        {busyOrder === order.id ? 'Opening checkout…' : 'Resume payment'} <ArrowRight size={16}/>
      </button>}
      <button className="secondary-button reorder-button" disabled={reorderingOrder === order.id}
        onClick={() => buyAgain(order)}>
        {reorderingOrder === order.id ? 'Checking availability…' : 'Buy again'}
      </button>
    </article>) : !error && <div className="catalog-state">
      <PackageCheck size={30}/><h3>No orders yet</h3><p>Your next good find is waiting.</p>
      <Link to="/" className="primary-button">Explore the shop</Link>
    </div>}
  </section>;
}

export default function App() {
  return <Layout>
    <Routes>
      <Route path="/" element={<Home/>}/>
      <Route path="/products/:id" element={<ProductDetails/>}/>
      <Route path="/login" element={<AuthPage mode="login"/>}/>
      <Route path="/register" element={<AuthPage mode="register"/>}/>
      <Route path="/wishlist" element={<Wishlist/>}/>
      <Route path="/cart" element={<Cart/>}/>
      <Route path="/checkout" element={<Checkout/>}/>
      <Route path="/orders" element={<Orders/>}/>
      <Route path="/account" element={<RequireAccount><Account/></RequireAccount>}/>
      <Route path="/admin" element={<RequireAccount admin><AdminDashboard/></RequireAccount>}/>
      <Route path="/order-success" element={<OrderSuccess/>}/>
      <Route path="*" element={<div className="empty-state">
        <h1>Page not found</h1><Link to="/" className="primary-button">Go home</Link>
      </div>}/>
    </Routes>
  </Layout>;
}

function RequireAccount({ children, admin = false }) {
  const { user, authLoading } = useStore();
  const location = useLocation();
  if (authLoading) return <p className="state-message">Checking your account…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location }}/>;
  if (admin && user.role !== 'admin') {
    return <section className="empty-state"><h2>Administrator access required</h2>
      <p>Your account does not have store-management permissions.</p><Link className="primary-button" to="/">Return to shop</Link>
    </section>;
  }
  return children;
}
