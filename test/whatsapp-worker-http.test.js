const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'mysql';
process.env.WHATSAPP_WORKER_ID = `test-worker-${randomUUID()}`;
process.env.WORKER_SHARED_TOKEN = 'test-worker-token-that-is-at-least-32-characters';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const config = require('../src/config/env');
const pool = require('../src/config/database');
const { initDatabase } = require('../src/db/init');
const { registerWorker } = require('../src/services/whatsappWorkers');
const { app: workerApp } = require('../src/services/whatsappWorkerServer');
const gateway = require('../src/services/whatsappGateway');
const manager = require('../src/services/whatsappManager');

test('API gateway reaches the assigned worker and rejects unauthenticated calls', async (t) => {
  let server;
  let userId;
  const originalRequestPairingCode = manager.requestPairingCode;
  const originalGetSessionState = manager.getSessionState;
  t.after(async () => {
    manager.requestPairingCode = originalRequestPairingCode;
    manager.getSessionState = originalGetSessionState;
    if (server?.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (userId) {
      await pool.query('DELETE FROM users WHERE id = ?', [userId]);
    }
    await pool.query('DELETE FROM whatsapp_workers WHERE worker_id = ?', [config.whatsapp.workerId]);
    await pool.end();
  });

  await initDatabase();

  const suffix = randomUUID();
  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    [`worker-http-test-${suffix}@example.com`, 'test-hash']
  );
  userId = userResult.insertId;
  const [accountResult] = await pool.query(
    `INSERT INTO whatsapp_accounts (user_id, session_id, api_key, worker_id)
     VALUES (?, ?, ?, ?)`,
    [userId, `worker-http-session-${suffix}`, `worker-http-key-${suffix}`, config.whatsapp.workerId]
  );

  server = workerApp.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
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

  manager.requestPairingCode = async (accountId, phoneNumber) => {
    assert.equal(accountId, accountResult.insertId);
    assert.equal(phoneNumber, '254712345678');
    return 'PAIR-CODE';
  };
  assert.equal(
    await gateway.requestPairingCode(accountResult.insertId, '254712345678'),
    'PAIR-CODE'
  );

  let mockSessionState = {
    status: 'qr_ready',
    sessionId: 'qr-session',
    userId,
    qrDataUrl: 'data:image/png;base64,test-qr',
    pairingCode: null,
    errorMessage: null,
  };
  manager.getSessionState = () => mockSessionState;
  const qrSession = await gateway.getSessionState(accountResult.insertId);
  assert.equal(qrSession.qrDataUrl, 'data:image/png;base64,test-qr');

  mockSessionState = {
    status: 'failed',
    sessionId: 'failed-session',
    userId,
    qrDataUrl: null,
    pairingCode: null,
    errorMessage: 'WhatsApp Web did not finish loading',
  };
  const stateResponse = await fetch(
    `${baseUrl}/internal/accounts/${accountResult.insertId}/state`,
    { headers: { 'X-Wapify-Worker-Token': config.whatsapp.workerSharedToken } }
  );
  assert.equal(stateResponse.status, 200);
  const statePayload = await stateResponse.json();
  assert.equal(statePayload.session.errorMessage, 'WhatsApp Web did not finish loading');
});
