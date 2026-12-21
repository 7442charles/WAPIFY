const assert = require('node:assert/strict');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_PATH = ':memory:';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const pool = require('../src/config/database');
const { initDatabase } = require('../src/db/init');
const {
  getWorkerForAccount,
  registerWorker,
  selectWorkerForAccount,
} = require('../src/services/whatsappWorkers');

test('new accounts are assigned to the least-loaded online worker', async (t) => {
  t.after(() => pool.end());
  await initDatabase();

  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    ['worker-test@example.com', 'test-hash']
  );
  await registerWorker('worker-1', 'http://worker-1:5051');
  await registerWorker('worker-2', 'http://worker-2:5051');
  await registerWorker('worker-offline', 'http://worker-offline:5051');

  const insertAccount = async (sessionId, workerId) => pool.query(
    `INSERT INTO whatsapp_accounts (user_id, session_id, api_key, worker_id)
     VALUES (?, ?, ?, ?)`,
    [userResult.insertId, sessionId, `${sessionId}-key`, workerId]
  );
  await insertAccount('worker-test-1', 'worker-1');
  await insertAccount('worker-test-2', 'worker-1');
  await insertAccount('worker-test-3', 'worker-2');
  const [offlineAccount] = await insertAccount('worker-test-4', 'worker-offline');
  await pool.query(
    "UPDATE whatsapp_workers SET last_seen_at = '2000-01-01 00:00:00' WHERE worker_id = ?",
    ['worker-offline']
  );

  const selected = await selectWorkerForAccount();
  assert.equal(selected.worker_id, 'worker-2');
  assert.equal(selected.accountCount, 1);
  await assert.rejects(
    getWorkerForAccount(offlineAccount.insertId),
    (error) => error.statusCode === 503
  );
});
