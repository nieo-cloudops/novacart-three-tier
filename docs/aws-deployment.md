# Deploy NovaCart on AWS

This guide deploys the current NovaCart React/Vite storefront, Express API, and MySQL database as:

```text
Browser ── HTTPS ── CloudFront ── private S3 bucket (Vite build)
   │
   └── HTTPS ── Application Load Balancer ── ECS Fargate (Express API)
                                                │
                                                ├── private RDS for MySQL
                                                └── NAT Gateway ── payment providers
```

Use separate DNS names, for example `shop.example.com` and `api.example.com`. This guide uses AWS Console for infrastructure setup and AWS CLI/Docker for repeatable deployments. Replace every example name and domain with your own.

## Important project-specific notes

- Do **not** deploy the repository's `docker-compose.yml` as production infrastructure. It contains local development passwords, exposes MySQL, and runs the Vite development server.
- Do **not** use `frontend/Dockerfile` for production. It runs `vite --host`; production should serve the compiled `frontend/dist` files from private S3 through CloudFront.
- Build the frontend with the production API URL. `VITE_API_URL` is compiled into the JavaScript bundle and changing it in an ECS task definition will not change an already-built frontend.
- The backend reads its settings from environment variables. Do not copy `backend/.env` to AWS or commit credentials.
- A fresh database uses `database/init.sql`. An existing earlier NovaCart database needs the migrations described below instead.
- The MySQL connection in this project does not currently explicitly configure TLS. Keep RDS private and security-group-restricted; if your compliance requirements require verified TLS from the Node process to RDS, add and test MySQL CA/TLS configuration in `backend/src/config/db.js` before go-live.
- The current browser app stores bearer tokens in `localStorage`, and Express's rate limiter is process-local. Review the session-storage/XSS risk before handling valuable accounts, and add an edge/WAF or shared rate-limit strategy if you need limits shared across multiple ECS tasks.
- Seed product images currently use external URLs. Replace them with images you own or are licensed to use, hosted in S3/CloudFront, before treating the catalog as production content.

## 1. Prepare the AWS account

1. Choose one AWS Region close to your customers and keep ECR, ECS, RDS, and the Application Load Balancer in that Region.
2. Set an AWS Budget and billing alert before creating resources. NAT Gateways, load balancers, RDS, and data transfer can create ongoing charges.
3. Use an IAM Identity Center or an appropriately scoped IAM role for administration. Avoid using root credentials for routine work and do not create long-lived access keys for the application.
4. Install and configure:
   - AWS CLI v2
   - Docker Desktop with Buildx
   - Node.js/npm for the frontend build
   - MySQL client for database initialization/migrations
5. Sign in to the AWS CLI using your organization’s approved method. For IAM Identity Center, use `aws configure sso`, then `aws sso login`.

Set these PowerShell variables for the commands in this guide:

```powershell
$env:AWS_REGION = 'ap-south-1'
$env:AWS_ACCOUNT_ID = '123456789012'
$env:IMAGE_TAG = 'release-20261229-1'
$env:API_HOST = 'api.example.com'
$env:SHOP_HOST = 'shop.example.com'
```

Confirm the CLI is using the intended account and Region:

```powershell
aws sts get-caller-identity
aws configure get region
```

## 2. Create the network

In the VPC console, create a VPC with at least two Availability Zones:

- Public subnets for the internet-facing Application Load Balancer.
- Private application subnets for ECS Fargate tasks.
- Private database subnets for RDS, with a DB subnet group covering both AZs.
- An Internet Gateway for public subnets.
- NAT Gateway egress for private application subnets. The API needs outbound HTTPS access to Stripe/Razorpay when online payments are enabled. For higher availability, use a NAT Gateway in each AZ; a single NAT Gateway is cheaper but is an AZ dependency.

Create separate security groups:

