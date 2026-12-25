# Wapify — Multi-Tenant WhatsApp API

Unofficial multi-tenant WhatsApp REST API built with Node.js, Express, EJS, Tailwind CSS, and `whatsapp-web.js`. MySQL is used for application data in development, tests, and production, with dedicated WhatsApp worker processes for browser sessions.

## Production Docker Compose Deployment

The Compose stack runs MySQL, one API service, and two WhatsApp workers. Each worker has its own persistent Chromium profile and cache volumes. Accounts are assigned to the least-loaded online worker and remain assigned to it, so no two workers open the same WhatsApp profile. Worker ports remain private to the Compose network; only the API port and loopback-bound MySQL port are published to the host.

Before starting the stack, create a CA and a server certificate whose subject alternative name is `DNS:database`. MySQL requires TLS and the API/workers verify the server certificate against this CA:

```bash
mkdir -p certs
openssl genrsa -out certs/mysql-ca-key.pem 4096
openssl req -x509 -new -nodes -key certs/mysql-ca-key.pem -sha256 -days 3650 \
  -out certs/mysql-ca.pem -subj "/CN=Wapify MySQL CA" \
  -addext "basicConstraints=critical,CA:TRUE" \
  -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl genrsa -out certs/mysql-server-key.pem 2048
openssl req -new -key certs/mysql-server-key.pem -out certs/mysql-server.csr \
  -subj "/CN=database"
cat > certs/mysql-server-ext.cnf <<'EOF'
[server_cert]
subjectAltName=DNS:database
extendedKeyUsage=serverAuth
EOF
openssl x509 -req -in certs/mysql-server.csr -CA certs/mysql-ca.pem \
  -CAkey certs/mysql-ca-key.pem -CAcreateserial -out certs/mysql-server-cert.pem \
  -days 825 -sha256 -extfile certs/mysql-server-ext.cnf -extensions server_cert
chmod 600 certs/mysql-ca-key.pem
```

Keep `mysql-ca-key.pem` offline and do not mount it into Docker. The MySQL server container must be able to read `mysql-server-key.pem`; set its host ownership to the MySQL UID/GID in the `mysql:8.4` image, then restrict it to that account:

```bash
MYSQL_UID=$(docker run --rm --entrypoint id mysql:8.4 -u mysql)
MYSQL_GID=$(docker run --rm --entrypoint id mysql:8.4 -g mysql)
chown "$MYSQL_UID:$MYSQL_GID" certs/mysql-server-key.pem
chmod 600 certs/mysql-server-key.pem
```

The CA certificate and server certificate are public. Certificate and key files under `certs/` are excluded from Git and the app image.

1. Copy `.env.example` to `.env`. Set the three `MYSQL_*_CERT_PATH` values to the host paths of the CA certificate, server certificate, and server private key (the example paths match the commands above).
2. Set `DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `JWT_SECRET` (at least 32 characters), and `WORKER_SHARED_TOKEN` to independently generated secrets (for example, generate hex values with `openssl rand -hex 32`). Set the super-admin credentials if you want the initial admin account seeded. Compose refuses to start while required values are blank.
3. Start the stack:

```bash
docker compose up -d --build
```

The API is exposed on `http://localhost:5050`. Set `APP_URL` to the public HTTPS origin and put a TLS reverse proxy in front of it for public production access. Inspect startup and worker health with `docker compose ps` and `docker compose logs -f app whatsapp-worker-1 whatsapp-worker-2`.

The database port is bound only to `127.0.0.1` on host port `MYSQL_HOST_PORT` (default `3307`), avoiding the usual host MySQL port `3306`. The application and workers use MySQL's internal Compose port `3306`. Before the API becomes healthy, it creates the schema and idempotently seeds the default plans (and the optional super-admin when configured); running only `docker compose up database` creates the empty database but does not run application seeding.

The Compose stack requires TLS for MySQL connections. The CA certificate is mounted read-only into the API and worker containers; the server private key is mounted only into MySQL. For a database outside this Compose stack, set `DB_SSL_CA` to the trusted CA certificate path in each app/worker environment, and ensure the server certificate's subject alternative name matches `DB_HOST`. Do not disable certificate verification or enable public-key retrieval as a substitute.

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
   Compose also needs the TLS certificate files described in the production setup above.
   MySQL is available on `127.0.0.1:3307` by default; the database service uses the `DB_NAME`, `DB_USER`, and `DB_PASSWORD` settings from `.env`. Set `DB_PORT=3307` in `.env` when running the Node app on the host (the app container uses internal port `3306`).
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
