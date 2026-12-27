const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const test = require('node:test');
const vm = require('node:vm');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'mysql';
process.env.JWT_SECRET = 'plan-subscription-test-secret-0123456789abcdef';
process.env.PAYSTACK_MODE = 'test';
process.env.PAYSTACK_CURRENCY = 'KES';
process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_plan_subscription';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_plan_subscription';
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
  let databaseReady = false;

  t.after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (databaseReady) {
      await pool.query("UPDATE plans SET is_public = 0 WHERE slug = 'test'");
    }
    if (clientId) await pool.query('DELETE FROM users WHERE id = ?', [clientId]);
    if (adminId) await pool.query('DELETE FROM users WHERE id = ?', [adminId]);
    await pool.end();
  });

  await initDatabase();
  databaseReady = true;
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
  assert.equal(plansBody.plans.some((plan) => plan.slug === 'test'), false);

  const pricingPage = await fetch(`${origin}/pricing`);
  const pricingHtml = await pricingPage.text();
  assert.equal(pricingPage.status, 200);
  assert.match(pricingHtml, /data-billing-cycle="annual"/);
  assert.match(pricingHtml, /Ksh 4,800/);
  assert.doesNotMatch(pricingHtml, /data-plan-slug="test"/);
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
  assert.match(adminHtml, /admin-payments-body/);
  assert.match(adminHtml, /admin-payment-users-body/);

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

  const hiddenTestCheckout = await fetch(`${origin}/api/paystack/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clientToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ slug: 'test', billing_cycle: 'monthly' }),
  });
  assert.equal(hiddenTestCheckout.status, 404);

  const adminPlansResponse = await fetch(`${origin}/api/admin/plans`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const adminPlans = await adminPlansResponse.json();
  assert.equal(adminPlansResponse.status, 200);
  const testPlan = adminPlans.plans.find((plan) => plan.slug === 'test');
  assert.equal(testPlan.price_ksh, 5);
  assert.equal(testPlan.is_public, 0);
  assert.equal(testPlan.supports_annual, 0);

  const enableTestPlanResponse = await fetch(`${origin}/api/admin/plans/test/visibility`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ is_public: true }),
  });
  assert.equal(enableTestPlanResponse.status, 200);

  const publicTestPlansResponse = await fetch(`${origin}/api/plans`);
  const publicTestPlans = await publicTestPlansResponse.json();
  assert.ok(publicTestPlans.plans.some((plan) => plan.slug === 'test'));
  const publicTestPricing = await fetch(`${origin}/pricing`);
  assert.match(await publicTestPricing.text(), /data-plan-slug="test"/);

  const testAnnualCheckout = await fetch(`${origin}/api/paystack/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clientToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ slug: 'test', billing_cycle: 'annual' }),
  });
  assert.equal(testAnnualCheckout.status, 400);

  const testMonthlyCheckout = await fetch(`${origin}/api/paystack/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clientToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ slug: 'test', billing_cycle: 'monthly' }),
  });
  const testMonthlyBody = await testMonthlyCheckout.json();
  assert.equal(testMonthlyCheckout.status, 201);
  assert.equal(testMonthlyBody.amount, 500);

  const adminTestPlanAssignment = await fetch(`${origin}/api/admin/users/${clientId}/plan`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ plan_slug: 'test', billing_cycle: 'monthly' }),
  });
  assert.equal(adminTestPlanAssignment.status, 200);

  const adminAnnualTestPlanAssignment = await fetch(`${origin}/api/admin/users/${clientId}/plan`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ plan_slug: 'test', billing_cycle: 'annual' }),
  });
  assert.equal(adminAnnualTestPlanAssignment.status, 400);

  const disableTestPlanResponse = await fetch(`${origin}/api/admin/plans/test/visibility`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ is_public: false }),
  });
  assert.equal(disableTestPlanResponse.status, 200);
  const hiddenTestPlansResponse = await fetch(`${origin}/api/plans`);
  const hiddenTestPlans = await hiddenTestPlansResponse.json();
  assert.equal(hiddenTestPlans.plans.some((plan) => plan.slug === 'test'), false);
});
