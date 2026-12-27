# Wapify — Multi-Tenant WhatsApp API

Unofficial multi-tenant WhatsApp REST API built with Node.js, Express, EJS, Tailwind CSS, and `whatsapp-web.js`. MySQL is used for application data in development, tests, and production, with dedicated WhatsApp worker processes for browser sessions.

## Production Docker Compose Deployment

The Compose stack runs MySQL, one API service, and two WhatsApp workers. Each worker has its own persistent Chromium profile and cache volumes. Accounts are assigned to the least-loaded online worker and remain assigned to it, so no two workers open the same WhatsApp profile. Worker ports remain private to the Compose network; only the API port and loopback-bound MySQL port are published to the host.

1. Copy `.env.example` to `.env`.
2. Set `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `JWT_SECRET` (at least 32 characters), and `WORKER_SHARED_TOKEN` to independently generated secrets (for example, generate hex values with `openssl rand -hex 32`). Set the super-admin credentials if you want the initial admin account seeded. Compose refuses to start while required values are blank.
3. Start the stack:

```bash
docker compose up -d --build
```

The API is exposed on `http://localhost:5050`. Set `APP_URL` to the public HTTPS origin and put a TLS reverse proxy in front of it for public production access. Inspect startup and worker health with `docker compose ps` and `docker compose logs -f app whatsapp-worker-1 whatsapp-worker-2`.

The database port is bound only to `127.0.0.1` on host port `MYSQL_HOST_PORT` (default `3307`), avoiding the usual host MySQL port `3306`. The application and workers use MySQL's internal Compose port `3306`. Before the API becomes healthy, it creates the schema and idempotently seeds the default plans (and the optional super-admin when configured); running only `docker compose up database` creates the empty database but does not run application seeding.

For this single-host setup, the Compose stack does not require MySQL TLS. The API and workers enable `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` to support `caching_sha2_password` without TLS. This trusts a key fetched over the Docker network; use this only while the Compose network is private and trusted. The MySQL host port remains bound to loopback. For shared or untrusted networks, configure TLS with a trusted CA (`DB_SSL_CA`) and leave public-key retrieval disabled.

The pricing page displays monthly and annual prices based on the configured monthly plan rates. Monthly plans are one-time 30-day purchases. Annual prices are 20% off and cover a one-time 12-month term. Checkout uses Paystack Inline; the app records each pending payment, verifies the transaction server-side, checks its reference, amount, and currency, and only then activates the plan. A signed `charge.success` webhook is also supported for reliable fulfillment if the customer closes the page.

