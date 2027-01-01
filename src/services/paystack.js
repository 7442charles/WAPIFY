const crypto = require('node:crypto');
const pool = require('../config/database');
const config = require('../config/env');
const { logActivity } = require('./activityLogger');
const { withPlanPricing } = require('../utils/planPricing');

const KES_SUBUNITS = 100;
const TERMINAL_FAILURES = new Set(['abandoned', 'failed', 'reversed']);

function paymentError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function normalizePaystackPaidAt(value) {
  const paidAt = value ? new Date(value) : new Date();
  if (Number.isNaN(paidAt.getTime())) {
    throw paymentError(400, 'Paystack payment timestamp is invalid.');
  }
  return paidAt;
}

function ensurePaystackConfigured() {
  const { mode, publicKey, secretKey, currency } = config.paystack;
  const expectedPublicPrefix = mode === 'live' ? 'pk_live_' : 'pk_test_';
  const expectedSecretPrefix = mode === 'live' ? 'sk_live_' : 'sk_test_';

  if (!publicKey || !secretKey) {
    throw paymentError(503, 'Paystack keys are not configured.');
  }
  if (!publicKey.startsWith(expectedPublicPrefix) || !secretKey.startsWith(expectedSecretPrefix)) {
    throw paymentError(503, `Paystack keys do not match PAYSTACK_MODE=${mode}.`);
  }
  if (currency !== 'KES') {
    throw paymentError(503, 'Plan prices are configured in KES; PAYSTACK_CURRENCY must be KES.');
  }
}

async function createPlanPayment({ userId, email, slug, billingCycle }) {
  if (!['monthly', 'annual'].includes(billingCycle)) {
    throw paymentError(400, 'Billing cycle must be monthly or annual.');
  }

  const [plans] = await pool.query('SELECT * FROM plans WHERE slug = ? LIMIT 1', [slug]);
  if (plans.length === 0) {
    throw paymentError(404, 'Plan not found.');
  }
  const plan = plans[0];
  if (!Number(plan.is_public)) {
    throw paymentError(404, 'Plan not found.');
  }
  if (Number(plan.price_ksh) <= 0) {
    throw paymentError(400, 'The free trial does not require payment.');
  }
  if (billingCycle === 'annual' && !Number(plan.supports_annual)) {
    throw paymentError(400, 'This plan is available with monthly billing only.');
  }
  ensurePaystackConfigured();

  const pricing = withPlanPricing(plan);
  const amountKsh = billingCycle === 'annual'
    ? pricing.annual_price_ksh
    : Number(plan.price_ksh);
  const amountSubunits = amountKsh * KES_SUBUNITS;
  if (!Number.isSafeInteger(amountSubunits) || amountSubunits < 1) {
    throw paymentError(400, 'Plan price is not a valid Paystack amount.');
  }

  const reference = `wapify-${crypto.randomUUID()}`;
  await pool.query(
    `INSERT INTO plan_payments
       (reference, user_id, plan_id, billing_cycle, amount_subunits, currency)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [reference, userId, plan.id, billingCycle, amountSubunits, config.paystack.currency]
  );

  return {
    reference,
    email,
    amount: amountSubunits,
    amountKsh,
    currency: config.paystack.currency,
    publicKey: config.paystack.publicKey,
    planName: plan.name,
    billingCycle,
  };
}

async function getVerifiedTransaction(reference) {
  ensurePaystackConfigured();
  let response;
  try {
    response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${config.paystack.secretKey}` },
        signal: AbortSignal.timeout(15000),
      }
    );
  } catch (error) {
    console.error('Paystack transaction verification request failed:', error.message);
    throw paymentError(502, 'Could not reach Paystack to verify this payment.');
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw paymentError(502, 'Paystack returned an unreadable verification response.');
  }
  if (!response.ok || payload.status !== true || !payload.data) {
    const detail = typeof payload.message === 'string' ? payload.message : 'No transaction details returned.';
    throw paymentError(502, `Paystack verification failed (HTTP ${response.status}): ${detail}`);
  }
  return payload.data;
}

