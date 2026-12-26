const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { randomUUID } = require('node:crypto');
const test = require('node:test');

process.env.NODE_ENV = 'test';
process.env.DB_CLIENT = 'mysql';
process.env.JWT_SECRET = 'paystack-test-jwt-secret-0123456789abcdef';
process.env.PAYSTACK_MODE = 'test';
process.env.PAYSTACK_CURRENCY = 'KES';
process.env.PAYSTACK_PUBLIC_KEY = 'pk_test_local_unit_test';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_local_unit_test';
process.env.PAYSTACK_WEBHOOK_SECRET = 'whsec_local_unit_test';
process.env.SUPER_ADMIN_EMAIL = '';
process.env.SUPER_ADMIN_PASSWORD = '';

const jwt = require('jsonwebtoken');
const pool = require('../src/config/database');
const config = require('../src/config/env');
const app = require('../src/app');
const { initDatabase } = require('../src/db/init');

test('Paystack one-time payments verify amounts, fulfill once, and accept signed webhooks', async (t) => {
  const email = `paystack-client-${randomUUID()}@example.com`;
  let userId;
  let server;
  let verifiedTransaction;
  const originalFetch = global.fetch;

  global.fetch = async (url, options) => {
    if (String(url).startsWith('https://api.paystack.co/transaction/verify/')) {
      return new Response(JSON.stringify({ status: true, data: verifiedTransaction }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return originalFetch(url, options);
  };

  t.after(async () => {
    global.fetch = originalFetch;
    if (server) await new Promise((resolve) => server.close(resolve));
    if (userId) await pool.query('DELETE FROM users WHERE id = ?', [userId]);
    await pool.end();
  });

  await initDatabase();
  const [userResult] = await pool.query(
    'INSERT INTO users (email, password_hash) VALUES (?, ?)',
    [email, 'test-hash']
  );
  userId = userResult.insertId;
  const token = jwt.sign({ userId }, config.jwt.secret);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  const annualInitResponse = await fetch(`${origin}/api/paystack/initialize`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ slug: 'basic', billing_cycle: 'annual' }),
  });
  const annualInit = await annualInitResponse.json();
  assert.equal(annualInitResponse.status, 201);
  assert.equal(annualInit.amount, 480000);
  assert.equal(annualInit.currency, 'KES');
  assert.equal(annualInit.publicKey, process.env.PAYSTACK_PUBLIC_KEY);
  assert.equal(Object.hasOwn(annualInit, 'secretKey'), false);

  verifiedTransaction = {
    id: 88001,
    status: 'success',
    reference: annualInit.reference,
    amount: annualInit.amount,
    currency: 'KES',
    paid_at: new Date().toISOString(),
    customer: { email },
  };
  const verifyResponse = await fetch(`${origin}/api/paystack/verify`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ reference: annualInit.reference }),
  });
  const verifyBody = await verifyResponse.json();
  assert.equal(verifyResponse.status, 200);
  assert.equal(verifyBody.success, true);

  const monthlyInitResponse = await fetch(`${origin}/api/paystack/initialize`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ slug: 'basic', billing_cycle: 'monthly' }),
  });
  const monthlyInit = await monthlyInitResponse.json();
  assert.equal(monthlyInit.amount, 50000);

  const webhookBody = Buffer.from(JSON.stringify({
    event: 'charge.success',
    data: {
      id: 88002,
      status: 'success',
      reference: monthlyInit.reference,
      amount: monthlyInit.amount,
      currency: 'KES',
      paid_at: new Date().toISOString(),
      customer: { email },
    },
  }));
  const timestamp = Math.floor(Date.now() / 1000);
  const webhookDigest = crypto.createHmac('sha512', config.paystack.webhookSecret)
    .update(`${timestamp}.`)
    .update(webhookBody)
    .digest('hex');
  const webhookResponse = await fetch(`${origin}/api/paystack/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Paystack-Signature': `t=${timestamp},v1=whk_test:${webhookDigest}`,
    },
    body: webhookBody,
  });
  assert.equal(webhookResponse.status, 200);

  const [[expiryBeforeDuplicate]] = await pool.query(
    'SELECT UNIX_TIMESTAMP(plan_expires_at) AS expiry FROM users WHERE id = ?',
    [userId]
  );
  const legacySignature = crypto.createHmac('sha512', config.paystack.secretKey)
    .update(webhookBody)
    .digest('hex');
  const webhookSecret = config.paystack.webhookSecret;
  config.paystack.webhookSecret = '';
  let legacyWebhookResponse;
  try {
    legacyWebhookResponse = await fetch(`${origin}/api/paystack/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-paystack-signature': legacySignature,
      },
      body: webhookBody,
    });
  } finally {
    config.paystack.webhookSecret = webhookSecret;
  }
  assert.equal(legacyWebhookResponse.status, 200);

  const [[subscription]] = await pool.query(
    `SELECT billing_cycle, UNIX_TIMESTAMP(plan_expires_at) AS expiry,
            TIMESTAMPDIFF(DAY, NOW(), plan_expires_at) AS remaining_days
     FROM users WHERE id = ?`,
    [userId]
  );
  assert.equal(subscription.billing_cycle, 'monthly');
  assert.ok(subscription.remaining_days >= 29 && subscription.remaining_days <= 30);
  assert.equal(subscription.expiry, expiryBeforeDuplicate.expiry);
});