Set `PAYSTACK_MODE=live`, `PAYSTACK_CURRENCY=KES`, `PAYSTACK_PUBLIC_KEY`, and `PAYSTACK_SECRET_KEY` in `.env` (or the production server's `.env`). Live mode is the default and processes real payments, so provide matching `pk_live_` and `sk_live_` keys before enabling checkout. Keep the secret key server-side; only the public key is sent to the browser. In Paystack's live settings, set the callback URL to `https://wapify.chedcodes.com/api/paystack/callback` and the webhook URL to `https://wapify.chedcodes.com/api/paystack/webhook`; set `PAYSTACK_WEBHOOK_SECRET` to the live webhook signing secret. The inline checkout verifies payment server-side and redirects to the client dashboard after confirmation; the callback endpoint is a redirect fallback, while the webhook handles asynchronous confirmation. To test instead, explicitly set `PAYSTACK_MODE=test` and use test keys and test-mode callback/webhook configuration.

The admin console includes lifetime and current-month successful-payment totals, a paginated transaction history (including pending and failed attempts), and paginated successful totals by user. The seeded `Test Package` costs KES 5 for 30 days and includes one WhatsApp instance. It is monthly-only and hidden from public pricing by default; super admins can toggle its public availability. When enabled, anyone can purchase it through live checkout, so hide it outside short testing windows. Super admins can still assign it manually while it is hidden.

The database and WhatsApp profiles are persisted in named volumes. Back up `mysql_data` and both `wwebjs_auth_worker_*` volumes; treat the auth volumes as credentials. The app image excludes local `.env`, SQLite data, and local WhatsApp profiles. This Compose layout starts with a new MySQL database; it does not migrate an existing SQLite database or copy existing WhatsApp sessions.

The initial layout is for a single VPS. Add workers only as distinct Compose services with unique `WHATSAPP_WORKER_ID` values and their own auth/cache volumes; do not use `docker compose --scale` on a worker service, because that would duplicate its identity and profile volume. Existing accounts stay assigned to their original worker, so a failed worker must return with its persistent profile volume. For multi-host/high-availability deployments, use managed MySQL and an orchestrator with persistent worker storage and an internal network shared by the API and workers.

## Features

- **Email & Password Authentication**: Users register and log in with JWT authentication.
- **Multi-Account WhatsApp Pairing**: Each user can connect multiple WhatsApp accounts via QR code (`whatsapp-web.js` `LocalAuth`).
- **Per-Account API Keys**: Every connected WhatsApp account gets its own unique API key (`wa_...`) and users can view their total/connected account counts.
- **Programmatic Messaging API**: Send WhatsApp messages directly from code using `x-api-key`.
- **Super Admin Dashboard API**: Super admin can inspect platform-wide stats, all users, all WhatsApp accounts, message logs, and real-time activity logs.

## Local Development & Testing

Local development and tests require MySQL. To run a local MySQL 8.4 service with Docker Compose:

1. Copy `.env.example` to `.env` and set `DB_PASSWORD` and `MYSQL_ROOT_PASSWORD` to local development passwords.
2. Start the database:
   ```bash
   docker compose up -d database
   ```
   MySQL is available on `127.0.0.1:3307` by default; the database service uses the `DB_NAME`, `DB_USER`, and `DB_PASSWORD` settings from `.env`. Set `DB_PORT=3307` in `.env` when running the Node app on the host (the app container uses internal port `3306`).
   When running the Node app on the host against this non-TLS Compose database, set `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` in the local `.env`; keep this limited to the trusted local machine.
3. Install dependencies and start the server:
   ```bash
   npm install
   npm run dev
   ```
   The application creates the required tables in MySQL on startup and seeds the default plans and, when configured, the `super_admin` user.
4. Run automated tests with:
   ```bash
   npm test
   ```

For an already installed local MySQL server, development and test startup creates `DB_NAME` if it does not exist, then creates the tables and seeds the default plans. A local `root` account with an empty password can be used for development only; production rejects root and requires a password.

## Database configuration

MySQL is the only supported database. Configure `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` when running outside Compose. Use a dedicated database and account for tests to avoid mixing test records with development data. Production startup requires a dedicated non-root database user, a non-empty database password, and a `JWT_SECRET` of at least 32 characters.

## API Endpoints

### Auth
- `POST /api/auth/register` — `{ "email": "user@example.com", "password": "password123" }`
- `POST /api/auth/login` — `{ "email": "user@example.com", "password": "password123" }`
- `GET /api/auth/me` — Returns profile and `{ totalAccounts, connectedAccounts }` (requires `Authorization: Bearer <jwt>`)

### WhatsApp Accounts (requires `Authorization: Bearer <jwt>`)
- `GET /api/accounts` — Returns `{ totalAccounts, connectedCount, accounts }` (each with `api_key`, `status`, `phone_number`)
- `POST /api/accounts` — Creates a new WhatsApp account session and generates its API key (`{ "label": "Support Line" }`)
- `GET /api/accounts/:id/qr` — Returns `{ status, qrDataUrl, phoneNumber }` for scanning with WhatsApp
- `POST /api/accounts/:id/regenerate-key` — Rotates the account's API key
- `DELETE /api/accounts/:id` — Disconnects and deletes the WhatsApp account

### Messaging API (requires `x-api-key: <account_api_key>`)
- `GET /api/v1/messages/status` — Check connection status of the WhatsApp account
- `POST /api/v1/messages/send` — Send a message:
  ```json
  {
    "to": "15551234567",
    "message": "Hello from our WhatsApp API!"
  }
  ```

Example in Node.js (`fetch`):
```js
const res = await fetch('http://localhost:3000/api/v1/messages/send', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': 'wa_your_account_api_key',
  },
  body: JSON.stringify({
    to: '15551234567',
    message: 'Hello from code!',
  }),
});
const data = await res.json();
console.log(data);
```

### Super Admin (requires `Authorization: Bearer <super_admin_jwt>`)
- `GET /api/admin/overview` — Platform stats (`totalUsers`, `totalAccounts`, `connectedAccounts`, `totalMessages`, `sentMessages`, `failedMessages`) and recent activity
- `GET /api/admin/users` — All users with account counts
- `GET /api/admin/accounts` — All WhatsApp accounts across all users
- `GET /api/admin/activity` — Filterable activity log stream (`?action=...&userId=...&limit=50&offset=0`)
- `GET /api/admin/messages` — All message logs across the platform
