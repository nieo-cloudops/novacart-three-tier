import { useEffect, useState } from 'react';
import { BarChart3, ClipboardList, Package, Plus, Settings, Star, Tag } from 'lucide-react';
import api from './api';

const tabs = [
  ['overview', 'Overview', BarChart3],
  ['products', 'Products', Package],
  ['orders', 'Orders', ClipboardList],
  ['coupons', 'Coupons', Tag],
  ['reviews', 'Reviews', Star],
  ['settings', 'Settings', Settings]
];

const emptyProduct = { name: '', description: '', category: '', price: '', imageUrl: '', stock: '', isActive: true };
const emptyCoupon = {
  code: '', discountType: 'percent', discountValue: '', minimumSubtotal: '0',
  maxUses: '', startsAt: '', expiresAt: ''
};

const money = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency: 'INR', maximumFractionDigits: 2
}).format(Number(value) || 0);

export default function AdminDashboard() {
  const [tab, setTab] = useState('overview');
  const [dashboard, setDashboard] = useState(null);
  const [products, setProducts] = useState([]);
  const [orders, setOrders] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [reviews, setReviews] = useState([]);
  const [shippingFee, setShippingFee] = useState('100');
  const [productForm, setProductForm] = useState(emptyProduct);
  const [editingProduct, setEditingProduct] = useState(null);
  const [couponForm, setCouponForm] = useState(emptyCoupon);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const loadTab = async (target) => {
    setError('');
    try {
      if (target === 'overview') {
        const { data } = await api.get('/admin/dashboard');
        setDashboard(data);
      } else if (target === 'products') {
        const { data } = await api.get('/admin/products');
        setProducts(data.products);
      } else if (target === 'orders') {
        const { data } = await api.get('/admin/orders');
        setOrders(data.orders);
      } else if (target === 'coupons') {
        const { data } = await api.get('/admin/coupons');
        setCoupons(data.coupons);
      } else if (target === 'reviews') {
        const { data } = await api.get('/admin/reviews');
        setReviews(data.reviews);
      } else if (target === 'settings') {
        const { data } = await api.get('/admin/settings');
        setShippingFee(String(data.shippingFee));
      }
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not load this admin section.');
    }
  };

  useEffect(() => { loadTab(tab); }, [tab]);

  const runAction = async (action, successMessage, refresh = tab) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(successMessage);
      await loadTab(refresh);
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'The requested change could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  const saveProduct = (event) => {
    event.preventDefault();
    const request = editingProduct
      ? api.patch(`/admin/products/${editingProduct}`, productForm)
      : api.post('/admin/products', productForm);
    runAction(async () => {
      await request;
      setEditingProduct(null);
      setProductForm(emptyProduct);
    }, editingProduct ? 'Product updated.' : 'Product added.');
  };

  const saveCoupon = (event) => {
    event.preventDefault();
    runAction(async () => {
      await api.post('/admin/coupons', {
        ...couponForm,
        startsAt: couponForm.startsAt ? new Date(couponForm.startsAt).toISOString() : null,
        expiresAt: couponForm.expiresAt ? new Date(couponForm.expiresAt).toISOString() : null
      });
      setCouponForm(emptyCoupon);
    }, 'Coupon created.');
  };

  if (tab === 'overview' && !dashboard && !error) {
    return <p className="state-message">Loading admin dashboard…</p>;
  }

  return <section className="admin-page">
    <span className="eyebrow">STORE MANAGEMENT</span>
    <h1>Admin dashboard</h1>
    {error && <p className="error-message" role="alert">{error}</p>}
    {notice && <p className="success-message" role="status">{notice}</p>}
    <div className="admin-shell">
      <nav className="admin-tabs" aria-label="Admin sections">
        {tabs.map(([id, label, Icon]) => <button key={id} className={tab === id ? 'active' : ''}
          onClick={() => setTab(id)}><Icon size={16}/>{label}</button>)}
      </nav>
      <div className="admin-content">
        {tab === 'overview' && dashboard && <>
          <div className="dashboard-stats">
            <article><Package/><strong>{dashboard.summary.productCount}</strong><span>Products</span></article>
            <article><ClipboardList/><strong>{dashboard.summary.openOrderCount}</strong><span>Open orders</span></article>
            <article><BarChart3/><strong>{money(dashboard.summary.paidRevenue)}</strong><span>Paid revenue</span></article>
            <article><Settings/><strong>{dashboard.summary.lowStockCount}</strong><span>Low stock</span></article>
          </div>
          <div className="account-panel">
            <h2>Latest orders</h2>
            {dashboard.recentOrders.length ? dashboard.recentOrders.map((order) => <div className="admin-row" key={order.id}>
              <span><strong>#{order.id}</strong> {order.customer_name}<small>{new Date(order.created_at).toLocaleString()}</small></span>
              <span>{order.status.replace('_', ' ')} · {money(order.total_amount)}</span>
            </div>) : <p className="muted-copy">No orders have been placed yet.</p>}
          </div>
        </>}

        {tab === 'products' && <div className="admin-two-column">
          <form className="account-panel admin-form" onSubmit={saveProduct}>
            <h2>{editingProduct ? 'Edit product' : 'Add product'}</h2>
            <label>Product name<input required minLength="2" maxLength="180" value={productForm.name} onChange={(event) => setProductForm({ ...productForm, name: event.target.value })}/></label>
            <label>Description<textarea maxLength="10000" value={productForm.description} onChange={(event) => setProductForm({ ...productForm, description: event.target.value })}/></label>
            <div className="form-grid">
              <label>Category<input required maxLength="100" value={productForm.category} onChange={(event) => setProductForm({ ...productForm, category: event.target.value })}/></label>
              <label>Price (₹)<input required type="number" min="0" step="0.01" value={productForm.price} onChange={(event) => setProductForm({ ...productForm, price: event.target.value })}/></label>
              <label>Stock<input required type="number" min="0" step="1" value={productForm.stock} onChange={(event) => setProductForm({ ...productForm, stock: event.target.value })}/></label>
              <label>Image URL<input type="url" maxLength="500" value={productForm.imageUrl} onChange={(event) => setProductForm({ ...productForm, imageUrl: event.target.value })}/></label>
            </div>
            {editingProduct && <label className="inline-check"><input type="checkbox" checked={productForm.isActive}
              onChange={(event) => setProductForm({ ...productForm, isActive: event.target.checked })}/> Active in storefront</label>}
            <div className="form-actions"><button className="primary-button" disabled={busy}>{editingProduct ? 'Save product' : <><Plus size={16}/> Add product</>}</button>
              {editingProduct && <button type="button" className="secondary-button" onClick={() => { setEditingProduct(null); setProductForm(emptyProduct); }}>Cancel</button>}
            </div>
          </form>
          <div className="admin-list">{products.map((product) => <article className="admin-product" key={product.id}>
            <div><strong>{product.name}</strong><span>{product.category} · {money(product.price)} · {product.stock} in stock</span>
              <small>{product.is_active ? 'Active' : 'Hidden'} · {product.review_count} reviews</small></div>
            <button className="secondary-button" onClick={() => {
              setEditingProduct(product.id);
              setProductForm({
                name: product.name, description: product.description || '', category: product.category,
                price: String(product.price), stock: String(product.stock), imageUrl: product.image_url || '',
                isActive: Boolean(product.is_active)
              });
            }}>Edit</button>
          </article>)}</div>
        </div>}

        {tab === 'orders' && <div className="admin-list">{orders.length ? orders.map((order) => <article className="admin-order" key={order.id}>
          <div className="admin-order-heading"><div><strong>Order #{order.id} · {order.customer_name}</strong><span>{order.customer_email}</span><small>{new Date(order.created_at).toLocaleString()}</small></div>
            <div><strong>{money(order.total_amount)}</strong><span>{order.status.replace('_', ' ')} · {order.payment_method} ({order.payment_status})</span></div></div>
          <p>{order.shipping_full_name} · {order.shipping_city}, {order.shipping_state}</p>
          <ul>{order.items.map((item, index) => <li key={`${order.id}-${index}`}>{item.product_name} × {item.quantity}</li>)}</ul>
          <div className="form-actions">
            {order.status === 'placed' && <button className="secondary-button" disabled={busy} onClick={() => runAction(
              () => api.patch(`/admin/orders/${order.id}/status`, { status: 'processing' }), 'Order moved to processing.'
            )}>Start processing</button>}
            {order.status === 'processing' && <button className="secondary-button" disabled={busy} onClick={() => runAction(
              () => api.patch(`/admin/orders/${order.id}/status`, { status: 'shipped' }), 'Order marked shipped.'
            )}>Mark shipped</button>}
            {order.status === 'shipped' && <button className="secondary-button" disabled={busy} onClick={() => runAction(
              () => api.patch(`/admin/orders/${order.id}/status`, { status: 'delivered' }), 'Order marked delivered.'
            )}>Mark delivered</button>}
            {order.status === 'placed' && order.payment_method === 'cod' && <button className="danger-button" disabled={busy} onClick={() => runAction(
              () => api.patch(`/admin/orders/${order.id}/status`, { status: 'cancelled' }), 'Order cancelled.'
            )}>Cancel order</button>}
          </div>
        </article>) : <p className="muted-copy">No orders found.</p>}</div>}

        {tab === 'coupons' && <div className="admin-two-column">
          <form className="account-panel admin-form" onSubmit={saveCoupon}>
            <h2>Create a coupon</h2>
            <label>Code<input required minLength="3" maxLength="40" value={couponForm.code} onChange={(event) => setCouponForm({ ...couponForm, code: event.target.value.toUpperCase() })}/></label>
            <div className="form-grid">
              <label>Discount type<select value={couponForm.discountType} onChange={(event) => setCouponForm({ ...couponForm, discountType: event.target.value })}>
                <option value="percent">Percent</option><option value="fixed">Fixed amount</option>
              </select></label>
              <label>{couponForm.discountType === 'percent' ? 'Percent off' : 'Amount off (₹)'}<input required type="number" min="0.01" step="0.01" max={couponForm.discountType === 'percent' ? 100 : undefined} value={couponForm.discountValue} onChange={(event) => setCouponForm({ ...couponForm, discountValue: event.target.value })}/></label>
              <label>Minimum subtotal (₹)<input type="number" min="0" step="0.01" value={couponForm.minimumSubtotal} onChange={(event) => setCouponForm({ ...couponForm, minimumSubtotal: event.target.value })}/></label>
              <label>Maximum uses (blank = unlimited)<input type="number" min="1" step="1" value={couponForm.maxUses} onChange={(event) => setCouponForm({ ...couponForm, maxUses: event.target.value })}/></label>
              <label>Starts at<input type="datetime-local" value={couponForm.startsAt} onChange={(event) => setCouponForm({ ...couponForm, startsAt: event.target.value })}/></label>
              <label>Expires at<input type="datetime-local" value={couponForm.expiresAt} onChange={(event) => setCouponForm({ ...couponForm, expiresAt: event.target.value })}/></label>
            </div>
            <button className="primary-button" disabled={busy}><Plus size={16}/> Create coupon</button>
          </form>
          <div className="admin-list">{coupons.length ? coupons.map((coupon) => <article className="admin-product" key={coupon.id}>
            <div><strong>{coupon.code} · {coupon.discount_type === 'percent' ? `${coupon.discount_value}%` : money(coupon.discount_value)} off</strong>
              <span>{coupon.used_count} used{coupon.max_uses ? ` of ${coupon.max_uses}` : ''} · minimum {money(coupon.minimum_subtotal)}</span>
              <small>{coupon.is_active ? 'Active' : 'Inactive'}{coupon.expires_at ? ` · expires ${new Date(coupon.expires_at).toLocaleDateString()}` : ''}</small></div>
            <button className="secondary-button" disabled={busy} onClick={() => runAction(
              () => api.patch(`/admin/coupons/${coupon.id}`, { isActive: !coupon.is_active }),
              coupon.is_active ? 'Coupon deactivated.' : 'Coupon activated.'
            )}>{coupon.is_active ? 'Deactivate' : 'Activate'}</button>
          </article>) : <p className="muted-copy">No coupons yet. Create one to make it available at checkout.</p>}</div>
        </div>}

        {tab === 'reviews' && <div className="admin-list">{reviews.length ? reviews.map((review) => <article className="admin-review" key={review.id}>
          <div><strong>{review.product_name} · {review.rating}/5</strong><span>{review.title} · by {review.customer_name}</span>
            <p>{review.body}</p><small>{review.is_visible ? 'Visible to shoppers' : 'Hidden from shoppers'}</small></div>
          <button className="secondary-button" disabled={busy} onClick={() => runAction(
            () => api.patch(`/admin/reviews/${review.id}/visibility`, { isVisible: !review.is_visible }),
            review.is_visible ? 'Review hidden.' : 'Review restored.'
          )}>{review.is_visible ? 'Hide review' : 'Show review'}</button>
        </article>) : <p className="muted-copy">No customer reviews yet.</p>}</div>}

        {tab === 'settings' && <form className="account-panel admin-settings" onSubmit={(event) => {
          event.preventDefault();
          runAction(() => api.put('/admin/settings/shipping', { shippingFee }), 'Shipping fee saved.');
        }}>
          <h2>Store settings</h2>
          <label>Flat delivery fee (₹)
            <input required type="number" min="0" step="0.01" value={shippingFee} onChange={(event) => setShippingFee(event.target.value)}/>
          </label>
          <p className="muted-copy">This fee is added to each order and recalculated by the API at checkout.</p>
          <button className="primary-button" disabled={busy}>Save delivery fee</button>
        </form>}
      </div>
    </div>
  </section>;
}
