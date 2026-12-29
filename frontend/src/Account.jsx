import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, MapPin, PackageCheck, Plus, Trash2 } from 'lucide-react';
import api from './api';
import { useStore } from './store';

const emptyAddress = {
  label: 'Home', fullName: '', phone: '', line1: '', city: '', state: '',
  postalCode: '', country: 'India', isDefault: false
};

function addressForm(address) {
  return {
    label: address.label || 'Home',
    fullName: address.full_name || '',
    phone: address.phone || '',
    line1: address.line1 || '',
    city: address.city || '',
    state: address.state || '',
    postalCode: address.postal_code || '',
    country: address.country || 'India',
    isDefault: Boolean(address.is_default)
  };
}

export default function Account() {
  const { user, updateUser, wishlist } = useStore();
  const [profile, setProfile] = useState({ name: user.name, email: user.email, currentPassword: '' });
  const [addresses, setAddresses] = useState([]);
  const [orders, setOrders] = useState([]);
  const [address, setAddress] = useState(emptyAddress);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([api.get('/addresses'), api.get('/orders/my')])
      .then(([addressResponse, orderResponse]) => {
        if (active) {
          setAddresses(addressResponse.data.addresses);
          setOrders(orderResponse.data.orders);
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.response?.data?.message || 'Could not load your account details.');
      });
    return () => { active = false; };
  }, []);

  const saveProfile = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.patch('/auth/me', profile);
      updateUser(data.user);
      setProfile((current) => ({ ...current, currentPassword: '' }));
      setNotice('Your profile was updated.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not update your profile.');
    } finally {
      setBusy(false);
    }
  };

  const saveAddress = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const endpoint = editingId ? `/addresses/${editingId}` : '/addresses';
      const { data } = editingId
        ? await api.put(endpoint, address)
        : await api.post(endpoint, address);
      setAddresses(data.addresses);
      setAddress(emptyAddress);
      setEditingId(null);
      setNotice(editingId ? 'Address updated.' : 'Address saved.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not save this address.');
    } finally {
      setBusy(false);
    }
  };

  const deleteAddress = async (id) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await api.delete(`/addresses/${id}`);
      setAddresses(data.addresses);
      if (editingId === id) {
        setAddress(emptyAddress);
        setEditingId(null);
      }
      setNotice('Address removed.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Could not remove this address.');
    } finally {
      setBusy(false);
    }
  };

  return <section className="account-page">
    <span className="eyebrow">YOUR ACCOUNT</span>
    <h1>Customer dashboard</h1>
    {error && <p className="error-message" role="alert">{error}</p>}
    {notice && <p className="success-message" role="status">{notice}</p>}
    <div className="dashboard-stats">
      <article><PackageCheck/><strong>{orders.length}</strong><span>Orders</span></article>
      <article><MapPin/><strong>{addresses.length}</strong><span>Saved addresses</span></article>
      <article><ArrowRight/><strong>{wishlist.length}</strong><span>Saved items</span></article>
    </div>
    {user.role === 'admin' && <p><Link className="secondary-button" to="/admin">Open store admin dashboard <ArrowRight size={14}/></Link></p>}
    <div className="account-columns">
      <div>
        <form className="checkout-form account-panel" onSubmit={saveProfile}>
          <h2>Profile details</h2>
          <label>Full name
            <input required minLength="2" maxLength="120" value={profile.name}
              onChange={(event) => setProfile({ ...profile, name: event.target.value })}/>
          </label>
          <label>Email address
            <input required type="email" value={profile.email}
              onChange={(event) => setProfile({ ...profile, email: event.target.value })}/>
          </label>
          {profile.email !== user.email && <label>Current password (required to change email)
            <input required type="password" autoComplete="current-password" value={profile.currentPassword}
              onChange={(event) => setProfile({ ...profile, currentPassword: event.target.value })}/>
          </label>}
          <button className="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
        </form>

        <section className="account-panel">
          <div className="account-panel-heading"><h2>Recent orders</h2><Link to="/orders">View all <ArrowRight size={14}/></Link></div>
          {orders.length ? orders.slice(0, 3).map((order) => <Link className="account-order" to="/orders" key={order.id}>
            <strong>Order #{order.id}</strong><span>{order.status.replace('_', ' ')}</span>
            <b>{new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(Number(order.total_amount))}</b>
          </Link>) : <p className="muted-copy">Your orders will appear here after checkout.</p>}
        </section>
      </div>

      <div className="account-panel">
        <h2>Saved delivery addresses</h2>
        {addresses.length ? <div className="address-list">{addresses.map((item) => <article className="address-card" key={item.id}>
          <div><strong>{item.label}{item.is_default ? ' · Default' : ''}</strong>
            <span>{item.full_name} · {item.phone}</span>
            <span>{item.line1}, {item.city}, {item.state} {item.postal_code}, {item.country}</span>
          </div>
          <div className="address-actions">
            <button type="button" className="secondary-button" onClick={() => {
              setEditingId(item.id);
              setAddress(addressForm(item));
            }}>Edit</button>
            <button type="button" className="icon-button" disabled={busy} onClick={() => deleteAddress(item.id)}
              aria-label={`Delete ${item.label} address`}><Trash2 size={16}/></button>
          </div>
        </article>)}</div> : <p className="muted-copy">Save an address to speed up your next checkout.</p>}
        <form className="address-form" onSubmit={saveAddress}>
          <h3>{editingId ? 'Edit address' : 'Add an address'}</h3>
          <label>Address label
            <input required maxLength="80" value={address.label}
              onChange={(event) => setAddress({ ...address, label: event.target.value })}/>
          </label>
          <div className="form-grid">
            <label>Full name<input required maxLength="120" value={address.fullName} onChange={(event) => setAddress({ ...address, fullName: event.target.value })}/></label>
            <label>Phone<input required type="tel" maxLength="30" value={address.phone} onChange={(event) => setAddress({ ...address, phone: event.target.value })}/></label>
            <label className="wide">Address<input required maxLength="255" value={address.line1} onChange={(event) => setAddress({ ...address, line1: event.target.value })}/></label>
            <label>City<input required maxLength="100" value={address.city} onChange={(event) => setAddress({ ...address, city: event.target.value })}/></label>
            <label>State<input required maxLength="100" value={address.state} onChange={(event) => setAddress({ ...address, state: event.target.value })}/></label>
            <label>Postal code<input required maxLength="20" value={address.postalCode} onChange={(event) => setAddress({ ...address, postalCode: event.target.value })}/></label>
            <label>Country<input required maxLength="100" value={address.country} onChange={(event) => setAddress({ ...address, country: event.target.value })}/></label>
          </div>
          <label className="remember-address">
            <input type="checkbox" checked={address.isDefault} onChange={(event) => setAddress({ ...address, isDefault: event.target.checked })}/>
            <span><strong>Set as my default address</strong></span>
          </label>
          <div className="form-actions">
            <button className="primary-button" disabled={busy}>{editingId ? 'Update address' : <><Plus size={16}/> Save address</>}</button>
            {editingId && <button type="button" className="secondary-button" onClick={() => {
              setEditingId(null);
              setAddress(emptyAddress);
            }}>Cancel</button>}
          </div>
        </form>
      </div>
    </div>
  </section>;
}
