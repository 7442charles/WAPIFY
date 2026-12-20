# Ping Bridge — Multi-Tenant WhatsApp API

Unofficial multi-tenant WhatsApp REST API built with Node.js, Express, EJS, Tailwind CSS, `whatsapp-web.js`, and MySQL (`webwhatsapp`).

## Docker Production Deployment (Port 5050)

The included `Dockerfile` and `docker-compose.yml` bundle Ping Bridge with Chromium, MySQL 8, persistent volumes (`mysql_data`, `wwebjs_auth`, `wwebjs_cache`), and `restart: unless-stopped`:

```bash
docker compose up -d --build
```

Once running, Ping Bridge is exposed on `http://localhost:5050`.

## Features

- **Email & Password Authentication**: Users register and log in with JWT authentication.
- **Multi-Account WhatsApp Pairing**: Each user can connect multiple WhatsApp accounts via QR code (`whatsapp-web.js` `LocalAuth`).
- **Per-Account API Keys**: Every connected WhatsApp account gets its own unique API key (`wa_...`) and users can view their total/connected account counts.
- **Programmatic Messaging API**: Send WhatsApp messages directly from code using `x-api-key`.
- **Super Admin Dashboard API**: Super admin can inspect platform-wide stats, all users, all WhatsApp accounts, message logs, and real-time activity logs.

## Local Development & Testing

Local development and tests use SQLite by default, so a separate MySQL server is not required. SQLite uses Node's built-in `node:sqlite` module, so use Node.js 22.5 or later:

1. Copy `.env.example` to `.env`. The defaults use `DB_CLIENT=sqlite` and store the database at `data/ping-bridge.sqlite`.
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

## Production

Docker Compose explicitly uses MySQL for production. Configure the database and JWT/admin environment values, then run:

```bash
docker compose up -d --build
```

The app connects to the Compose MySQL service on its internal port `3306`. The database is also available on the host at `127.0.0.1:3307`.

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