function compareHexSignature(expected, provided) {
  if (typeof provided !== 'string' || !/^[0-9a-f]{128}$/i.test(provided)) {
    return false;
  }
  return crypto.timingSafeEqual(expected, Buffer.from(provided, 'hex'));
}

function verifyCurrentWebhookSignature(rawBody, header, now = Math.floor(Date.now() / 1000)) {
  if (!Buffer.isBuffer(rawBody) || typeof header !== 'string' || !config.paystack.webhookSecret) {
    return false;
  }

  let timestamp = null;
  const signatures = [];
  for (const part of header.split(',')) {
    const equalsAt = part.indexOf('=');
    if (equalsAt === -1) continue;
    const key = part.slice(0, equalsAt).trim();
    const value = part.slice(equalsAt + 1).trim();
    if (key === 't') {
      if (timestamp !== null || !/^\d+$/.test(value)) return false;
      timestamp = Number(value);
    } else if (key === 'v1') {
      const colonAt = value.indexOf(':');
      if (colonAt > 0) signatures.push(value.slice(colonAt + 1));
    }
  }

  if (timestamp === null || Math.abs(now - timestamp) > 300 || signatures.length === 0) {
    return false;
  }

  const expected = crypto.createHmac('sha512', config.paystack.webhookSecret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();
  return signatures.some((signature) => compareHexSignature(expected, signature));
}

function verifyLegacyWebhookSignature(rawBody, signature) {
  if (!Buffer.isBuffer(rawBody) || !config.paystack.secretKey) return false;
  const expected = crypto.createHmac('sha512', config.paystack.secretKey)
    .update(rawBody)
    .digest();
  return compareHexSignature(expected, signature);
}

function verifyWebhookSignature(rawBody, headers) {
  const currentSignature = headers['paystack-signature'];
  if (currentSignature && config.paystack.webhookSecret) {
    return verifyCurrentWebhookSignature(rawBody, currentSignature);
  }
  return verifyLegacyWebhookSignature(rawBody, headers['x-paystack-signature']);
}

async function setFailedIfTerminal(reference, transactionStatus) {
  if (!TERMINAL_FAILURES.has(transactionStatus)) return;
  await pool.query(
    `UPDATE plan_payments
     SET status = 'failed'
     WHERE reference = ? AND status = 'pending'`,
    [reference]
  );
}

async function settleSuccessfulPayment(transaction, { userId = null, ipAddress = null } = {}) {
  const reference = transaction?.reference;
  if (typeof reference !== 'string' || !reference) {
    throw paymentError(400, 'Paystack transaction reference is missing.');
  }

  const connection = await pool.getConnection();
  let activity;
  let planName;
  let paymentNotification;
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [rows] = await connection.query(
      `SELECT pp.*, u.email AS user_email, p.slug AS plan_slug, p.name AS plan_name
       FROM plan_payments pp
       JOIN users u ON u.id = pp.user_id
       JOIN plans p ON p.id = pp.plan_id
       WHERE pp.reference = ?
       FOR UPDATE`,
      [reference]
    );
    if (rows.length === 0 || (userId && rows[0].user_id !== userId)) {
      await connection.rollback();
      transactionStarted = false;
      return { found: false, paid: false };
    }

    const payment = rows[0];
    if (transaction.status !== 'success'
      || transaction.reference !== payment.reference
      || Number(transaction.amount) !== Number(payment.amount_subunits)
      || String(transaction.currency || '').toUpperCase() !== payment.currency
      || (transaction.customer?.email
        && String(transaction.customer.email).toLowerCase() !== payment.user_email.toLowerCase())) {
      throw paymentError(400, 'Paystack payment details do not match the pending plan purchase.');
    }

    if (payment.status === 'successful') {
      await connection.commit();
      transactionStarted = false;
      return { found: true, paid: true, alreadyProcessed: true, planName: payment.plan_name };
    }
    if (payment.status !== 'pending') {
      await connection.commit();
      transactionStarted = false;
      return { found: true, paid: false, status: payment.status };
    }

    const paidAt = normalizePaystackPaidAt(transaction.paid_at || transaction.paidAt);
    planName = payment.plan_name;
    const expiryExpression = payment.billing_cycle === 'annual'
      ? 'DATE_ADD(NOW(), INTERVAL 12 MONTH)'
      : 'DATE_ADD(NOW(), INTERVAL 30 DAY)';
    await connection.query(
      `UPDATE users
       SET plan_id = ?, billing_cycle = ?, plan_expires_at = ${expiryExpression}
       WHERE id = ?`,
      [payment.plan_id, payment.billing_cycle, payment.user_id]
    );
    const [[updatedUser]] = await connection.query(
      'SELECT plan_expires_at FROM users WHERE id = ? LIMIT 1',
      [payment.user_id]
    );
    await connection.query(
      `UPDATE plan_payments
       SET status = 'successful', paystack_transaction_id = ?, paid_at = ?
       WHERE id = ?`,
      [
        transaction.id ? String(transaction.id) : null,
        paidAt,
        payment.id,
      ]
    );
    await connection.commit();
    transactionStarted = false;
    activity = {
      userId: payment.user_id,
      action: 'PLAN_PAYMENT_SUCCEEDED',
      details: {
        reference: payment.reference,
        planSlug: payment.plan_slug,
        billingCycle: payment.billing_cycle,
        amountKsh: Number(payment.amount_subunits) / KES_SUBUNITS,
        currency: payment.currency,
      },
      ipAddress,
    };
    paymentNotification = {
      userId: payment.user_id,
      reference: payment.reference,
      planName: payment.plan_name,
      amountKsh: Number(payment.amount_subunits) / KES_SUBUNITS,
      currency: payment.currency,
      paidAt,
      expiresAt: updatedUser.plan_expires_at,
      sourceAccountId: null,
      phoneNumber: null,
    };
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  if (activity) await logActivity(activity);
  if (paymentNotification) {
    try {
      const [accounts] = await pool.query(
        `SELECT id, phone_number
         FROM whatsapp_accounts
         WHERE user_id = ? AND phone_number IS NOT NULL
         ORDER BY last_connected_at DESC
         LIMIT 1`,
        [paymentNotification.userId]
      );
      paymentNotification.sourceAccountId = accounts[0]?.id || null;
      paymentNotification.phoneNumber = accounts[0]?.phone_number || null;
      const { notifyPaymentReceipt } = require('./notificationService');
      await notifyPaymentReceipt(paymentNotification);
    } catch (error) {
      console.error('Failed to queue WhatsApp payment receipt:', error.message);
    }
  }
  return { found: true, paid: true, planName };
}

async function verifyPaymentForUser(reference, userId, ipAddress) {
  if (typeof reference !== 'string' || reference.length > 96) {
    throw paymentError(400, 'A valid payment reference is required.');
  }
  const [rows] = await pool.query(
    'SELECT status FROM plan_payments WHERE reference = ? AND user_id = ? LIMIT 1',
    [reference, userId]
  );
  if (rows.length === 0) {
    throw paymentError(404, 'Payment reference not found.');
  }
  if (rows[0].status === 'successful') {
    return { found: true, paid: true, alreadyProcessed: true };
  }
  if (rows[0].status === 'failed') {
    return { found: true, paid: false, status: 'failed' };
  }

  const transaction = await getVerifiedTransaction(reference);
  if (transaction.status !== 'success') {
    await setFailedIfTerminal(reference, transaction.status);
    return { found: true, paid: false, status: transaction.status };
  }
  return settleSuccessfulPayment(transaction, { userId, ipAddress });
}

async function processSuccessfulWebhook(transaction) {
  return settleSuccessfulPayment(transaction);
}

module.exports = {
  createPlanPayment,
  processSuccessfulWebhook,
  verifyPaymentForUser,
  verifyWebhookSignature,
};
