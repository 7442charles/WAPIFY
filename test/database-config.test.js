const assert = require('node:assert/strict');
const test = require('node:test');

process.env.NODE_ENV = 'production';
process.env.DB_CLIENT = '';

const config = require('../src/config/env');

test('SQLite is the default database client in production', () => {
  assert.equal(config.db.client, 'sqlite');
});
