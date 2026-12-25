# PizzaHub — Server (Express.js)

The PizzaHub API: **all** marketplace business logic lives here —
menu items, orders, role-based admin/vendor/customer APIs, ImgBB
image proxying, and Stripe Checkout + webhooks. Authentication uses
Better Auth JWTs issued by the Next.js client and verified locally
with `jose`; this server uses **no auth library** of its own.

- Live demo (client): _add your deployed client URL here_
- Live API: _add your deployed API URL here_
- Repository: _add your repository URL here_

## Tech stack

- **Express 5** (JavaScript, ESM), **CORS** (`CLIENT_URL`), **dotenv**
- **MongoDB** via a reusable singleton `MongoClient` (never closed per
  request — no `MongoTopologyClosedError`)
- **jose** — `createRemoteJWKSet` + `jwtVerify` JWT middleware
- **Multer** (memory storage) proxying uploads to **ImgBB**
- **Stripe** Checkout Sessions + signature-verified webhooks

## Collections

| Collection | Contents |
| --- | --- |
| `users` | Better Auth users (+ `role`, `isBlocked`, `subscriptionPlan`, `subscriptionExpiresAt`) |
| `menuItems` | Vendor items (`status`: pending/approved/rejected, `isActive`, featured flag) |
| `orders` | Customer orders (pending/accepted/rejected/cancelled) |
| `transactions` | Stripe Premium payments (written only by the webhook) |

Better Auth itself runs **only in `../client`**; the `users`
collection name is kept in sync via `user.modelName = "users"`.

## Auth model (JWT middleware)

1. The client signs in with Better Auth (email/password or Google).
2. For API calls it requests a short-lived JWT from
   `GET /api/auth/token` (Better Auth's JWT plugin, via `jwtClient()`).
3. Express verifies the token with `jose`'s
   `createRemoteJWKSet(AUTH_JWKS_URL)` — i.e.
   `…/api/auth/jwks` — checking issuer/audience.
4. The middleware then **always re-reads the user from MongoDB using
   `payload.sub`**, so `role`, `isBlocked` and `subscriptionPlan`
   come from the database on every request, never from token claims.
   Blocked users get `403` immediately; expired Premium counts as Free.

Reusable guards: `authenticate`, `requireRole(...roles)`,
`requireSubscriptionPlan(...plans)` (`middleware/auth.js`).

## API overview

Public:

- `GET /api/menu` — approved & active items; `search`, `category`,
  `location`, `sort=price_asc|price_desc|latest`
- `GET /api/menu/featured`, `GET /api/menu/locations`
- `GET /api/menu/:id`, `GET /health`

Authenticated (Bearer JWT, role-checked against the DB):

- `GET /api/me`, `GET /api/vendor-only` (example guard)
- Customer: `GET /api/customer/overview`, `GET /api/orders/my`,
  `POST /api/orders`, `PATCH /api/orders/:id/cancel` (pending only)
- Vendor: `GET /api/vendor/overview`, `GET /api/vendor/subscription`,
  menu-item CRUD under `/api/vendor/menu-items` (new items are always
  `pending`; free plan capped at 3 active items), `GET /api/vendor/orders`,
  `PATCH /api/vendor/orders/:id/status` (accept/reject pending, once)
- Admin: `GET /api/admin/overview`, `GET /api/admin/users`
  (search/role/blocked filters), `PATCH /api/admin/users/:id/block`,
  `GET /api/admin/menu-items`, `PATCH …/:id/status` (approve/reject),
  `DELETE …/:id`, `GET /api/admin/transactions` (read-only)
- Uploads: `POST /api/uploads/imgbb` (multipart `image`; keeps
  `IMGBB_API_KEY` server-side)

Order rules enforced server-side: customers only (admins/vendors
rejected), no self-orders, no past delivery dates, and no duplicate
active (pending/accepted) order for the same item + date.

## Stripe (Vendor Premium only)

- `POST /api/vendor/subscription/checkout-session` (vendor JWT)
  creates a Checkout Session for Premium (default $20.00 / 30 days,
  `STRIPE_PREMIUM_PRICE_CENTS`).
- `POST /api/stripe/webhook` verifies the Stripe signature with
  `STRIPE_WEBHOOK_SECRET` over the **raw** body (mounted before
  `express.json()`). On `checkout.session.completed` it upgrades the
  vendor in MongoDB (`subscriptionPlan: "premium"`,
  `subscriptionExpiresAt: +30 days`) and writes a `transactions`
  record — idempotently, keyed by the Stripe session id.

Premium is **never** activated from the frontend redirect; the
client's `/payment/success` page only tells the user to refresh.

For local webhook testing use the Stripe CLI, e.g.
`stripe listen --forward-to localhost:8000/api/stripe/webhook`.

## Environment variables

Copy `.env.example` to `.env` and fill in real values (never commit
secrets). Required variable names:

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `8000`) |
| `CLIENT_URL` | Next.js origin allowed by CORS & used for Stripe redirects |
| `MONGODB_URI` / `MONGODB_DB_NAME` | Same database Better Auth uses |
| `AUTH_JWKS_URL` | e.g. `http://localhost:3000/api/auth/jwks` |
| `AUTH_JWT_ISSUER` / `AUTH_JWT_AUDIENCE` | Optional overrides (default to the JWKS origin) |
| `IMGBB_API_KEY` | ImgBB key, server-side only |
| `STRIPE_SECRET_KEY` | Stripe secret key |
| `STRIPE_WEBHOOK_SECRET` | Webhook signing secret |
| `STRIPE_PREMIUM_PRICE_CENTS` | Optional Premium price (default `2000`) |
| `STRIPE_SUCCESS_URL` / `STRIPE_CANCEL_URL` | Optional redirect overrides |

## Setup

```bash
npm install
cp .env.example .env        # fill in real values
npm run seed                # optional: demo vendors + 8 approved items
npm run dev                 # http://localhost:8000 (node --watch)
# or: npm start
```

To get an **admin** account: sign up normally, then promote the user
in MongoDB (`db.users.updateOne({email}, {$set:{role:"admin"}})`).
Signup can never create admins (`customer`/`vendor` only).

## Scripts

```bash
npm run dev    # watch mode
npm start      # production
npm run seed   # demo data (idempotent for its demo vendors)
```

## Challenge notes

- **Advanced search/sort**: `GET /api/menu` supports case-insensitive
  name search plus exact `category`/`location` filters and
  `price_asc`/`price_desc`/`latest` sorting over approved & active
  items only, so the public UI stays fast and consistent.
- **JWT middleware**: remote JWKS verification with `jose`, followed
  by a mandatory MongoDB re-read of the user by `payload.sub` on
  every request — role, block state and subscription are always the
  database's current truth, not stale token claims. A singleton
  `MongoClient` (shared connect promise, closed only on graceful
  shutdown) prevents `MongoTopologyClosedError` under load.
- **Stripe webhook as the only Premium activator**, with signature
  verification and idempotent transaction recording.
