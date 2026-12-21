const crypto = require('crypto');
const express = require('express');
const pool = require('../config/database');
const { authenticateApiKey } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const {
  sendWhatsAppMessage,
  sendWhatsAppMedia,
  checkWhatsAppNumber,
  listGroups,
  getGroupDetails,
  addGroupParticipants,
  updateGroupSettings,
  getGroupInviteCode,
  revokeGroupInviteCode,
} = require('../services/whatsappGateway');

const router = express.Router();

router.use(authenticateApiKey);

router.get('/status', (req, res) => {
  const account = req.whatsappAccount;
  return res.json({
    success: true,
    data: {
      accountId: account.id,
      label: account.label,
      phoneNumber: account.phone_number,
      status: account.status,
      webhookUrl: account.webhook_url || null,
      lastConnectedAt: account.last_connected_at,
    },
  });
});

/**
 * ApiWap v2 compatible message dispatch:
 * POST /api/v2/messages
 * - type: "text" -> { to, type: "text", text }
 * - type: "media" -> { to, type: "media", media: { kind, url, file_name, caption } }
 */
router.post('/messages', async (req, res) => {
  const account = req.whatsappAccount;
  const to = String(req.body?.to || '').trim();
  const type = String(req.body?.type || 'text').trim().toLowerCase();
  const requestId = crypto.randomUUID();

  if (!to) {
    return res.status(400).json({ success: false, error: '"to" phone number is required', request_id: requestId });
  }

  let logText = '';
  try {
    let result;
    if (type === 'text') {
      const text = String(req.body?.text ?? req.body?.message ?? '');
      if (!text) {
        return res.status(400).json({ success: false, error: '"text" is required for text messages', request_id: requestId });
      }
      logText = text;
      result = await sendWhatsAppMessage(account.id, to, text);
    } else if (type === 'media') {
      const media = req.body?.media;
      if (!media || !media.url) {
        return res.status(400).json({ success: false, error: '"media.url" is required for media messages', request_id: requestId });
      }
      logText = media.caption || `[media:${media.kind || 'file'}] ${media.url}`;
      result = await sendWhatsAppMedia(account.id, to, media);
    } else {
      return res.status(400).json({ success: false, error: 'Unsupported message type. Use "text" or "media".', request_id: requestId });
    }

    const [insertRes] = await pool.query(
      `INSERT INTO message_logs (user_id, whatsapp_account_id, recipient, message_body, status, whatsapp_message_id)
       VALUES (?, ?, ?, ?, 'sent', ?)`,
      [account.user_id, account.id, result.to, logText, result.messageId]
    );

    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'MESSAGE_SENT',
      details: { to: result.to, type, messageId: result.messageId, requestId },
      ipAddress: req.ip,
    });

    return res.status(201).json({
      success: true,
      message: 'Message sent',
      data: {
        id: insertRes.insertId,
        to: result.to.replace(/@c\.us$/, ''),
        type,
        text: logText,
        status: 'success',
        created_at: new Date().toISOString(),
      },
      request_id: requestId,
    });
  } catch (err) {
    await pool
      .query(
        `INSERT INTO message_logs (user_id, whatsapp_account_id, recipient, message_body, status, error_message)
         VALUES (?, ?, ?, ?, 'failed', ?)`,
        [account.user_id, account.id, to, logText || '[media]', err.message]
      )
      .catch(() => {});

    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'MESSAGE_FAILED',
      details: { to, type, error: err.message, requestId },
      ipAddress: req.ip,
    });

    return res.status(err.statusCode || 500).json({
      success: false,
      error: err.message || 'Failed to send WhatsApp message',
      request_id: requestId,
    });
  }
});

/**
 * Check if a phone number is registered on WhatsApp.
 */
router.post('/numbers/check', async (req, res) => {
  const phone = String(req.body?.phone || req.body?.number || '').trim();
  if (!phone) {
    return res.status(400).json({ success: false, error: '"phone" is required' });
  }

  try {
    const data = await checkWhatsAppNumber(req.whatsappAccount.id, phone);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

/**
 * Group management endpoints
 */
router.get('/groups', async (req, res) => {
  try {
    const groups = await listGroups(req.whatsappAccount.id);
    return res.json({ success: true, data: groups });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

router.get('/groups/:id', async (req, res) => {
  try {
    const data = await getGroupDetails(req.whatsappAccount.id, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

router.post('/groups/:id/participants', async (req, res) => {
  const participants = req.body?.participants;
  if (!Array.isArray(participants) || participants.length === 0) {
    return res.status(400).json({ success: false, error: '"participants" array is required' });
  }
  try {
    const data = await addGroupParticipants(req.whatsappAccount.id, req.params.id, participants);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

router.patch('/groups/:id/settings', async (req, res) => {
  try {
    const data = await updateGroupSettings(req.whatsappAccount.id, req.params.id, {
      messagesAdminsOnly: req.body?.messagesAdminsOnly,
      infoAdminsOnly: req.body?.infoAdminsOnly,
    });
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

router.get('/groups/:id/invite-code', async (req, res) => {
  try {
    const data = await getGroupInviteCode(req.whatsappAccount.id, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

router.post('/groups/:id/invite-code/revoke', async (req, res) => {
  try {
    const data = await revokeGroupInviteCode(req.whatsappAccount.id, req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: err.message });
  }
});

module.exports = router;
