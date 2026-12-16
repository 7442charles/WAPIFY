const express = require('express');
const pool = require('../config/database');
const { authenticateApiKey } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const { sendWhatsAppMessage } = require('../services/whatsappManager');

const router = express.Router();

router.use(authenticateApiKey);

/**
 * Check status of the WhatsApp account associated with the API key.
 */
router.get('/status', (req, res) => {
  const account = req.whatsappAccount;
  return res.json({
    accountId: account.id,
    label: account.label,
    phoneNumber: account.phone_number,
    status: account.status,
    lastConnectedAt: account.last_connected_at,
  });
});

/**
 * Send a WhatsApp message using the account's API key.
 * Body: { "to": "15551234567", "message": "Hello from API!" }
 */
router.post('/send', async (req, res) => {
  const account = req.whatsappAccount;
  const to = String(req.body?.to || '').trim();
  const message = String(req.body?.message || '');

  if (!to || !message) {
    return res.status(400).json({ error: 'Both "to" and "message" fields are required' });
  }

  try {
    const result = await sendWhatsAppMessage(account.id, to, message);

    await pool.query(
      `INSERT INTO message_logs (user_id, whatsapp_account_id, recipient, message_body, status, whatsapp_message_id)
       VALUES (?, ?, ?, ?, 'sent', ?)`,
      [account.user_id, account.id, result.to, message, result.messageId]
    );

    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'MESSAGE_SENT',
      details: { to: result.to, messageId: result.messageId },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      accountId: account.id,
      to: result.to,
      messageId: result.messageId,
    });
  } catch (err) {
    await pool
      .query(
        `INSERT INTO message_logs (user_id, whatsapp_account_id, recipient, message_body, status, error_message)
         VALUES (?, ?, ?, ?, 'failed', ?)`,
        [account.user_id, account.id, to, message, err.message]
      )
      .catch(() => {});

    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'MESSAGE_FAILED',
      details: { to, error: err.message },
      ipAddress: req.ip,
    });

    const statusCode = err.statusCode || 500;
    return res.status(statusCode).json({
      success: false,
      error: err.message || 'Failed to send WhatsApp message',
    });
  }
});

module.exports = router;
