const crypto = require('crypto');
const express = require('express');
const pool = require('../config/database');
const { authenticateJWT } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const { insertAccountWithWorker } = require('../services/whatsappWorkers');
const {
  startSession,
  getSessionState,
  requestPairingCode,
  destroySession,
} = require('../services/whatsappGateway');

const router = express.Router();
const loggedQrApiStates = new Map();

router.use(authenticateJWT);

function logQrApiState(accountId, status, qrDataUrl) {
  const qrAvailable = typeof qrDataUrl === 'string' && qrDataUrl.startsWith('data:image/');
  const stateKey = `${status}:${qrAvailable}`;
  if (loggedQrApiStates.get(accountId) === stateKey) return;

  loggedQrApiStates.set(accountId, stateKey);
  const qrDetails = qrAvailable
    ? `present (${Buffer.byteLength(qrDataUrl, 'utf8')} bytes)`
    : 'absent';
  console.info(`QR API account #${accountId}: status=${status}, QR image ${qrDetails}.`);
}

function generateApiKey() {
  return `wa_${crypto.randomBytes(32).toString('hex')}`;
}

function generateSessionId(userId) {
  return `u${userId}_${crypto.randomBytes(8).toString('hex')}`;
}

/**
 * List all WhatsApp accounts for the authenticated user,
 * including total count and connected count.
 */
router.get('/', async (req, res) => {
  try {
    const [accounts] = await pool.query(
      `SELECT id, label, session_id, phone_number, status, api_key, webhook_url, last_connected_at, created_at
       FROM whatsapp_accounts
       WHERE user_id = ?
       ORDER BY created_at DESC`,
      [req.user.id]
    );

    const connectedCount = accounts.filter((a) => a.status === 'connected').length;
    const [[messageStats]] = await pool.query(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END), 0) AS overall,
         COALESCE(SUM(CASE WHEN status = 'sent' AND created_at >= CURRENT_DATE THEN 1 ELSE 0 END), 0) AS today,
         COALESCE(SUM(CASE WHEN status = 'sent' AND created_at >= DATE_SUB(CURRENT_DATE, INTERVAL 6 DAY) THEN 1 ELSE 0 END), 0) AS last7Days,
         COALESCE(SUM(CASE WHEN status = 'sent' AND created_at >= DATE_SUB(CURRENT_DATE, INTERVAL 1 MONTH) THEN 1 ELSE 0 END), 0) AS lastMonth
       FROM message_logs
       WHERE user_id = ?`,
      [req.user.id]
    );

    return res.json({
      totalAccounts: accounts.length,
      connectedCount,
      messageMetrics: {
        overall: Number(messageStats.overall || 0),
        today: Number(messageStats.today || 0),
        last7Days: Number(messageStats.last7Days || 0),
        lastMonth: Number(messageStats.lastMonth || 0),
      },
      maxAccounts: req.user.role === 'super_admin' ? 999 : Number(req.user.max_accounts || 1),
      plan: {
        slug: req.user.plan_slug || 'trial',
        name: req.user.plan_name || 'Free Trial',
        expiresAt: req.user.plan_expires_at,
      },
      accounts,
    });
  } catch (err) {
    console.error('List accounts error:', err);
    return res.status(500).json({ error: 'Failed to list WhatsApp accounts' });
  }
});

/**
 * Create a new WhatsApp account connection, generate its API key,
 * and start the whatsapp-web.js QR pairing session.
 */
router.post('/', async (req, res) => {
  try {
    if (req.user.role !== 'super_admin') {
      if (req.user.plan_expires_at && new Date(req.user.plan_expires_at) < new Date()) {
        return res.status(403).json({
          error: 'Your subscription plan has expired. Please upgrade or renew on the Pricing page.',
        });
      }
      const maxAccounts = Number(req.user.max_accounts || 1);
      const [[countRow]] = await pool.query(
        'SELECT COUNT(*) AS cnt FROM whatsapp_accounts WHERE user_id = ?',
        [req.user.id]
      );
      if (Number(countRow.cnt) >= maxAccounts) {
        return res.status(403).json({
          error: `Plan limit reached (${countRow.cnt}/${maxAccounts} WhatsApp accounts). Upgrade your plan on /pricing to connect more numbers.`,
        });
      }
    }

    const label = String(req.body?.label || 'WhatsApp Account').trim().slice(0, 100) || 'WhatsApp Account';
    const sessionId = generateSessionId(req.user.id);
    const apiKey = generateApiKey();

    const { result } = await insertAccountWithWorker({
      userId: req.user.id,
      sessionId,
      label,
      apiKey,
    });

    const [rows] = await pool.query('SELECT * FROM whatsapp_accounts WHERE id = ?', [
      result.insertId,
    ]);
    const account = rows[0];

    await logActivity({
      userId: req.user.id,
      whatsappAccountId: account.id,
      action: 'WA_SESSION_CREATED',
      details: { label, sessionId },
      ipAddress: req.ip,
    });

    // Kick off whatsapp-web.js initialization in background
    startSession(account).catch((err) =>
      console.error(`Error starting session ${account.id}:`, err.message)
    );

    return res.status(201).json({
      account: {
        id: account.id,
        label: account.label,
        session_id: account.session_id,
        phone_number: account.phone_number,
        status: account.status,
        api_key: account.api_key,
        created_at: account.created_at,
      },
      message: 'WhatsApp session initialized. Poll GET /api/accounts/:id/qr to scan the QR code.',
    });
  } catch (err) {
    console.error('Create account error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.statusCode === 503 ? err.message : 'Failed to create WhatsApp account',
    });
  }
});

/**
 * Get the current QR code (as data URL) and live status for an account.
 */
router.get('/:id/qr', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT * FROM whatsapp_accounts WHERE id = ? AND user_id = ? LIMIT 1',
      [accountId, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp account not found' });
    }

    const account = rows[0];
    let session = await getSessionState(account.id);

    if (!session && account.status !== 'connected' && account.status !== 'failed') {
      session = await startSession(account);
    }

    const status = session?.status || account.status;
    const qrDataUrl = session?.qrDataUrl || null;
    logQrApiState(accountId, status, qrDataUrl);

    return res.json({
      id: account.id,
      status,
      phoneNumber: account.phone_number,
      qrDataUrl,
      pairingCode: session?.pairingCode || null,
      error: session?.errorMessage || null,
    });
  } catch (err) {
    console.error('Get QR error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.statusCode === 503 ? err.message : 'Failed to retrieve QR code',
    });
  }
});

router.post('/:id/retry', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT * FROM whatsapp_accounts WHERE id = ? AND user_id = ? LIMIT 1',
      [accountId, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp account not found' });
    }
    if (rows[0].status !== 'failed') {
      return res.status(409).json({ error: 'This WhatsApp account is not in a failed state.' });
    }

    await destroySession(accountId, rows[0].session_id, { removeAuthData: true });
    await pool.query(
      "UPDATE whatsapp_accounts SET status = 'disconnected' WHERE id = ?",
      [accountId]
    );
    await startSession({ ...rows[0], status: 'disconnected' });
    console.info(`WhatsApp account #${accountId}: retry requested by its owner.`);
    return res.status(202).json({ status: 'starting' });
  } catch (err) {
    console.error('Retry WhatsApp session error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : 'Failed to retry WhatsApp session',
    });
  }
});

