const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'mysql';
process.env.WHATSAPP_WORKER_MODE = 'local';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const pool = require('../src/config/database');
const { initDatabase } = require('../src/db/init');
const {
  getWorkerForAccount,
  insertAccountWithWorker,
  registerWorker,
  selectWorkerForAccount,
} = require('../src/services/whatsappWorkers');

test('new accounts are assigned to the least-loaded online worker', async (t) => {
  const suffix = randomUUID();
  const workerIds = ['worker-1', 'worker-2', 'worker-offline'].map((id) => `${id}-${suffix}`);
  let userId;
  t.after(async () => {
    if (userId) {
      await pool.query('DELETE FROM users WHERE id = ?', [userId]);
    }
    await pool.query(
      'DELETE FROM whatsapp_workers WHERE worker_id IN (?, ?, ?)',
      workerIds
    );
    await pool.end();
  });
  await initDatabase();

  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    [`worker-test-${suffix}@example.com`, 'test-hash']
  );
  userId = userResult.insertId;
  const localAccount = await insertAccountWithWorker({
    userId,
    sessionId: `local-worker-test-${suffix}`,
    label: 'Local worker test',
    apiKey: `local-worker-test-key-${suffix}`,
  });
  assert.equal(localAccount.worker, null);
  const [[storedLocalAccount]] = await pool.query(
    'SELECT worker_id FROM whatsapp_accounts WHERE id = ?',
    [localAccount.result.insertId]
  );
  assert.equal(storedLocalAccount.worker_id, null);

  await registerWorker(workerIds[0], 'http://worker-1:5051');
  await registerWorker(workerIds[1], 'http://worker-2:5051');
  await registerWorker(workerIds[2], 'http://worker-offline:5051');

  const insertAccount = async (sessionId, workerId) => pool.query(
    `INSERT INTO whatsapp_accounts (user_id, session_id, api_key, worker_id)
     VALUES (?, ?, ?, ?)`,
    [userId, sessionId, `${sessionId}-key`, workerId]
  );
  await insertAccount(`worker-test-1-${suffix}`, workerIds[0]);
  await insertAccount(`worker-test-2-${suffix}`, workerIds[0]);
  await insertAccount(`worker-test-3-${suffix}`, workerIds[1]);
  const [offlineAccount] = await insertAccount(`worker-test-4-${suffix}`, workerIds[2]);
  await pool.query(
    "UPDATE whatsapp_workers SET last_seen_at = '2000-01-01 00:00:00' WHERE worker_id = ?",
    [workerIds[2]]
  );

  const selected = await selectWorkerForAccount();
  assert.equal(selected.worker_id, workerIds[1]);
  assert.equal(selected.accountCount, 1);
  await assert.rejects(
    getWorkerForAccount(offlineAccount.insertId),
    (error) => error.statusCode === 503
  );
});
