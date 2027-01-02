const pool = require('../config/database');
const config = require('../config/env');

const WAPIFY_FOOTER = '\n\n— Wapify\nhttps://wapify.chedcodes.com';

function normalizePhone(value) {
  const digits = String(value || '').replace(/[^\d]/g, '');
  return digits || null;
}

async function findAdminWhatsAppAccount() {
  const configuredId = config.whatsapp.adminAccountId;
  const [rows] = await pool.query(
    `SELECT wa.id, wa.phone_number, wa.status
     FROM whatsapp_accounts wa
     JOIN users u ON u.id = wa.user_id
     WHERE (${configuredId ? 'wa.id = ?' : 'u.role = ?'})
       AND wa.status = 'connected'
     ORDER BY wa.last_connected_at DESC
     LIMIT 1`,
    [configuredId || 'super_admin']
  );
  if (rows.length === 0) return null;
  const account = rows[0];
  const { getSessionState } = require('./whatsappGateway');
  try {
    const liveSession = await getSessionState(account.id);
    if (liveSession?.status === 'connected') return account;
  } catch (error) {
    console.warn(`Unable to verify admin WhatsApp worker status ${account.id}: ${error.message}`);
  }
  return null;
}

async function createNotificationLog({
  userId,
  sourceAccountId,
  recipient,
  notificationType,
  reference,
  message,
  media,
}) {
  await pool.query(
    `INSERT INTO notification_logs
       (user_id, source_account_id, recipient, notification_type, reference, message, media_url, media_filename)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      userId || null,
      sourceAccountId || null,
      recipient || null,
      notificationType,
      reference || null,
      message,
      media?.url || null,
      media?.file_name || null,
    ]
  );
  const [[row]] = await pool.query(
    `SELECT id FROM notification_logs
     WHERE user_id <=> ? AND notification_type = ? AND reference <=> ?
     ORDER BY id DESC LIMIT 1`,
    [userId || null, notificationType, reference || null]
  );
  return row.id;
}

async function updateNotificationLog(id, fields) {
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const setClause = keys.map((key) => `${key} = ?`).join(', ');
  await pool.query(
    `UPDATE notification_logs SET ${setClause} WHERE id = ?`,
    [...keys.map((key) => fields[key]), id]
  );
}

async function sendWhatsAppNotification({
  userId,
  sourceAccountId,
  recipient,
  notificationType,
  reference,
  message,
  media,
}) {
  const normalizedRecipient = normalizePhone(recipient);
  const messageWithFooter = String(message || '').includes(WAPIFY_FOOTER)
    ? message
    : `${message}${WAPIFY_FOOTER}`;
  let notificationId;
  try {
    notificationId = await createNotificationLog({
      userId,
      sourceAccountId,
      recipient: normalizedRecipient,
      notificationType,
      reference,
      message: messageWithFooter,
      media,
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      const [[existing]] = await pool.query(
        `SELECT id FROM notification_logs
         WHERE user_id <=> ? AND notification_type = ? AND reference <=> ?
         ORDER BY id DESC LIMIT 1`,
        [userId || null, notificationType, reference || null]
      );
      if (!existing) throw error;
      notificationId = existing.id;
      await updateNotificationLog(notificationId, {
        recipient: normalizedRecipient,
        message: messageWithFooter,
        media_url: media?.url || null,
        media_filename: media?.file_name || null,
        status: normalizedRecipient ? 'pending' : 'pending',
        error_message: null,
      });
    } else {
    throw error;
    }
  }

  if (!normalizedRecipient) {
    await updateNotificationLog(notificationId, { status: 'pending' });
    return { queued: true, notificationId };
  }

  const adminAccount = await findAdminWhatsAppAccount();
  if (!adminAccount) {
    await updateNotificationLog(notificationId, {
      status: 'failed',
      error_message: 'No connected super-admin WhatsApp account is available.',
    });
    return { sent: false, notificationId };
  }

  try {
    const { sendWhatsAppMessage, sendWhatsAppMedia } = require('./whatsappGateway');
    await sendWhatsAppMessage(adminAccount.id, normalizedRecipient, messageWithFooter);
    if (media) {
      await sendWhatsAppMedia(adminAccount.id, normalizedRecipient, media);
    }
    if (userId) {
      await pool.query(
        `INSERT INTO message_logs
           (user_id, whatsapp_account_id, recipient, message_body, status)
         VALUES (?, ?, ?, ?, 'sent')`,
        [userId, adminAccount.id, normalizedRecipient, messageWithFooter]
      );
    }
    await updateNotificationLog(notificationId, {
      admin_account_id: adminAccount.id,
      status: 'sent',
      sent_at: new Date(),
      error_message: null,
    });
    return { sent: true, notificationId };
  } catch (error) {
    if (userId) {
      await pool.query(
        `INSERT INTO message_logs
           (user_id, whatsapp_account_id, recipient, message_body, status, error_message)
         VALUES (?, ?, ?, ?, 'failed', ?)`,
        [userId, adminAccount.id, normalizedRecipient, messageWithFooter, error.message]
      ).catch((logError) =>
        console.error('Failed to record admin WhatsApp message failure:', logError.message)
      );
    }
    await updateNotificationLog(notificationId, {
      admin_account_id: adminAccount.id,
      status: 'failed',
      error_message: error.message,
    });
    return { sent: false, notificationId, error: error.message };
  }
}

async function flushPendingNotifications(userId, recipient) {
  const normalizedRecipient = normalizePhone(recipient);
  if (!normalizedRecipient) return;
  const [pending] = await pool.query(
    `SELECT id, notification_type, reference, message, media_url, media_filename
     FROM notification_logs
     WHERE user_id = ? AND status = 'pending' AND recipient IS NULL`,
    [userId]
  );
  for (const notification of pending) {
    await sendWhatsAppNotification({
      userId,
      recipient: normalizedRecipient,
      notificationType: notification.notification_type,
      reference: notification.reference,
      message: notification.message,
      media: notification.media_url
        ? { url: notification.media_url, file_name: notification.media_filename }
        : undefined,
    });
  }
}

async function notifyWhatsAppConnected({ userId, accountId, phoneNumber }) {
  const recipient = normalizePhone(phoneNumber);
  const message =
    'Welcome to Wapify! Your WhatsApp number is now connected.\n\n'
    + 'Next steps:\n'
    + '1. Open your dashboard to manage your API key and webhook.\n'
    + '2. Use the API documentation to send messages and media.\n'
    + '3. Keep your API key private and monitor message logs.\n\n'
    + 'Reply to this number if you need support.';
  await sendWhatsAppNotification({
    userId,
    sourceAccountId: accountId,
    recipient,
    notificationType: 'WA_CONNECTED_WELCOME',
    reference: `account:${accountId}`,
    message,
  });
  await flushPendingNotifications(userId, recipient);
}

async function notifyWhatsAppDisconnected({ userId, accountId, label, phoneNumber }) {
  const recipient = normalizePhone(phoneNumber);
  if (!recipient) return { sent: false, notificationId: null, error: 'No phone number available.' };

  const message =
    `Your ${label || 'Wapify'} WhatsApp account has disconnected from Wapify.\n\n`
    + 'Please log in to your Client Dashboard and check the WhatsApp connection status. '
    + 'If you did not initiate a logout or disconnect, reconnect the account to continue enjoying Wapify services.';
  return sendWhatsAppNotification({
    userId,
    sourceAccountId: accountId,
    recipient,
    notificationType: 'WA_DISCONNECTED_ALERT',
    reference: `account:${accountId}:disconnected:${new Date().toISOString().slice(0, 10)}`,
    message,
  });
}

async function notifyRegistrationWelcome({ userId }) {
  const message =
    'Welcome to Wapify! Your account is ready and your 3-day trial has started.\n\n'
    + 'Connect a WhatsApp number from your dashboard to begin. '
    + 'You will receive setup instructions and API guidance there.';
  return sendWhatsAppNotification({
    userId,
    recipient: null,
    notificationType: 'REGISTRATION_WELCOME',
    reference: `user:${userId}:welcome`,
    message,
  });
}

async function notifyPaymentReceipt({
  userId,
  sourceAccountId,
  phoneNumber,
  reference,
  planName,
  amountKsh,
  currency,
  paidAt,
  expiresAt,
}) {
  const { createPaymentReceipt } = require('./receiptService');
  const receipt = await createPaymentReceipt({
    reference,
    planName,
    amountKsh,
    currency,
    paidAt,
    expiresAt,
  });
  const message =
    `Wapify payment receipt - payment successful\n\n`
    + `Reference: ${reference}\n`
    + `Plan: ${planName}\n`
    + `Amount: ${currency} ${Number(amountKsh).toLocaleString('en-KE', { maximumFractionDigits: 2 })}\n`
    + `Paid: ${new Date(paidAt).toLocaleString()}\n`
    + `Expires: ${new Date(expiresAt).toLocaleDateString()}\n`
    + `Status: Successful`;
  await sendWhatsAppNotification({
    userId,
    sourceAccountId,
    recipient: phoneNumber,
    notificationType: 'PAYMENT_RECEIPT',
    reference,
    message,
    media: {
      url: receipt.url,
      filePath: receipt.filePath,
      caption: `Wapify payment receipt - ${reference}`,
      file_name: receipt.filename,
    },
  });

  return sendWhatsAppNotification({
    userId,
    sourceAccountId,
    recipient: phoneNumber,
    notificationType: 'PAYMENT_FOLLOW_UP',
    reference: `${reference}:follow-up`,
    message:
      'Your Wapify plan is now active. Open the Client Dashboard to continue using the platform, '
      + 'manage your WhatsApp instances, view API keys, and send messages.\n\n'
      + `Client Dashboard: ${config.baseUrl}/dashboard`,
  });
}

async function notifyPlanExpiry({ userId, recipient, planName, expiresAt, isExpired }) {
  const expiryDate = new Date(expiresAt).toLocaleDateString();
  const message = isExpired
    ? `Your Wapify ${planName} plan expired on ${expiryDate}. Renew from the Pricing page to continue using WhatsApp API features.`
    : `Reminder: your Wapify ${planName} plan expires on ${expiryDate}. Please renew from the Pricing page to avoid interruption.`;
  return sendWhatsAppNotification({
    userId,
    recipient,
    notificationType: isExpired ? 'PLAN_EXPIRED' : 'PLAN_EXPIRING',
    reference: `expiry:${new Date(expiresAt).toISOString().slice(0, 10)}:${isExpired ? 'expired' : 'reminder'}`,
    message,
  });
}

async function notifyPlanExpiry48Hours({ userId, recipient, planName, expiresAt }) {
  const expiryDate = new Date(expiresAt).toLocaleString();
  const message =
    `Your Wapify ${planName} plan ends in about 48 hours (${expiryDate}).\n\n`
    + 'Please log in to the Client Dashboard and renew now to keep using WhatsApp messaging, '
    + 'API keys, webhooks, and other platform features without interruption.\n\n'
    + `Client Dashboard: ${config.baseUrl}/dashboard`;
  return sendWhatsAppNotification({
    userId,
    recipient,
    notificationType: 'PLAN_EXPIRING_48H',
    reference: `expiry:${new Date(expiresAt).toISOString().slice(0, 10)}:48h`,
    message,
  });
}

module.exports = {
  flushPendingNotifications,
  notifyRegistrationWelcome,
  notifyPaymentReceipt,
  notifyPlanExpiry,
  notifyPlanExpiry48Hours,
  notifyWhatsAppConnected,
  notifyWhatsAppDisconnected,
  sendWhatsAppNotification,
};
