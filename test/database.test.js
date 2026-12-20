const assert = require('node:assert/strict');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_PATH = ':memory:';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const pool = require('../src/config/database');
const { initDatabase } = require('../src/db/init');

test('SQLite initializes idempotently and enforces account foreign keys', async (t) => {
  t.after(() => pool.end());

  await initDatabase();
  await initDatabase();

  const [plans] = await pool.query('SELECT slug, features FROM plans ORDER BY id');
  assert.equal(plans.length, 4);
  assert.equal(JSON.parse(plans[0].features)[0], '1 WhatsApp instance');

  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    ['sqlite-test@example.com', 'test-hash']
  );
  const [[userBeforeUpdate]] = await pool.query(
    'SELECT updated_at FROM users WHERE id = ?',
    [userResult.insertId]
  );
  await pool.query(
    'UPDATE users SET company_name = ? WHERE id = ?',
    ['Test Company', userResult.insertId]
  );
  const [[userAfterUpdate]] = await pool.query(
    'SELECT updated_at FROM users WHERE id = ?',
    [userResult.insertId]
  );
  assert.notEqual(userAfterUpdate.updated_at, userBeforeUpdate.updated_at);

  const [accountResult] = await pool.query(
    'INSERT INTO whatsapp_accounts (user_id, session_id, api_key) VALUES (?, ?, ?)',
    [userResult.insertId, 'sqlite-test-session', 'sqlite-test-key']
  );

  const [accounts] = await pool.query(
    'SELECT id, status FROM whatsapp_accounts WHERE id = ?',
    [accountResult.insertId]
  );
  assert.deepEqual(accounts, [{ id: accountResult.insertId, status: 'disconnected' }]);

  await pool.query('DELETE FROM users WHERE id = ?', [userResult.insertId]);
  const [remainingAccounts] = await pool.query(
    'SELECT id FROM whatsapp_accounts WHERE id = ?',
    [accountResult.insertId]
  );
  assert.equal(remainingAccounts.length, 0);
});
