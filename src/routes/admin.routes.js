const crypto = require('crypto');
const express = require('express');
const pool = require('../config/database');
const { authenticateJWT, requireSuperAdmin } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const { destroySession } = require('../services/whatsappGateway');
const { parseJsonIfString } = require('../utils/json');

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
         SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failedMessages
       FROM message_logs`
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
 * Full activity log stream with optional filters (action, userId, limit, offset).
 */
router.get('/activity', async (req, res) => {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const action = req.query.action ? String(req.query.action).trim() : null;
    const userId = req.query.userId ? Number(req.query.userId) : null;

    const conditions = [];
    const params = [];

    if (action) {
      conditions.push('al.action = ?');
      params.push(action);
    }
    if (userId) {
      conditions.push('al.user_id = ?');
      params.push(userId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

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
      limit,
      offset,
    });
  } catch (err) {
    console.error('Admin activity error:', err);
    return res.status(500).json({ error: 'Failed to load activity logs' });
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