router.post('/:id/pairing-code', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT * FROM whatsapp_accounts WHERE id = ? AND user_id = ? LIMIT 1',
      [accountId, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp account not found' });
    }

    const account = rows[0];
    console.info(`Pairing code request received for WhatsApp account #${accountId}.`);
    if (!(await getSessionState(accountId))) {
      await startSession(account);
    }
    const pairingCode = await requestPairingCode(accountId, req.body?.phone_number);
    console.info(`Pairing code request completed for WhatsApp account #${accountId}.`);
    return res.json({ pairingCode });
  } catch (err) {
    console.error('Request pairing code error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : 'Failed to request WhatsApp pairing code',
    });
  }
});

/**
 * Regenerate API key for a specific WhatsApp account.
 */
router.post('/:id/regenerate-key', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT id FROM whatsapp_accounts WHERE id = ? AND user_id = ? LIMIT 1',
      [accountId, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp account not found' });
    }

    const newApiKey = generateApiKey();
    await pool.query('UPDATE whatsapp_accounts SET api_key = ? WHERE id = ?', [
      newApiKey,
      accountId,
    ]);

    await logActivity({
      userId: req.user.id,
      whatsappAccountId: accountId,
      action: 'API_KEY_REGENERATED',
      ipAddress: req.ip,
    });

    return res.json({ id: accountId, api_key: newApiKey });
  } catch (err) {
    console.error('Regenerate key error:', err);
    return res.status(500).json({ error: 'Failed to regenerate API key' });
  }
});

/**
 * Configure or clear webhook URL for incoming WhatsApp messages.
 */
router.patch('/:id/webhook', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const rawUrl = String(req.body?.webhook_url || '').trim();

    if (rawUrl) {
      let parsed;
      try {
        parsed = new URL(rawUrl);
      } catch {
        return res.status(400).json({ error: 'Invalid webhook URL' });
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return res.status(400).json({ error: 'Webhook URL must use http or https' });
      }
    }

    const [rows] = await pool.query(
      'SELECT id FROM whatsapp_accounts WHERE id = ? AND user_id = ? LIMIT 1',
      [accountId, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp account not found' });
    }

    const webhookUrl = rawUrl || null;
    await pool.query('UPDATE whatsapp_accounts SET webhook_url = ? WHERE id = ?', [
      webhookUrl,
      accountId,
    ]);

    await logActivity({
      userId: req.user.id,
      whatsappAccountId: accountId,
      action: 'WEBHOOK_UPDATED',
      details: { webhookUrl },
      ipAddress: req.ip,
    });

    return res.json({ id: accountId, webhook_url: webhookUrl });
  } catch (err) {
    console.error('Update webhook error:', err);
    return res.status(500).json({ error: 'Failed to update webhook URL' });
  }
});

/**
 * Disconnect and delete a WhatsApp account.
 */
router.delete('/:id', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const [rows] = await pool.query(
      'SELECT id, session_id, label FROM whatsapp_accounts WHERE id = ? AND user_id = ? LIMIT 1',
      [accountId, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'WhatsApp account not found' });
    }

    const account = rows[0];
    await destroySession(account.id, account.session_id, { removeAuthData: true });
    await pool.query('DELETE FROM whatsapp_accounts WHERE id = ?', [account.id]);

    await logActivity({
      userId: req.user.id,
      action: 'WA_ACCOUNT_DELETED',
      details: { accountId: account.id, label: account.label },
      ipAddress: req.ip,
    });

    return res.json({ deleted: true, id: account.id });
  } catch (err) {
    console.error('Delete account error:', err);
    return res.status(err.statusCode || 500).json({
      error: err.statusCode === 503 ? err.message : 'Failed to delete WhatsApp account',
    });
  }
});

module.exports = router;
