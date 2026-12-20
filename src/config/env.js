const dotenv = require('dotenv');
const path = require('path');

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';
const dbClient = (process.env.DB_CLIENT || (nodeEnv === 'production' ? 'mysql' : 'sqlite')).toLowerCase();

if (dbClient !== 'mysql' && dbClient !== 'sqlite') {
  throw new Error(`Unsupported DB_CLIENT "${dbClient}". Use "sqlite" or "mysql".`);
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
  superAdmin: {
    email: process.env.SUPER_ADMIN_EMAIL || '',
    password: process.env.SUPER_ADMIN_PASSWORD || '',
  },
};