| Security group | Inbound rules |
|---|---|
| `novacart-alb-sg` | TCP 443 from the internet; optionally TCP 80 only to redirect to HTTPS |
| `novacart-api-sg` | TCP 5000 only from `novacart-alb-sg` |
| `novacart-db-sg` | TCP 3306 only from `novacart-api-sg` |

Do not allow `0.0.0.0/0` or `::/0` into the database security group. The ECS tasks should not receive public IP addresses.

## 3. Create and initialize RDS MySQL

In **RDS → Databases → Create database**:

1. Choose MySQL 8.4 if it is offered in your Region and supported by your selected instance; otherwise choose a supported MySQL 8.0 release.
2. Use a production-appropriate Multi-AZ configuration for production. A single-AZ instance is cheaper but has lower availability.
3. Set the initial database name to `novacart`, or leave it blank because `database/init.sql` creates it.
4. Keep **Public access** disabled.
5. Select the DB subnet group and `novacart-db-sg`.
6. Enable storage encryption, automated backups, and deletion protection for production.
7. Store the RDS master credentials in AWS Secrets Manager. Do not use the master user as the application's DB user.

Record the RDS endpoint hostname. It becomes `DB_HOST`; the port is normally `3306`.

### Initialize a new database

Run initialization from a trusted machine that has network access to the private RDS instance. One practical option is a temporary SSM-managed EC2 instance in the VPC:

1. Create a small EC2 instance in a private subnet with Systems Manager enabled and an instance role for SSM.
2. Temporarily allow `3306` from that instance's security group to `novacart-db-sg`.
3. Connect with **Systems Manager Session Manager**, not a public SSH rule.
4. Run the MySQL client from that host, or use SSM port forwarding and a local MySQL client.
5. Run `database/init.sql` **once** against the new RDS instance. It creates all current tables, the default `shipping_fee` setting of `100.00`, and sample products; it does not create active coupon codes or admin accounts.
6. Remove the temporary migration-host ingress rule when finished.

For local port forwarding, the EC2 instance must be registered with Systems Manager and able to reach RDS. Run this in one PowerShell terminal, replacing the instance ID and RDS endpoint:

```powershell
$env:SSM_INSTANCE_ID = 'i-0123456789abcdef0'
$env:RDS_ENDPOINT = 'novacart.xxxxxx.ap-south-1.rds.amazonaws.com'
$parameters = @{
  host = @($env:RDS_ENDPOINT)
  portNumber = @('3306')
  localPortNumber = @('3307')
} | ConvertTo-Json -Compress

aws ssm start-session `
  --target $env:SSM_INSTANCE_ID `
  --document-name AWS-StartPortForwardingSessionToRemoteHost `
  --parameters $parameters `
  --region $env:AWS_REGION
```

Keep that session open. In a second terminal at the repository root, piped SQL can be sent to a local MySQL client:

```powershell
Get-Content -Raw .\database\init.sql |
  mysql.exe --host=127.0.0.1 --port=3307 --user=<RDS_MASTER_USER> --password
```

The client prompts for the master password. Do not put the password in the command line.

### Existing NovaCart database

Back up the source database before moving it. Migrate data separately from the fresh-install path; do not run `database/init.sql` over a production database as a substitute for a backup/restore.

For a database that has the original base schema but not the newer checkout schema, apply these files **once, in order**, from a host with private RDS access:

1. `database/migrations/002-checkout-payments.sql`
2. `database/migrations/003-customer-admin-features.sql`

If migration 002 has already been applied, run only migration 003. Migration 003 preserves previous order totals and assigns existing accounts the customer role. These SQL migrations do not maintain a migration-history table; record which migration was applied and never re-run a completed migration.

### Create the least-privilege application user

After schema initialization, create a separate DB user using the RDS master account. Generate a unique password and save it directly as a Secrets Manager secret; do not paste it into source code.

```sql
CREATE USER 'novacart_app'@'%' IDENTIFIED BY 'REPLACE_WITH_A_GENERATED_PASSWORD';
GRANT SELECT, INSERT, UPDATE, DELETE ON novacart.* TO 'novacart_app'@'%';
```

