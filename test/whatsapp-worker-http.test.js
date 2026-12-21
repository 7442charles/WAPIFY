const assert = require('node:assert/strict');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_PATH = ':memory:';
process.env.WHATSAPP_WORKER_ID = 'test-worker';
process.env.WORKER_SHARED_TOKEN = 'test-worker-token-that-is-at-least-32-characters';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const config = require('../src/config/env');
const pool = require('../src/config/database');
const { initDatabase } = require('../src/db/init');
const { registerWorker } = require('../src/services/whatsappWorkers');
const { app: workerApp } = require('../src/services/whatsappWorkerServer');
const gateway = require('../src/services/whatsappGateway');

test('API gateway reaches the assigned worker and rejects unauthenticated calls', async (t) => {
  await initDatabase();

  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    ['worker-http-test@example.com', 'test-hash']
  );
  const [accountResult] = await pool.query(
    `INSERT INTO whatsapp_accounts (user_id, session_id, api_key, worker_id)
     VALUES (?, ?, ?, ?)`,
    [userResult.insertId, 'worker-http-session', 'worker-http-key', config.whatsapp.workerId]
  );

  const server = workerApp.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  await registerWorker(config.whatsapp.workerId, baseUrl);
  config.whatsapp.workerMode = 'remote';

  assert.equal(await gateway.getSessionState(accountResult.insertId), null);

  const response = await fetch(
    `${baseUrl}/internal/accounts/${accountResult.insertId}/start`,
    { method: 'POST' }
  );
  assert.equal(response.status, 401);
});
