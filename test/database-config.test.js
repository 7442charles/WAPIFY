const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

process.env.NODE_ENV = 'development';
process.env.DB_CLIENT = '';

const config = require('../src/config/env');

test('MySQL is the default database client in development', () => {
  const result = spawnSync(
    process.execPath,
    ['-e', "process.env.NODE_ENV = 'development'; process.env.DB_CLIENT = ''; console.log(require('./src/config/env').db.client)"],
    { encoding: 'utf8' }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'mysql');
});

test('SQLite cannot be selected as the database client', () => {
  const result = spawnSync(
    process.execPath,
    ['-e', "process.env.DB_CLIENT = 'sqlite'; require('./src/config/env')"],
    { encoding: 'utf8' }
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /This application requires MySQL/);
});

test('MySQL is the default database client in production', () => {
  assert.equal(config.db.client, 'mysql');
});

test('production can explicitly allow MySQL public-key retrieval without TLS', () => {
  const result = spawnSync(
    process.execPath,
    ['-e', "process.env.NODE_ENV = 'production'; process.env.DB_USER = 'app'; process.env.DB_PASSWORD = 'password'; process.env.JWT_SECRET = 'a'.repeat(32); process.env.WORKER_SHARED_TOKEN = 'b'.repeat(32); process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL = 'true'; delete process.env.DB_SSL_CA; console.log(require('./src/config/env').db.allowPublicKeyRetrieval)"],
    { encoding: 'utf8' }
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), 'true');
});
