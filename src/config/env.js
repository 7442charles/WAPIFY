const dotenv = require('dotenv');
const path = require('path');

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';
const defaultDbClient = nodeEnv === 'production' ? 'mysql' : 'sqlite';
const dbClient = (process.env.DB_CLIENT || defaultDbClient).toLowerCase();
const workerMode = process.env.WHATSAPP_WORKER_MODE
  || (nodeEnv === 'production' ? 'remote' : 'local');

if (dbClient !== 'mysql' && dbClient !== 'sqlite') {
  throw new Error(`Unsupported DB_CLIENT "${dbClient}". Use "sqlite" or "mysql".`);
}
if (workerMode !== 'local' && workerMode !== 'remote') {
  throw new Error(`Unsupported WHATSAPP_WORKER_MODE "${workerMode}". Use "local" or "remote".`);
}

if (nodeEnv === 'production') {
  if (dbClient !== 'mysql') {
    throw new Error('Production deployments must use MySQL (DB_CLIENT=mysql).');
  }
  if (workerMode !== 'remote') {
    throw new Error('Production deployments must use remote WhatsApp workers.');
  }
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters in production.');
  }
  if (!process.env.DB_USER || process.env.DB_USER.toLowerCase() === 'root') {
    throw new Error('Set DB_USER to a dedicated non-root MySQL account in production.');
  }
  if (!process.env.DB_PASSWORD) {
    throw new Error('DB_PASSWORD must be set when using MySQL in production.');
  }
  if (!process.env.WORKER_SHARED_TOKEN || process.env.WORKER_SHARED_TOKEN.length < 32) {
    throw new Error('WORKER_SHARED_TOKEN must be set to at least 32 characters when using remote WhatsApp workers.');
  }
}

module.exports = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv,
  baseUrl: (process.env.APP_URL || process.env.BASE_URL || `http://localhost:${Number(process.env.PORT) || 3000}`).replace(/\/+$/, ''),
  db: {
    client: dbClient,
    sqlitePath: process.env.SQLITE_PATH === ':memory:'
      ? ':memory:'
      : path.resolve(process.env.SQLITE_PATH || path.join(process.cwd(), 'data', 'ping-bridge.sqlite')),
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'webwhatsapp',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'dev-whatsapp-api-secret-change-in-production',
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  },
  whatsapp: {
    workerMode,
    workerId: process.env.WHATSAPP_WORKER_ID || '',
    workerBaseUrl: (process.env.WHATSAPP_WORKER_BASE_URL || '').replace(/\/+$/, ''),
    workerSharedToken: process.env.WORKER_SHARED_TOKEN || '',
    workerPort: Number(process.env.WORKER_PORT) || 5051,
  },
  superAdmin: {
    email: process.env.SUPER_ADMIN_EMAIL || '',
    password: process.env.SUPER_ADMIN_PASSWORD || '',
  },
};
