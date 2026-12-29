# NovaCart — Three-Tier Store

NovaCart is a responsive React + Vite storefront backed by an Express API and MySQL. It supports accounts and profile management, product search and details, ratings and reviews, a persistent browser cart and wishlist, server-backed address books, coupons, order tracking, customer and admin dashboards, cash on delivery, and optional hosted checkout through Razorpay or Stripe.

This is a runnable store starter, not a fully production-ready commerce business. Online payments stay disabled until provider credentials and signed webhooks are configured. The default flat delivery fee is ₹100 and can be changed by an admin. Taxes, returns, customer support, operational policies, and production hardening still need business-specific setup.

## Requirements

- Node.js 20+
- npm
- MySQL 8 (or Docker Desktop)

## Run with Docker

1. Copy `backend/.env.example` to `backend/.env`.
2. Set a unique `JWT_SECRET` of at least 24 characters.
3. Run:

```bash
docker compose up --build
```

Open the storefront at http://localhost:5173 and the API health check at http://localhost:5000/api/health.

The database is initialized from `database/init.sql` when the MySQL data volume is created for the first time.

## Run with local Node.js and MySQL

1. Create a MySQL database and user, then initialize the database with `database/init.sql`.
2. Copy `backend/.env.example` to `backend/.env`; set the database values and a unique `JWT_SECRET`.
3. In one terminal:

```bash
cd backend
npm install
npm run dev
```

4. In another terminal:

```bash
cd frontend
npm install
npm run dev
```

If you already have a NovaCart database from an earlier version, apply the migrations in order, once each:

```bash
mysql -u root -p novacart < database/migrations/002-checkout-payments.sql
mysql -u root -p novacart < database/migrations/003-customer-admin-features.sql
```

The 003 migration preserves existing order totals and assigns all existing accounts the customer role. Back up your database before applying migrations.

## Checkout and payments

Cash on delivery is available without a payment-provider account. Razorpay and Stripe are returned as unavailable by `/api/payments/methods` until their API and webhook secrets are set. The storefront only lets customers select a configured method.

Use provider **test-mode** credentials while developing. Do not commit credentials or paste them into source files:

| Environment variable | Purpose |
|---|---|
| `RAZORPAY_KEY_ID` | Public Razorpay checkout key |
| `RAZORPAY_KEY_SECRET` | Server-side Razorpay order creation and payment-signature verification |
| `RAZORPAY_WEBHOOK_SECRET` | Verifies Razorpay webhook signatures |
| `STRIPE_SECRET_KEY` | Server-side Stripe Checkout Session creation and lookup |
| `STRIPE_WEBHOOK_SECRET` | Verifies Stripe webhook signatures |
| `FRONTEND_URL` | Storefront base URL used by Stripe redirect URLs |

Configure provider webhook destinations to:

- `https://your-api-domain/api/payments/razorpay/webhook`
- `https://your-api-domain/api/payments/stripe/webhook`

The webhook secrets must match the configured provider endpoints. Stripe checkout is hosted by Stripe; Razorpay checkout is hosted by Razorpay. NovaCart does not receive or store card numbers. When a customer starts an online checkout, stock is reserved for 40 minutes; abandoned or expired sessions release that stock. Provider sessions expire sooner, and signed webhooks plus server-side verification update payment state.

`POST /api/orders` accepts a `paymentMethod` value of `cod`, `razorpay`, or `stripe`. Product prices and available inventory are looked up and locked by the API; client-provided totals are never trusted.
Order totals also include the configured delivery fee and an optional server-validated coupon. Discounts apply to the item subtotal, not the delivery fee. Coupon use is reserved when the order is placed and released if an online payment reservation fails or expires.

## Customer and admin features

- Customers can update their profile, manage up to 20 delivery addresses, review products while signed in, and see order fulfillment progress.
- Reviews are limited to one per customer and product; a customer can edit their own review by submitting again.
- Admins can manage catalog products, order status, coupon activation, review visibility, and the flat delivery fee.
- No coupon codes or admin accounts are seeded. New accounts are always customers.