Use this user for ECS `DB_USER`/`DB_PASSWORD`. Keep the RDS master credentials out of the task definition.

## 4. Store application secrets

In **Secrets Manager**, create individual secrets for:

- `novacart/prod/db-password`
- `novacart/prod/jwt-secret` — generate at least 32 random bytes; do not reuse a local or provider secret
- `novacart/prod/razorpay-key-secret`
- `novacart/prod/razorpay-webhook-secret`
- `novacart/prod/stripe-secret-key`
- `novacart/prod/stripe-webhook-secret`

Only create payment secrets if the corresponding provider is being enabled. The Razorpay key ID is returned to the browser and is not equivalent to the key secret; keep provider values out of the repository regardless.

Create an ECS **task execution role** with the standard `AmazonECSTaskExecutionRolePolicy` and a narrowly scoped inline policy allowing `secretsmanager:GetSecretValue` for only the secrets listed above. ECS uses the execution role to resolve task-definition secrets. The application does not currently call AWS APIs itself, so its task role can remain minimal.

The secret-access statement should name only your exact secret ARNs (including the generated suffix), for example:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "secretsmanager:GetSecretValue",
    "Resource": [
      "arn:aws:secretsmanager:ap-south-1:123456789012:secret:novacart/prod/db-password-*",
      "arn:aws:secretsmanager:ap-south-1:123456789012:secret:novacart/prod/jwt-secret-*"
    ]
  }]
}
```

Add the provider-secret ARNs only when enabling those payment providers. If the secrets use a customer-managed KMS key, grant `kms:Decrypt` on only that key as well.

## 5. Build and push the API image to ECR

Create an ECR repository once:

```powershell
aws ecr create-repository `
  --repository-name novacart-api `
  --image-tag-mutability IMMUTABLE `
  --image-scanning-configuration scanOnPush=true `
  --region $env:AWS_REGION
```

Build for Linux x86-64 (the ECS task definition below uses that architecture), authenticate, and push a versioned image:

```powershell
$env:ECR_URI = "$($env:AWS_ACCOUNT_ID).dkr.ecr.$($env:AWS_REGION).amazonaws.com/novacart-api"
aws ecr get-login-password --region $env:AWS_REGION |
  docker login --username AWS --password-stdin $env:ECR_URI

docker buildx build `
  --platform linux/amd64 `
  --tag "$($env:ECR_URI):$($env:IMAGE_TAG)" `
  --push `
  .\backend
```

The backend Dockerfile starts the production API with `npm start` and listens on port `5000`.

## 6. Create the API load balancer and ECS service

### Application Load Balancer

1. Create an **internet-facing Application Load Balancer** in the two public subnets using `novacart-alb-sg`.
2. Create an IP target group for the API, protocol HTTP, port `5000`, in the same VPC.
3. Set the target health check path to `/api/health`, success code `200`, and a suitable grace period for new tasks.
4. Add an HTTPS listener on port `443` with an ACM certificate for `api.example.com`.
5. Optionally add an HTTP listener on port `80` that redirects to HTTPS.

For an ALB certificate, request the ACM certificate in the same Region as the ALB and complete DNS validation.

### ECS cluster and task definition

1. Create an ECS cluster using the Fargate capacity provider.
2. Create a CloudWatch log group such as `/ecs/novacart-api` and set a retention period.
3. Register a Fargate task definition with:
   - Linux/x86-64
   - A starting size such as `0.5 vCPU / 1 GB` for a small test deployment; size it from load testing
   - The pushed ECR image tag
   - Container port `5000`
   - The ECS task execution role created above
   - CloudWatch `awslogs` logging
   - Plain environment variables listed below
   - Secret references for passwords and provider secrets

Set these container environment variables:

| Variable | Value |
|---|---|
| `PORT` | `5000` |
| `NODE_ENV` | `production` |
| `DB_HOST` | RDS endpoint hostname |
| `DB_PORT` | `3306` |
| `DB_NAME` | `novacart` |
| `DB_USER` | `novacart_app` |
| `CORS_ORIGIN` | `https://shop.example.com` (exact storefront origin; no path or trailing slash) |
| `FRONTEND_URL` | `https://shop.example.com` |
| `JWT_EXPIRES_IN` | `1d`, or the desired supported JWT duration |

