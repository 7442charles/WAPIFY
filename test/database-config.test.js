const assert = require('node:assert/strict');
const test = require('node:test');

process.env.NODE_ENV = 'production';
process.env.DB_CLIENT = '';
process.env.WHATSAPP_WORKER_MODE = 'remote';
process.env.JWT_SECRET = 'test-production-jwt-secret-that-is-long-enough';
process.env.DB_USER = 'test_user';
process.env.DB_PASSWORD = 'test-database-password';
process.env.WORKER_SHARED_TOKEN = 'test-worker-token-that-is-at-least-32-characters';

const config = require('../src/config/env');

test('MySQL is the default database client in production', () => {
  assert.equal(config.db.client, 'mysql');
});