To grant admin access, first register the intended account, then run this SQL using a trusted database administrator account:

```sql
UPDATE novacart.users
SET role = 'admin'
WHERE email = 'your-admin-email@example.com';
```

Sign out and back in (or refresh the session) to load the assigned role in the storefront. Admin access is also rechecked against the database for every admin API request. Do not expose the database or use this role update from a public application endpoint.

## API endpoints

| Method | Endpoint | Auth | Purpose |
|---|---|---:|---|
| GET | `/api/health` | No | API and database health |
| GET | `/api/products` | No | Search, filter, sort, and paginate active products |
| GET | `/api/products/categories` | No | Active product categories |
| GET | `/api/products/:id` | No | Product details and current stock |
| POST | `/api/auth/register` | No | Create an account |
| POST | `/api/auth/login` | No | Sign in |
| GET | `/api/auth/me` | Yes | Validate the current account session |
| PATCH | `/api/auth/me` | Yes | Update profile name and email |
| GET/POST/PUT/DELETE | `/api/addresses` | Yes | Manage owned saved delivery addresses |
| POST | `/api/orders/quote` | No | Calculate shipping and coupon totals using current catalog prices |
| POST | `/api/coupons/validate` | No | Validate a coupon against the current cart |
| GET | `/api/products/:id/reviews` | No | List visible product reviews |
| POST | `/api/products/:id/reviews` | Yes | Create or update the signed-in customer's review |
| GET | `/api/payments/methods` | No | List available checkout methods |
| POST | `/api/orders` | Yes | Validate stock and place an order or start hosted checkout |
| GET | `/api/orders/my` | Yes | List the signed-in user's orders |
| GET | `/api/orders/:id` | Yes | Read one owned order |
| POST | `/api/payments/razorpay/verify` | Yes | Verify a Razorpay payment signature |
| POST | `/api/payments/stripe/confirm` | Yes | Confirm a Stripe Checkout Session server-side |
| POST | `/api/payments/retry` | Yes | Resume an unexpired online payment |
| POST | `/api/payments/razorpay/webhook` | Provider signature | Process signed Razorpay events |
| POST | `/api/payments/stripe/webhook` | Provider signature | Process signed Stripe events |
| GET | `/api/admin/*` | Admin | Admin dashboard, products, orders, coupons, reviews, and settings |

### Example order request

```json
{
  "items": [
    { "productId": 1, "quantity": 2 },
    { "productId": 2, "quantity": 1 }
  ],
  "paymentMethod": "cod",
  "shippingAddress": {
    "fullName": "Demo User",
    "phone": "9999999999",
    "line1": "12 Example Road",
    "city": "Mumbai",
    "state": "Maharashtra",
    "postalCode": "400001",
    "country": "India"
  }
}
```

## Production checklist

- Use HTTPS, a managed secret store, a strong unique `JWT_SECRET`, secure session handling, and narrowly scoped CORS.
- Configure real payment accounts and webhook URLs; test success, failure, expiry, retries, refunds, and reconciliation before accepting money.
- Configure tax rules, return/refund policy, order notifications, customer support, and payment refund/reconciliation workflows.
- Promote admin accounts deliberately and test admin permissions, coupon limits, address ownership, and order transitions before launch.
- Use a persistent production database, tested migrations and backups, centralized logs/monitoring, and a deployment pipeline.
- Do not expose MySQL publicly. For AWS, use private RDS subnets and allow access only from the backend security group.

## AWS deployment mapping

- Frontend build (`npm run build`) → private S3 origin + CloudFront (prefer Origin Access Control).
- Backend container/service → ECS/EC2 behind an Application Load Balancer.
- Database → RDS MySQL in private database subnets.
- Secrets → AWS Secrets Manager or SSM Parameter Store.
- Optional CI/CD → GitHub Actions with AWS OIDC.

See the [full AWS deployment guide](docs/aws-deployment.md) for network/security groups, RDS initialization, ECS/ECR setup, CloudFront/S3 deployment, DNS/TLS, payment webhooks, and release steps.
