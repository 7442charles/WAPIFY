const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'mysql';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const pool = require('../src/config/database');
const { initDatabase } = require('../src/db/init');

test('MySQL initializes idempotently and enforces account foreign keys', async (t) => {
  const suffix = randomUUID();
  const email = `mysql-test-${suffix}@example.com`;
  let userId;
  t.after(async () => {
    if (userId) {
      await pool.query('DELETE FROM users WHERE id = ?', [userId]);
    }
    await pool.end();
  });

  await initDatabase();
  await initDatabase();

  const [plans] = await pool.query(
    `SELECT slug, price_ksh, features, is_recommended, is_public, supports_annual FROM plans
     WHERE slug IN ('trial', 'basic', 'standard', 'enterprise', 'test')
     ORDER BY id`
  );
  assert.equal(plans.length, 5);
  const features = typeof plans[0].features === 'string'
    ? JSON.parse(plans[0].features)
    : plans[0].features;
  assert.equal(features[0], '1 WhatsApp instance');
  assert.equal(plans.find((plan) => plan.slug === 'standard').is_recommended, 1);
  assert.equal(plans.find((plan) => plan.slug === 'enterprise').is_recommended, 0);
  const testPlan = plans.find((plan) => plan.slug === 'test');
  assert.equal(testPlan.price_ksh, 5);
  assert.equal(testPlan.is_public, 0);
  assert.equal(testPlan.supports_annual, 0);

  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    [email, 'test-hash']
  );
  userId = userResult.insertId;
  const [[userBilling]] = await pool.query(
    'SELECT billing_cycle FROM users WHERE id = ?',
    [userId]
  );
  assert.equal(userBilling.billing_cycle, 'monthly');
  await pool.query("UPDATE users SET updated_at = '2000-01-01 00:00:00' WHERE id = ?", [userId]);
  const [[userBeforeUpdate]] = await pool.query(
    'SELECT updated_at FROM users WHERE id = ?',
    [userId]
  );
  await pool.query(
    'UPDATE users SET company_name = ? WHERE id = ?',
    ['Test Company', userId]
  );
  const [[userAfterUpdate]] = await pool.query(
    'SELECT updated_at FROM users WHERE id = ?',
    [userId]
  );
  assert.ok(userAfterUpdate.updated_at > userBeforeUpdate.updated_at);

  const [accountResult] = await pool.query(
    'INSERT INTO whatsapp_accounts (user_id, session_id, api_key) VALUES (?, ?, ?)',
    [userId, `mysql-test-session-${suffix}`, `mysql-test-key-${suffix}`]
  );

  const [accounts] = await pool.query(
    'SELECT id, status FROM whatsapp_accounts WHERE id = ?',
    [accountResult.insertId]
  );
  assert.deepEqual(accounts, [{ id: accountResult.insertId, status: 'disconnected' }]);

  await pool.query('DELETE FROM users WHERE id = ?', [userId]);
  userId = undefined;
  const [remainingAccounts] = await pool.query(
    'SELECT id FROM whatsapp_accounts WHERE id = ?',
    [accountResult.insertId]
  );
  assert.equal(remainingAccounts.length, 0);
});