Map `DB_PASSWORD` and `JWT_SECRET` from Secrets Manager. Map the Razorpay/Stripe secrets only when enabling those providers. Set `RAZORPAY_KEY_ID` as an environment value or managed secret when Razorpay is configured.

### ECS service

Create an ECS service from the task definition:

- Launch type/capacity provider: Fargate.
- Subnets: private application subnets.
- Public IP: disabled.
- Security group: `novacart-api-sg`.
- Load balancer: attach the API container's port `5000` to the target group created above.
- Desired count: at least `2` for production availability; `1` is suitable only for a cost-conscious test environment.
- Enable the ECS deployment circuit breaker with rollback.
- Add CPU/memory-based service autoscaling after observing real traffic.

The ALB terminates public TLS. Its security group is the only inbound path to port `5000`; do not open port `5000` to the internet.

## 7. Publish the frontend to private S3 and CloudFront

### Create the S3 origin

1. Create a dedicated S3 bucket for the built site in your chosen Region.
2. Keep **Block Public Access** enabled. Do not enable S3 static website hosting for this architecture.
3. Enable default encryption and bucket versioning.
4. Create a CloudFront distribution with the S3 bucket as an origin and configure **Origin Access Control (OAC)**. Allow CloudFront to update the bucket policy so only that distribution can read the objects.
5. Set the default root object to `index.html` and redirect viewer HTTP requests to HTTPS.
6. Add a custom domain such as `shop.example.com` and attach an ACM certificate issued in **us-east-1** (CloudFront certificates must be in us-east-1).
7. Configure SPA routing so React Router paths such as `/account` and `/products/1` load `index.html`. Use CloudFront custom error responses for S3 `403` and `404` to return `/index.html` with HTTP `200`, or use an equivalent CloudFront Function rewrite. Do not make the S3 bucket public to solve SPA routing.

### Build with the production API URL and upload

From the project directory on Windows PowerShell:

```powershell
Set-Location .\frontend
$env:VITE_API_URL = 'https://api.example.com/api'
npm ci
npm run build

$env:STATIC_BUCKET = 'your-private-novacart-site-bucket'
aws s3 sync .\dist "s3://$($env:STATIC_BUCKET)" --delete
```

Use `--delete` only with the dedicated site bucket: it removes objects that are not in the local build output. Keep S3 Block Public Access enabled.

After upload, invalidate CloudFront's cached `index.html` and SPA paths:

```powershell
$env:CF_DISTRIBUTION_ID = 'E1234567890ABC'
aws cloudfront create-invalidation `
  --distribution-id $env:CF_DISTRIBUTION_ID `
  --paths '/*'
```

For frequent releases, use short cache lifetimes for `index.html` and long-lived immutable caching for hashed `assets/*` files.

## 8. Configure DNS

In Route 53 (or your DNS provider):

- Create an alias/record for `shop.example.com` pointing to the CloudFront distribution.
- Create an alias/record for `api.example.com` pointing to the Application Load Balancer.
- Confirm both certificates are issued and attached to the correct services.

The production origins must match exactly:

- Frontend build: `VITE_API_URL=https://api.example.com/api`
- ECS task: `CORS_ORIGIN=https://shop.example.com`
- ECS task: `FRONTEND_URL=https://shop.example.com`

If you change either hostname, update these values, redeploy the API, rebuild the frontend, and invalidate CloudFront.

## 9. Verify the deployment

From PowerShell:

```powershell
curl.exe -i https://api.example.com/api/health
curl.exe -i https://api.example.com/api/payments/methods
```

