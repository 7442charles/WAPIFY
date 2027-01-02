const crypto = require('crypto');
const express = require('express');
const pool = require('../config/database');
const { authenticateJWT, requireSuperAdmin } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const { destroySession } = require('../services/whatsappGateway');
const { parseJsonIfString } = require('../utils/json');
const { withPlanPricing } = require('../utils/planPricing');

const router = express.Router();

router.use(authenticateJWT, requireSuperAdmin);

/**
 * Super admin platform overview: users, WhatsApp accounts, messages, and recent activity.
 */
router.get('/overview', async (req, res) => {
  try {
    const [[userStats]] = await pool.query(
      'SELECT COUNT(*) AS totalUsers FROM users'
    );
    const [[accountStats]] = await pool.query(
      `SELECT
         COUNT(*) AS totalAccounts,
         SUM(CASE WHEN status = 'connected' THEN 1 ELSE 0 END) AS connectedAccounts
       FROM whatsapp_accounts`
    );
    const [[messageStats]] = await pool.query(
      `SELECT
         COUNT(*) AS totalMessages,
         SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sentMessages,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedMessages,
         SUM(CASE WHEN status = 'sent' AND created_at >= CURRENT_DATE THEN 1 ELSE 0 END) AS sentToday,
         SUM(CASE WHEN status = 'sent' AND created_at >= DATE_SUB(CURRENT_DATE, INTERVAL 6 DAY) THEN 1 ELSE 0 END) AS sentLast7Days,
         SUM(CASE WHEN status = 'sent' AND created_at >= DATE_SUB(CURRENT_DATE, INTERVAL 1 MONTH) THEN 1 ELSE 0 END) AS sentLastMonth
       FROM message_logs`
    );
    const [[paymentStats]] = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'successful' THEN amount_subunits ELSE 0 END), 0) AS lifetimePaidSubunits,
         COALESCE(SUM(CASE
           WHEN status = 'successful'
             AND paid_at >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
             AND paid_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)
           THEN amount_subunits ELSE 0 END), 0) AS monthlyPaidSubunits,
         COALESCE(SUM(CASE WHEN status = 'successful' THEN 1 ELSE 0 END), 0) AS successfulPayments,
         COALESCE(SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END), 0) AS pendingPayments
       FROM plan_payments`
    );
    const [recentActivity] = await pool.query(
      `SELECT al.id, al.action, al.details, al.ip_address, al.created_at,
              u.email AS user_email, wa.label AS account_label, wa.phone_number
       FROM activity_logs al
       LEFT JOIN users u ON u.id = al.user_id
       LEFT JOIN whatsapp_accounts wa ON wa.id = al.whatsapp_account_id
       ORDER BY al.created_at DESC
       LIMIT 25`
    );

    return res.json({
      stats: {
        totalUsers: Number(userStats.totalUsers || 0),
        totalAccounts: Number(accountStats.totalAccounts || 0),
        connectedAccounts: Number(accountStats.connectedAccounts || 0),
        totalMessages: Number(messageStats.totalMessages || 0),
        sentMessages: Number(messageStats.sentMessages || 0),
        failedMessages: Number(messageStats.failedMessages || 0),
        sentToday: Number(messageStats.sentToday || 0),
        sentLast7Days: Number(messageStats.sentLast7Days || 0),
        sentLastMonth: Number(messageStats.sentLastMonth || 0),
        lifetimePaymentsKsh: Number(paymentStats.lifetimePaidSubunits || 0) / 100,
        monthlyPaymentsKsh: Number(paymentStats.monthlyPaidSubunits || 0) / 100,
        successfulPayments: Number(paymentStats.successfulPayments || 0),
        pendingPayments: Number(paymentStats.pendingPayments || 0),
      },
      recentActivity: recentActivity.map((row) => ({
        ...row,
        details: parseJsonIfString(row.details),
      })),
    });
  } catch (err) {
    console.error('Admin overview error:', err);
    return res.status(500).json({ error: 'Failed to load platform overview' });
  }
});

router.get('/plans', async (req, res) => {
  try {
    const [plans] = await pool.query(
      `SELECT id, slug, name, price_ksh, billing_days, max_accounts, is_recommended,
              is_public, supports_annual, features
       FROM plans ORDER BY price_ksh ASC, id ASC`
    );
    return res.json({
      plans: plans.map((plan) => withPlanPricing({
        ...plan,
        features: parseJsonIfString(plan.features),
      })),
    });
  } catch (err) {
    console.error('Admin plans error:', err);
    return res.status(500).json({ error: 'Failed to load plans' });
  }
});

router.patch('/plans/:slug/visibility', async (req, res) => {
  try {
    const slug = String(req.params.slug || '').trim().toLowerCase();
    const isPublic = req.body?.is_public;
    if (typeof isPublic !== 'boolean') {
      return res.status(400).json({ error: 'is_public must be a boolean.' });
    }

    const [plans] = await pool.query(
      'SELECT id, slug, name FROM plans WHERE slug = ? LIMIT 1',
      [slug]
    );
    if (plans.length === 0) {
      return res.status(404).json({ error: 'Plan not found' });
    }

    await pool.query('UPDATE plans SET is_public = ? WHERE id = ?', [
      isPublic ? 1 : 0,
      plans[0].id,
    ]);
    await logActivity({
      userId: req.user.id,
      action: 'ADMIN_PLAN_VISIBILITY_CHANGED',
      details: { planSlug: plans[0].slug, isPublic },
      ipAddress: req.ip,
    });
    return res.json({ ok: true, plan: plans[0].slug, is_public: isPublic });
  } catch (err) {
    console.error('Admin plan visibility error:', err);
    return res.status(500).json({ error: 'Failed to update plan visibility' });
  }
});

/**
 * List all users with their WhatsApp account counts.
 */
router.get('/users', async (req, res) => {
  try {
    const [users] = await pool.query(
      `SELECT u.id, u.email, u.role, u.account_type, u.company_name,
              u.billing_cycle, u.plan_expires_at, u.created_at,
              p.slug AS plan_slug, p.name AS plan_name, p.max_accounts,
              COUNT(DISTINCT wa.id) AS total_accounts,
              SUM(CASE WHEN wa.status = 'connected' THEN 1 ELSE 0 END) AS connected_accounts
       FROM users u
       LEFT JOIN plans p ON p.id = u.plan_id
       LEFT JOIN whatsapp_accounts wa ON wa.user_id = u.id
       GROUP BY u.id
       ORDER BY u.created_at DESC`
    );
    return res.json({ users });
  } catch (err) {
    console.error('Admin users error:', err);
    return res.status(500).json({ error: 'Failed to load users' });
  }
});

/**
 * Super admin can assign or upgrade a client's payment plan.
 */
router.patch('/users/:id/plan', async (req, res) => {
  try {
    const userId = Number(req.params.id);
    const slug = String(req.body?.plan_slug || '').trim().toLowerCase();
    const requestedCycle = String(req.body?.billing_cycle || 'monthly').trim().toLowerCase();
    if (!['monthly', 'annual'].includes(requestedCycle)) {
      return res.status(400).json({ error: 'Billing cycle must be monthly or annual.' });
    }

    const [planRows] = await pool.query('SELECT * FROM plans WHERE slug = ? LIMIT 1', [slug]);
    if (planRows.length === 0) {
      return res.status(404).json({ error: 'Plan not found' });
    }
    const plan = planRows[0];
    if (plan.slug !== 'trial' && requestedCycle === 'annual' && !Number(plan.supports_annual)) {
      return res.status(400).json({ error: 'This plan is available with monthly billing only.' });
    }
    const billingCycle = plan.slug === 'trial' ? 'monthly' : requestedCycle;
    const expiryExpression = billingCycle === 'annual'
      ? 'DATE_ADD(NOW(), INTERVAL 12 MONTH)'
      : 'DATE_ADD(NOW(), INTERVAL ? DAY)';
    const params = billingCycle === 'annual'
      ? [plan.id, billingCycle, userId]
      : [plan.id, billingCycle, plan.billing_days, userId];
    await pool.query(
      `UPDATE users
       SET plan_id = ?, billing_cycle = ?, plan_expires_at = ${expiryExpression}
       WHERE id = ?`,
      params
    );
    return res.json({ ok: true, userId, plan: plan.slug, billing_cycle: billingCycle });
  } catch (err) {
    console.error('Admin assign plan error:', err);
    return res.status(500).json({ error: 'Failed to update client plan' });
  }
});

/**
 * List all WhatsApp accounts across all tenants.
 */
router.get('/accounts', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT wa.id, wa.user_id, u.email AS user_email, wa.label, wa.session_id,
              wa.phone_number, wa.status, wa.api_key, wa.last_connected_at, wa.created_at
       FROM whatsapp_accounts wa
       JOIN users u ON u.id = wa.user_id
       ORDER BY wa.created_at DESC`
    );
    const accounts = rows.map((r) => ({
      ...r,
      api_key_preview: r.api_key ? `${r.api_key.slice(0, 10)}...${r.api_key.slice(-6)}` : '-',
      api_key: undefined,
    }));
    return res.json({ accounts });
  } catch (err) {
    console.error('Admin accounts error:', err);
    return res.status(500).json({ error: 'Failed to load accounts' });
  }
});

