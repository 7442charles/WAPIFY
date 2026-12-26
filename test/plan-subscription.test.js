const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const vm = require('node:vm');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'mysql';
process.env.JWT_SECRET = 'plan-subscription-test-secret-0123456789abcdef';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const jwt = require('jsonwebtoken');
const pool = require('../src/config/database');
const config = require('../src/config/env');
const app = require('../src/app');
const { initDatabase } = require('../src/db/init');

test('direct paid plan changes cannot bypass Paystack and admin annual assignments last 12 months', async (t) => {
  const suffix = randomUUID();
  const clientEmail = `annual-client-${suffix}@example.com`;
  const adminEmail = `annual-admin-${suffix}@example.com`;
  let clientId;
  let adminId;
  let server;

  t.after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (clientId) await pool.query('DELETE FROM users WHERE id = ?', [clientId]);
    if (adminId) await pool.query('DELETE FROM users WHERE id = ?', [adminId]);
    await pool.end();
  });

  await initDatabase();
  const [clientResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    [clientEmail, 'test-hash']
  );
  clientId = clientResult.insertId;
  const [adminResult] = await pool.query(
    'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
    [adminEmail, 'test-hash', 'super_admin']
  );
  adminId = adminResult.insertId;

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const plansResponse = await fetch(`${origin}/api/plans`);
  const plansBody = await plansResponse.json();
  const basicPlan = plansBody.plans.find((plan) => plan.slug === 'basic');
  assert.equal(basicPlan.annual_price_ksh, 4800);
  assert.equal(basicPlan.annual_discount_percent, 20);
  assert.equal(basicPlan.annual_term_months, 12);

  const pricingPage = await fetch(`${origin}/pricing`);
  const pricingHtml = await pricingPage.text();
  assert.equal(pricingPage.status, 200);
  assert.match(pricingHtml, /data-billing-cycle="annual"/);
  assert.match(pricingHtml, /Ksh 4,800/);
  assert.doesNotMatch(pricingHtml, /href="\/admin\/login"/);
  const inlineScripts = [...pricingHtml.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  assert.ok(inlineScripts.length > 0);
  for (const [, script] of inlineScripts) {
    if (script.trim()) new vm.Script(script);
  }

  const clientToken = jwt.sign({ userId: clientId }, config.jwt.secret);
  const subscribeResponse = await fetch(`${origin}/api/plans/subscribe`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clientToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ slug: 'basic', billing_cycle: 'annual' }),
  });
  const subscribeBody = await subscribeResponse.json();
  assert.equal(subscribeResponse.status, 503);
  assert.match(subscribeBody.error, /Paystack checkout/);
  const [[unchargedUser]] = await pool.query(
    'SELECT plan_id FROM users WHERE id = ?',
    [clientId]
  );
  assert.equal(unchargedUser.plan_id, null);

  const trialResponse = await fetch(`${origin}/api/plans/subscribe`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clientToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ slug: 'trial', billing_cycle: 'annual' }),
  });
  assert.equal(trialResponse.status, 200);
  const [[trialUser]] = await pool.query(
    `SELECT p.slug, u.billing_cycle, TIMESTAMPDIFF(DAY, NOW(), u.plan_expires_at) AS remaining_days
     FROM users u JOIN plans p ON p.id = u.plan_id WHERE u.id = ?`,
    [clientId]
  );
  assert.equal(trialUser.slug, 'trial');
  assert.equal(trialUser.billing_cycle, 'monthly');
  assert.ok(trialUser.remaining_days >= 2 && trialUser.remaining_days <= 3);

  const adminToken = jwt.sign({ userId: adminId }, config.jwt.secret);
  const monthlyAdminResponse = await fetch(`${origin}/api/admin/users/${clientId}/plan`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ plan_slug: 'standard', billing_cycle: 'monthly' }),
  });
  assert.equal(monthlyAdminResponse.status, 200);
  const [[monthlySubscription]] = await pool.query(
    `SELECT billing_cycle, TIMESTAMPDIFF(DAY, NOW(), plan_expires_at) AS remaining_days
     FROM users WHERE id = ?`,
    [clientId]
  );
  assert.equal(monthlySubscription.billing_cycle, 'monthly');
  assert.ok(monthlySubscription.remaining_days >= 29 && monthlySubscription.remaining_days <= 30);

  const adminResponse = await fetch(`${origin}/api/admin/users/${clientId}/plan`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ plan_slug: 'standard', billing_cycle: 'annual' }),
  });
  const adminBody = await adminResponse.json();
  assert.equal(adminResponse.status, 200);
  assert.equal(adminBody.billing_cycle, 'annual');

  const adminPage = await fetch(`${origin}/admin`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const adminHtml = await adminPage.text();
  assert.equal(adminPage.status, 200);
  assert.match(adminHtml, /admin-plans-grid/);
  assert.match(adminHtml, /Paid checkouts are confirmed through Paystack/);

  const [[subscription]] = await pool.query(
    `SELECT u.billing_cycle, p.slug AS plan_slug,
            TIMESTAMPDIFF(DAY, NOW(), u.plan_expires_at) AS remaining_days
     FROM users u
     JOIN plans p ON p.id = u.plan_id
     WHERE u.id = ?`,
    [clientId]
  );
  assert.equal(subscription.plan_slug, 'standard');
  assert.equal(subscription.billing_cycle, 'annual');
  assert.ok(subscription.remaining_days >= 364 && subscription.remaining_days <= 366);
});
