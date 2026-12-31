const dotenv = require('dotenv');

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';
const defaultDbClient = 'mysql';
const dbClient = (process.env.DB_CLIENT || defaultDbClient).toLowerCase();
const workerMode = process.env.WHATSAPP_WORKER_MODE
  || (nodeEnv === 'production' ? 'remote' : 'local');
const paystackMode = process.env.PAYSTACK_MODE || 'live';

if (dbClient !== 'mysql') {
  throw new Error(`Unsupported DB_CLIENT "${dbClient}". This application requires MySQL.`);
}
if (workerMode !== 'local' && workerMode !== 'remote') {
  throw new Error(`Unsupported WHATSAPP_WORKER_MODE "${workerMode}". Use "local" or "remote".`);
}
if (paystackMode !== 'test' && paystackMode !== 'live') {
  throw new Error('Unsupported PAYSTACK_MODE. Use "test" or "live".');
}

if (nodeEnv === 'production') {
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
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'webwhatsapp',
    sslCa: process.env.DB_SSL_CA || '',
    allowPublicKeyRetrieval: process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true',
  },
  paystack: {
    mode: paystackMode,
    publicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
    secretKey: process.env.PAYSTACK_SECRET_KEY || '',
    webhookSecret: process.env.PAYSTACK_WEBHOOK_SECRET || '',
    currency: process.env.PAYSTACK_CURRENCY || 'KES',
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
    adminAccountId: Number(process.env.ADMIN_WHATSAPP_ACCOUNT_ID) || null,
  },
  superAdmin: {
    email: process.env.SUPER_ADMIN_EMAIL || '',
    password: process.env.SUPER_ADMIN_PASSWORD || '',
  },
};