/**
 * Super admin can revoke (rotate) the API key of any WhatsApp instance.
 */
router.post('/accounts/:id/revoke-key', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT id, user_id, label, phone_number FROM whatsapp_accounts WHERE id = ? LIMIT 1',
      [accountId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp instance not found' });
    }

    const account = rows[0];
    const newApiKey = `wa_${crypto.randomBytes(32).toString('hex')}`;
    await pool.query('UPDATE whatsapp_accounts SET api_key = ? WHERE id = ?', [
      newApiKey,
      accountId,
    ]);

    await logActivity({
      userId: req.user.id,
      whatsappAccountId: accountId,
      action: 'ADMIN_REVOKED_API_KEY',
      details: { targetUserId: account.user_id, label: account.label, phoneNumber: account.phone_number },
      ipAddress: req.ip,
    });

    return res.json({
      ok: true,
      id: accountId,
      api_key_preview: `${newApiKey.slice(0, 10)}...${newApiKey.slice(-6)}`,
    });
  } catch (err) {
    console.error('Admin revoke key error:', err);
    return res.status(500).json({ error: 'Failed to revoke API key' });
  }
});

/**
 * Super admin can revoke (disconnect & delete) any WhatsApp instance/number.
 */
router.delete('/accounts/:id', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT id, user_id, session_id, label, phone_number FROM whatsapp_accounts WHERE id = ? LIMIT 1',
      [accountId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp instance not found' });
    }

    const account = rows[0];
    await destroySession(account.id, account.session_id, { removeAuthData: true });
    await pool.query('DELETE FROM whatsapp_accounts WHERE id = ?', [account.id]);

    await logActivity({
      userId: req.user.id,
      action: 'ADMIN_REVOKED_INSTANCE',
      details: {
        revokedAccountId: account.id,
        targetUserId: account.user_id,
        label: account.label,
        phoneNumber: account.phone_number,
      },
      ipAddress: req.ip,
    });

    return res.json({ ok: true, id: account.id });
  } catch (err) {
    console.error('Admin revoke instance error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.statusCode === 503 ? err.message : 'Failed to revoke WhatsApp instance',
    });
  }
});

