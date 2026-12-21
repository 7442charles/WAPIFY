# Wapify — Multi-Tenant WhatsApp API

Unofficial multi-tenant WhatsApp REST API built with Node.js, Express, EJS, Tailwind CSS, and `whatsapp-web.js`. SQLite is used for local development and tests. Production uses MySQL for shared application data and dedicated WhatsApp worker processes for browser sessions.

## Production Docker Compose Deployment

The Compose stack runs MySQL, one API service, and two WhatsApp workers. Each worker has its own persistent Chromium profile and cache volumes. Accounts are assigned to the least-loaded online worker and remain assigned to it, so no two workers open the same WhatsApp profile. Worker ports and MySQL are private to the Compose network; only the API port is published.

1. Copy `.env.example` to `.env`.
2. Set `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `JWT_SECRET` (at least 32 characters), and `WORKER_SHARED_TOKEN` to independently generated secrets (for example, generate hex values with `openssl rand -hex 32`). Set the super-admin credentials if you want the initial admin account seeded. Compose refuses to start while required values are blank.
3. Start the stack:

```bash
docker compose up -d --build
```

The API is exposed on `http://localhost:5050`. Set `APP_URL` to the public HTTPS origin and put a TLS reverse proxy in front of it for public production access. Inspect startup and worker health with `docker compose ps` and `docker compose logs -f app whatsapp-worker-1 whatsapp-worker-2`.

The database and WhatsApp profiles are persisted in named volumes. Back up `mysql_data` and both `wwebjs_auth_worker_*` volumes; treat the auth volumes as credentials. The app image excludes local `.env`, SQLite data, and local WhatsApp profiles. This Compose layout starts with a new MySQL database; it does not migrate an existing SQLite database or copy existing WhatsApp sessions.

The initial layout is for a single VPS. Add workers only as distinct Compose services with unique `WHATSAPP_WORKER_ID` values and their own auth/cache volumes; do not use `docker compose --scale` on a worker service, because that would duplicate its identity and profile volume. Existing accounts stay assigned to their original worker, so a failed worker must return with its persistent profile volume. For multi-host/high-availability deployments, use managed MySQL and an orchestrator with persistent worker storage and an internal network shared by the API and workers.

## Features

- **Email & Password Authentication**: Users register and log in with JWT authentication.
- **Multi-Account WhatsApp Pairing**: Each user can connect multiple WhatsApp accounts via QR code (`whatsapp-web.js` `LocalAuth`).
- **Per-Account API Keys**: Every connected WhatsApp account gets its own unique API key (`wa_...`) and users can view their total/connected account counts.
- **Programmatic Messaging API**: Send WhatsApp messages directly from code using `x-api-key`.
- **Super Admin Dashboard API**: Super admin can inspect platform-wide stats, all users, all WhatsApp accounts, message logs, and real-time activity logs.

## Local Development & Testing

Local development and tests use SQLite by default, so a separate MySQL server is not required. SQLite uses Node's built-in `node:sqlite` module, so use Node.js 22.5 or later:

1. Copy `.env.example` to `.env`. The defaults use `DB_CLIENT=sqlite` and store the database under `data/`.
2. Install dependencies and start the server:
   ```bash
   npm install
   npm run dev
   ```
   The application creates the SQLite database and required tables on startup. It seeds the default plans and, when configured, the `super_admin` user.
3. Run automated tests with:
   ```bash
   npm test
   ```

To use a local MySQL instance instead, set `DB_CLIENT=mysql` in `.env` and configure `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME`.

## Database configuration

The production default is MySQL; development and tests continue to default to SQLite. Set `DB_CLIENT=mysql` plus `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME` when running outside Compose. Production startup requires a dedicated non-root database user, a non-empty database password, and a `JWT_SECRET` of at least 32 characters. To run locally with SQLite, set `NODE_ENV=development` and `DB_CLIENT=sqlite`.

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