The health endpoint should return HTTP `200` and `{"status":"ok","database":"connected"}`. Open `https://shop.example.com` and verify:

1. Product listing, search, product detail, and review loading.
2. Registration, login, profile, and saved-address workflows.
3. Cart quote shows the configured shipping fee; checkout recalculates totals on the server.
4. COD order placement, order history, and status tracking.
5. Admin access only works for an account whose database role is `admin`.
6. Browser developer tools show no CORS, mixed-content, or failed API requests.

### Grant the first admin

Register the intended admin through the deployed storefront. Then, using a trusted database session through the VPC, run:

```sql
UPDATE novacart.users
SET role = 'admin'
WHERE email = 'your-admin-email@example.com';
```

Sign out and back in (or refresh the session) to load the assigned role. Never expose an admin-bootstrap endpoint publicly.

## 10. Enable online payments (optional)

First deploy and test COD. Then configure real provider test-mode credentials in Secrets Manager and map them into the ECS task definition:

- Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`

Configure provider webhook destinations to:

- `https://api.example.com/api/payments/razorpay/webhook`
- `https://api.example.com/api/payments/stripe/webhook`

Use the exact webhook signing secret generated for each endpoint. After rotating or adding a secret, deploy a new ECS task revision. Check `GET /api/payments/methods`; a method is enabled only when the required secrets are present. Test success, failure, cancellation, retry, and expiration using provider test accounts before accepting live payments.

## 11. Deploying later changes

### API changes

1. Back up the database before schema changes.
2. Apply each new SQL migration once, from a private VPC-connected migration host, before deploying code that requires it.
3. Build and push a new versioned ECR image using the commands in section 5.
4. Create a new ECS task-definition revision with the new image tag and update the service to that revision.
5. Wait until the new tasks are healthy in the ALB target group; check ECS events and CloudWatch logs if they are not.

### Frontend changes

1. Set the correct production `VITE_API_URL`.
2. Run `npm ci` and `npm run build` in `frontend`.
3. Sync `frontend/dist` to the private S3 bucket.
4. Invalidate CloudFront, especially after changing configuration baked into the bundle.

## 12. Operations and troubleshooting

- **ALB returns 502/503:** Check ECS service events, task logs, target health, port `5000`, and that the API security group allows traffic from the ALB security group.
- **`/api/health` reports database unavailable:** Check RDS status, endpoint/credentials, DB subnet group, and that RDS ingress permits TCP `3306` from `novacart-api-sg`.
- **Browser CORS errors:** `CORS_ORIGIN` must exactly equal the storefront origin, including `https://`; it must not include `/`.
- **Old API URL in browser:** Rebuild the Vite frontend with the correct `VITE_API_URL`, upload it, and invalidate CloudFront.
- **React Router paths return S3 errors:** Verify CloudFront SPA fallback or function rewrite and keep OAC/private S3 enabled.
- **Online payment methods stay disabled:** Check all provider secrets in the running ECS task definition, then force a new deployment and inspect `/api/payments/methods`.
- **Webhook signatures fail:** Confirm the provider endpoint URL and the matching webhook signing secret. Do not substitute the API key secret for the webhook secret.
- **Database migration fails:** Stop and inspect the exact MySQL error. Do not blindly rerun non-idempotent migration files; restore from backup or correct the migration state first.

Before launch, also configure CloudWatch alarms for unhealthy targets, ECS task restarts, CPU/memory, and RDS storage/connections; retain logs for an appropriate period; test RDS restore from backup; and consider AWS WAF on CloudFront/ALB and AWS Shield protections appropriate to your risk.

## AWS references

- [Amazon ECS on AWS Fargate](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/AWS_Fargate.html)
- [Amazon RDS for MySQL](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_MySQL.html)
- [CloudFront Origin Access Control for S3](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-restricting-access-to-s3.html)
- [Passing Secrets Manager secrets to ECS containers](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-secrets-manager.html)
- [Systems Manager Session Manager](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager.html)