/**
 * Full activity log stream with optional filters (action, userId, userEmail, limit, offset).
 */
router.get('/activity', async (req, res) => {
  try {
    const limit = 10;
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const action = req.query.action ? String(req.query.action).trim() : null;
    const userId = req.query.userId ? Number(req.query.userId) : null;
    const userEmail = req.query.userEmail ? String(req.query.userEmail).trim() : null;

    const conditions = [];
    const params = [];

    if (action) {
      conditions.push('al.action LIKE ?');
      params.push(`%${action}%`);
    }
    if (userId) {
      conditions.push('al.user_id = ?');
      params.push(userId);
    }
    if (userEmail) {
      conditions.push('u.email LIKE ?');
      params.push(`%${userEmail}%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [[count]] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM activity_logs al
       LEFT JOIN users u ON u.id = al.user_id
       ${whereClause}`,
      params
    );
    const [logs] = await pool.query(
      `SELECT al.id, al.user_id, al.whatsapp_account_id, al.action, al.details,
              al.ip_address, al.created_at,
              u.email AS user_email, wa.label AS account_label, wa.phone_number
       FROM activity_logs al
       LEFT JOIN users u ON u.id = al.user_id
       LEFT JOIN whatsapp_accounts wa ON wa.id = al.whatsapp_account_id
       ${whereClause}
       ORDER BY al.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    return res.json({
      logs: logs.map((row) => ({ ...row, details: parseJsonIfString(row.details) })),
      total: Number(count.total),
      limit,
      offset,
    });
  } catch (err) {
    console.error('Admin activity error:', err);
    return res.status(500).json({ error: 'Failed to load activity logs' });
  }
});

router.get('/whatsapp-account', async (req, res) => {
  try {
    const [accounts] = await pool.query(
      `SELECT wa.id, wa.label, wa.phone_number, wa.status, wa.last_connected_at, wa.created_at
       FROM whatsapp_accounts wa
       WHERE wa.user_id = ?
       ORDER BY wa.last_connected_at DESC, wa.created_at DESC`,
      [req.user.id]
    );

    if (accounts.length === 0) {
      return res.json({ account: null, metrics: null });
    }

    const account = accounts[0];
    let liveStatus = account.status;
    try {
      const { getSessionState } = require('../services/whatsappGateway');
      const liveSession = await getSessionState(account.id);
      liveStatus = liveSession?.status || account.status;
    } catch (err) {
      console.warn(`Unable to verify live status for admin WhatsApp account ${account.id}: ${err.message}`);
    }
    account.status = liveStatus;
    const [[messageMetrics]] = await pool.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM message_logs
       WHERE whatsapp_account_id = ?`,
      [account.id]
    );
    const [[notificationMetrics]] = await pool.query(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM notification_logs
       WHERE admin_account_id = ?`,
      [account.id]
    );

    return res.json({
      account,
      metrics: {
        messagesTotal: Number(messageMetrics.total || 0),
        messagesSent: Number(messageMetrics.sent || 0),
        messagesFailed: Number(messageMetrics.failed || 0),
        notificationsTotal: Number(notificationMetrics.total || 0),
        notificationsSent: Number(notificationMetrics.sent || 0),
        notificationsFailed: Number(notificationMetrics.failed || 0),
      },
    });
  } catch (err) {
    console.error('Admin WhatsApp account metrics error:', err);
    return res.status(500).json({ error: 'Failed to load admin WhatsApp account.' });
  }
});

router.get('/notifications', async (req, res) => {
  try {
    const limit = 10;
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const [[count]] = await pool.query('SELECT COUNT(*) AS total FROM notification_logs');
    const [notifications] = await pool.query(
      `SELECT nl.id, nl.user_id, u.email AS user_email, nl.recipient,
              nl.notification_type, nl.reference, nl.message, nl.status,
             nl.error_message, nl.media_url, nl.media_filename, nl.created_at, nl.sent_at,
              admin_wa.phone_number AS admin_phone_number
       FROM notification_logs nl
       LEFT JOIN users u ON u.id = nl.user_id
       LEFT JOIN whatsapp_accounts admin_wa ON admin_wa.id = nl.admin_account_id
       ORDER BY nl.created_at DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );
    return res.json({
      notifications,
      total: Number(count.total),
      limit,
      offset,
    });

  } catch (err) {
    console.error('Admin notifications error:', err);
    return res.status(500).json({ error: 'Failed to load notification copies.' });
  }
});

router.post('/notifications/send', async (req, res) => {
  try {
    const userId = Number(req.body?.user_id);
    const recipient = String(req.body?.recipient || '').trim();
    const message = String(req.body?.message || '').trim();
    if ((!userId && !recipient) || !message) {
      return res.status(400).json({ error: 'Provide a customer or recipient and a message.' });
    }

    let normalizedRecipient = recipient;
    let resolvedUserId = Number.isFinite(userId) && userId > 0 ? userId : null;
    if (resolvedUserId) {
      const [users] = await pool.query(
        `SELECT u.id, wa.phone_number
         FROM users u
         LEFT JOIN whatsapp_accounts wa ON wa.id = (
           SELECT wa2.id FROM whatsapp_accounts wa2
           WHERE wa2.user_id = u.id AND wa2.phone_number IS NOT NULL
           ORDER BY wa2.last_connected_at DESC LIMIT 1
         )
         WHERE u.id = ? LIMIT 1`,
        [resolvedUserId]
      );
      if (users.length === 0) {
        return res.status(404).json({ error: 'Customer not found.' });
      }
      normalizedRecipient = recipient || users[0].phone_number;
    }
    if (!normalizedRecipient) {
      return res.status(400).json({ error: 'The selected customer does not have a WhatsApp number.' });
    }

    const { sendWhatsAppNotification } = require('../services/notificationService');
    const result = await sendWhatsAppNotification({
      userId: resolvedUserId,
      recipient: normalizedRecipient,
      notificationType: 'ADMIN_MESSAGE',
      reference: `admin-message:${Date.now()}:${resolvedUserId || normalizedRecipient}`,
      message,
    });
    return res.json({ ok: true, ...result });
  } catch (err) {
    console.error('Admin send notification error:', err);
    return res.status(500).json({ error: 'Failed to send WhatsApp message.' });
  }
});

router.post('/payments/:reference/resend-receipt', async (req, res) => {
  try {
    const reference = String(req.params.reference || '').trim();
    const [payments] = await pool.query(
      `SELECT pp.user_id, pp.reference, pp.amount_subunits, pp.currency, pp.paid_at,
              p.name AS plan_name, u.plan_expires_at,
              wa.phone_number
       FROM plan_payments pp
       JOIN users u ON u.id = pp.user_id
       JOIN plans p ON p.id = pp.plan_id
       LEFT JOIN whatsapp_accounts wa ON wa.id = (
         SELECT wa2.id FROM whatsapp_accounts wa2
         WHERE wa2.user_id = pp.user_id AND wa2.phone_number IS NOT NULL
         ORDER BY wa2.last_connected_at DESC LIMIT 1
       )
       WHERE pp.reference = ? AND pp.status = 'successful'
       LIMIT 1`,
      [reference]
    );
    if (payments.length === 0) {
      return res.status(404).json({ error: 'Successful payment not found.' });
    }

    const payment = payments[0];
    if (!payment.phone_number) {
      return res.status(400).json({ error: 'This customer does not have a WhatsApp number.' });
    }

    const { notifyPaymentReceipt } = require('../services/notificationService');
    const result = await notifyPaymentReceipt({
      userId: payment.user_id,
      sourceAccountId: null,
      phoneNumber: payment.phone_number,
      reference: payment.reference,
      planName: payment.plan_name,
      amountKsh: Number(payment.amount_subunits) / 100,
      currency: payment.currency,
      paidAt: payment.paid_at,
      expiresAt: payment.plan_expires_at,
    });
    return res.json({ ok: true, result });
  } catch (err) {
    console.error('Admin resend receipt error:', err);
    return res.status(500).json({ error: 'Failed to resend receipt.' });
  }
});

router.get('/payments', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const [[count]] = await pool.query('SELECT COUNT(*) AS total FROM plan_payments');
    const [payments] = await pool.query(
      `SELECT pp.id, pp.user_id, u.email AS user_email, pp.reference,
              p.name AS plan_name, pp.billing_cycle, pp.amount_subunits,
              pp.currency, pp.status, pp.paystack_transaction_id,
              pp.created_at, pp.paid_at,
              COALESCE(user_totals.lifetime_paid_subunits, 0) AS user_lifetime_paid_subunits
       FROM plan_payments pp
       JOIN users u ON u.id = pp.user_id
       JOIN plans p ON p.id = pp.plan_id
       LEFT JOIN (
         SELECT user_id,
                SUM(CASE WHEN status = 'successful' THEN amount_subunits ELSE 0 END) AS lifetime_paid_subunits
         FROM plan_payments
         GROUP BY user_id
       ) user_totals ON user_totals.user_id = pp.user_id
       ORDER BY COALESCE(pp.paid_at, pp.created_at) DESC, pp.id DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    return res.json({
      payments: payments.map((payment) => ({
        ...payment,
        amount_ksh: Number(payment.amount_subunits) / 100,
        user_lifetime_paid_ksh: Number(payment.user_lifetime_paid_subunits) / 100,
      })),
      total: Number(count.total),
      limit,
      offset,
    });
  } catch (err) {
    console.error('Admin payments error:', err);
    return res.status(500).json({ error: 'Failed to load payment history' });
  }
});

router.get('/payments/users', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 100);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const [[count]] = await pool.query(
      'SELECT COUNT(DISTINCT user_id) AS total FROM plan_payments'
    );
    const [users] = await pool.query(
      `SELECT u.id AS user_id, u.email AS user_email,
              COUNT(CASE WHEN pp.status = 'successful' THEN 1 END) AS successful_payments,
              COALESCE(SUM(CASE WHEN pp.status = 'successful' THEN pp.amount_subunits ELSE 0 END), 0) AS lifetime_paid_subunits,
              COALESCE(SUM(CASE
                WHEN pp.status = 'successful'
                  AND pp.paid_at >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
                  AND pp.paid_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)
                THEN pp.amount_subunits ELSE 0 END), 0) AS monthly_paid_subunits,
              MAX(CASE WHEN pp.status = 'successful' THEN pp.paid_at END) AS last_paid_at
       FROM plan_payments pp
       JOIN users u ON u.id = pp.user_id
       GROUP BY u.id
       ORDER BY lifetime_paid_subunits DESC, u.email ASC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    return res.json({
      users: users.map((user) => ({
        ...user,
        successful_payments: Number(user.successful_payments),
        lifetime_paid_ksh: Number(user.lifetime_paid_subunits) / 100,
        monthly_paid_ksh: Number(user.monthly_paid_subunits) / 100,
      })),
      total: Number(count.total),
      limit,
      offset,
    });
  } catch (err) {
    console.error('Admin payment users error:', err);
    return res.status(500).json({ error: 'Failed to load payment totals by user' });
  }
});

/**
 * Message logs across all tenants.
 */
router.get('/messages', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);

    const [messages] = await pool.query(
      `SELECT ml.id, ml.user_id, u.email AS user_email, ml.whatsapp_account_id,
              wa.label AS account_label, wa.phone_number,
              ml.recipient, ml.message_body, ml.status, ml.whatsapp_message_id,
              ml.error_message, ml.created_at
       FROM message_logs ml
       JOIN users u ON u.id = ml.user_id
       JOIN whatsapp_accounts wa ON wa.id = ml.whatsapp_account_id
       ORDER BY ml.created_at DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );

    return res.json({ messages, limit, offset });
  } catch (err) {
    console.error('Admin messages error:', err);
    return res.status(500).json({ error: 'Failed to load message logs' });
  }
});

module.exports = router;
