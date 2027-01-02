const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const { Client, LocalAuth, MessageMedia } = require('whatsapp-web.js');
const pool = require('../config/database');
const { logActivity } = require('./activityLogger');

// In-memory map: accountId -> { client, qrDataUrl, status, sessionId, userId }
const activeSessions = new Map();
const intentionalDisconnects = new Set();
const WHATSAPP_AUTH_TIMEOUT_MS = 120000;

function formatChatId(recipient) {
  const trimmed = String(recipient).trim();
  if (trimmed.endsWith('@c.us') || trimmed.endsWith('@g.us')) {
    return trimmed;
  }
  const digits = trimmed.replace(/[^\d]/g, '');
  if (!digits) {
    throw new Error('Invalid recipient phone number');
  }
  return `${digits}@c.us`;
}

async function updateAccountStatus(accountId, fields) {
  const keys = Object.keys(fields);
  if (keys.length === 0) return;
  const setClause = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => fields[k]);
  await pool.query(`UPDATE whatsapp_accounts SET ${setClause} WHERE id = ?`, [
    ...values,
    accountId,
  ]);
}

/**
 * Initialize (or return existing) whatsapp-web.js Client for a given whatsapp_account row.
 */
async function startSession(account) {
  const existing = activeSessions.get(account.id);
  if (existing && existing.client) {
    return existing;
  }

  const client = new Client({
    authStrategy: new LocalAuth({ clientId: account.session_id }),
    authTimeoutMs: WHATSAPP_AUTH_TIMEOUT_MS,
    puppeteer: {
      headless: true,
      executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--disable-background-networking',
        '--disable-extensions',
      ],
    },
  });

  const sessionState = {
    client,
    qrDataUrl: null,
    pairingCode: null,
    status: account.status || 'disconnected',
    errorMessage: null,
    sessionId: account.session_id,
    userId: account.user_id,
  };
  const sessionStartedAt = Date.now();
  activeSessions.set(account.id, sessionState);
  console.info(
    `WhatsApp account #${account.id}: starting session initialization (${WHATSAPP_AUTH_TIMEOUT_MS / 1000}s WhatsApp Web timeout).`
  );

  let lastLoadingBucket = -10;
  client.on('loading_screen', (percent) => {
    const loadingBucket = Math.floor(percent / 10) * 10;
    if (loadingBucket > lastLoadingBucket) {
      lastLoadingBucket = loadingBucket;
      console.info(`WhatsApp account #${account.id}: WhatsApp Web loading ${percent}%.`);
    }
  });

  client.on('change_state', (state) => {
    console.info(`WhatsApp account #${account.id}: connection state changed to ${state}.`);
  });

  client.on('qr', async (qr) => {
    const qrReceivedAt = Date.now();
    console.info(
      `WhatsApp account #${account.id}: QR code received after ${((qrReceivedAt - sessionStartedAt) / 1000).toFixed(1)}s; creating display image.`
    );
    try {
      const qrDataUrl = await QRCode.toDataURL(qr, { width: 280 });
      sessionState.qrDataUrl = qrDataUrl;
      sessionState.pairingCode = null;
      sessionState.status = 'qr_ready';
      sessionState.errorMessage = null;
      await updateAccountStatus(account.id, { status: 'qr_ready' });
      console.info(
        `WhatsApp account #${account.id}: QR code is ready after ${((Date.now() - sessionStartedAt) / 1000).toFixed(1)}s (${((Date.now() - qrReceivedAt) / 1000).toFixed(2)}s to encode and persist).`
      );
    } catch (err) {
      console.error(`Failed to generate QR for account ${account.id}:`, err.message);
    }
  });

  client.on('code', (code) => {
    sessionState.pairingCode = code;
    console.info(`WhatsApp account #${account.id}: phone pairing code generated or refreshed (value omitted).`);
  });

  client.on('authenticated', async () => {
    sessionState.qrDataUrl = null;
    sessionState.pairingCode = null;
    sessionState.status = 'authenticated';
    sessionState.errorMessage = null;
    await updateAccountStatus(account.id, { status: 'authenticated' });
    console.info(
      `WhatsApp account #${account.id}: authenticated after ${((Date.now() - sessionStartedAt) / 1000).toFixed(1)}s; waiting for the client to become ready.`
    );
  });

  client.on('ready', async () => {
    const phoneNumber = client.info?.wid?.user || null;
    sessionState.qrDataUrl = null;
    sessionState.pairingCode = null;
    sessionState.status = 'connected';
    sessionState.errorMessage = null;
    await updateAccountStatus(account.id, {
      status: 'connected',
      phone_number: phoneNumber,
      last_connected_at: new Date(),
    });
    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'WA_CONNECTED',
      details: { phoneNumber, sessionId: account.session_id },
    });
    try {
      const { notifyWhatsAppConnected } = require('./notificationService');
      await notifyWhatsAppConnected({
        userId: account.user_id,
        accountId: account.id,
        phoneNumber,
      });
    } catch (error) {
      console.error(`Failed to send WhatsApp connection notification for account ${account.id}:`, error.message);
    }
    console.info(
      `WhatsApp account #${account.id}: connected and ready after ${((Date.now() - sessionStartedAt) / 1000).toFixed(1)}s.`
    );
  });

  client.on('auth_failure', async (msg) => {
    sessionState.qrDataUrl = null;
    sessionState.pairingCode = null;
    sessionState.status = 'failed';
    sessionState.errorMessage = msg;
    await updateAccountStatus(account.id, { status: 'failed' });
    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'WA_AUTH_FAILURE',
      details: { message: msg },
    });
    console.error(`WhatsApp account #${account.id}: authentication failed: ${msg}`);
  });

  client.on('disconnected', async (reason) => {
    sessionState.qrDataUrl = null;
    sessionState.pairingCode = null;
    sessionState.status = 'disconnected';
    sessionState.errorMessage = null;
    activeSessions.delete(account.id);
    await updateAccountStatus(account.id, { status: 'disconnected' });
    await logActivity({
      userId: account.user_id,
      whatsappAccountId: account.id,
      action: 'WA_DISCONNECTED',
      details: { reason },
    });
    if (!intentionalDisconnects.has(account.id)) {
      try {
        const { notifyWhatsAppDisconnected } = require('./notificationService');
        await notifyWhatsAppDisconnected({
          userId: account.user_id,
          accountId: account.id,
          label: account.label,
          phoneNumber: account.phone_number,
        });
      } catch (error) {
        console.error(`Failed to send WhatsApp disconnection notification for account ${account.id}:`, error.message);
      }
    }
    console.warn(`WhatsApp account #${account.id}: disconnected (${reason}).`);
  });

  client.on('message', async (msg) => {
    try {
      if (msg.fromMe || !msg.from || msg.from.endsWith('@g.us') || msg.from === 'status@broadcast') {
        return;
      }

      const [rows] = await pool.query(
        'SELECT webhook_url FROM whatsapp_accounts WHERE id = ? LIMIT 1',
        [account.id]
      );
      const webhookUrl = rows[0]?.webhook_url;
      if (!webhookUrl) return;

      const supportedMediaTypes = new Set(['image', 'video', 'audio', 'document', 'location']);
      const rawType = msg.type === 'ptt' ? 'audio' : msg.type;
      const hasMedia = Boolean(msg.hasMedia) || (rawType && rawType !== 'chat');
      const mediaType = hasMedia
        ? (supportedMediaTypes.has(rawType) ? rawType : 'unsupported')
        : null;

      const contact = await msg.getContact().catch(() => null);
      const payload = {
        from: msg.from.replace(/@c\.us$/, ''),
        body: hasMedia ? '' : (msg.body || ''),
        sender_name: contact?.pushname || contact?.name || null,
        hasMedia,
        mediaCaption: hasMedia ? (msg.body || null) : null,
        mediaType,
        mediaUrl: null,
        timestamp: msg.timestamp || Math.floor(Date.now() / 1000),
      };

      const retryDelays = [5000, 30000, 120000];
      const deliver = async (attempt = 0) => {
        try {
          const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(10000),
          });
          if (res.ok) {
            await logActivity({
              userId: account.user_id,
              whatsappAccountId: account.id,
              action: 'WEBHOOK_DELIVERED',
              details: { webhookUrl, statusCode: res.status, from: payload.from },
            });
            return;
          }
          const shouldRetry = res.status === 429 || res.status >= 500;
          if (shouldRetry && attempt < retryDelays.length) {
            setTimeout(() => deliver(attempt + 1), retryDelays[attempt]);
            return;
          }
          await logActivity({
            userId: account.user_id,
            whatsappAccountId: account.id,
            action: 'WEBHOOK_FAILED',
            details: { webhookUrl, statusCode: res.status, from: payload.from },
          });
        } catch (err) {
          if (attempt < retryDelays.length) {
            setTimeout(() => deliver(attempt + 1), retryDelays[attempt]);
            return;
          }
          await logActivity({
            userId: account.user_id,
            whatsappAccountId: account.id,
            action: 'WEBHOOK_FAILED',
            details: { webhookUrl, error: err.message, from: payload.from },
          });
        }
      };

      deliver(0);
    } catch (err) {
      await logActivity({
        userId: account.user_id,
        whatsappAccountId: account.id,
        action: 'WEBHOOK_FAILED',
        details: { error: err.message },
      });
    }
  });

  client.initialize().catch(async (err) => {
    console.error(
      `WhatsApp initialization failed for account ${account.id} after ${((Date.now() - sessionStartedAt) / 1000).toFixed(1)}s:`,
      err
    );
    try {
      await client.destroy();
    } catch (cleanupError) {
      console.error(`Failed to clean up browser for account ${account.id}:`, cleanupError.message);
    }
    sessionState.client = null;
    sessionState.status = 'failed';
    sessionState.errorMessage = err instanceof Error ? err.message : String(err);
    activeSessions.set(account.id, sessionState);
    try {
      await updateAccountStatus(account.id, { status: 'failed' });
    } catch (statusError) {
      console.error(`Failed to update account ${account.id} status:`, statusError.message);
    }
  });

  return sessionState;
}

function getSessionState(accountId) {
  return activeSessions.get(accountId) || null;
}

async function requestPairingCode(accountId, phoneNumber) {
  const session = activeSessions.get(accountId);
  if (!session?.client) {
    const error = new Error('WhatsApp session is not ready. Wait for the QR code, then try again.');
    error.statusCode = 409;
    throw error;
  }

  if (session.status !== 'qr_ready' || !session.qrDataUrl) {
    const error = new Error('WhatsApp session is not ready for pairing. Wait for the QR code, then try again.');
    error.statusCode = 409;
    throw error;
  }

  const formattedPhoneNumber = String(phoneNumber || '').trim();
  if (!/^\+?[\d\s().-]+$/.test(formattedPhoneNumber)) {
    const error = new Error('Enter a valid phone number in international format, including the country code.');
    error.statusCode = 400;
    throw error;
  }

  const normalizedPhoneNumber = formattedPhoneNumber.replace(/\D/g, '');
  if (!/^[1-9]\d{7,14}$/.test(normalizedPhoneNumber)) {
    const error = new Error('Enter a valid phone number in international format, including the country code.');
    error.statusCode = 400;
    throw error;
  }

  session.pairingCode = null;
  console.info(`WhatsApp account #${accountId}: requesting a phone pairing code.`);
  try {
    const pairingCode = await session.client.requestPairingCode(normalizedPhoneNumber);
    session.pairingCode = pairingCode;
    console.info(`WhatsApp account #${accountId}: phone pairing code request succeeded (value omitted).`);
    return pairingCode;
  } catch (error) {
    console.error(`WhatsApp account #${accountId}: phone pairing code request failed:`, error.message);
    throw error;
  }
}

function requireConnectedClient(accountId) {
  const session = activeSessions.get(accountId);
  if (!session || session.status !== 'connected') {
    const err = new Error('WhatsApp account is not connected. Please scan the QR code first.');
    err.statusCode = 400;
    throw err;
  }
  return session.client;
}

async function sendWhatsAppMessage(accountId, to, message) {
  const client = requireConnectedClient(accountId);
  const chatId = formatChatId(to);
  const response = await client.sendMessage(chatId, message);
  return {
    messageId: response?.id?._serialized || null,
    to: chatId,
  };
}

async function sendWhatsAppMedia(accountId, to, { url, filePath, caption, file_name }) {
  const client = requireConnectedClient(accountId);
  const chatId = formatChatId(to);
  const media = filePath
    ? MessageMedia.fromFilePath(filePath)
    : await MessageMedia.fromUrl(url, {
        unsafeMime: true,
        filename: file_name || undefined,
      });
  if (file_name) media.filename = file_name;
  const response = await client.sendMessage(chatId, media, {
    caption: caption || undefined,
  });
  return {
    messageId: response?.id?._serialized || null,
    to: chatId,
  };
}

async function checkWhatsAppNumber(accountId, phone) {
  const client = requireConnectedClient(accountId);
  const chatId = formatChatId(phone);
  const registered = await client.isRegisteredUser(chatId);
  return {
    phone: chatId.replace(/@c\.us$/, ''),
    registered,
  };
}

async function getGroupChat(accountId, groupId) {
  const client = requireConnectedClient(accountId);
  const normalizedId = groupId.endsWith('@g.us') ? groupId : `${groupId}@g.us`;
  const chat = await client.getChatById(normalizedId);
  if (!chat || !chat.isGroup) {
    const err = new Error('WhatsApp group not found');
    err.statusCode = 404;
    throw err;
  }
  return chat;
}

async function listGroups(accountId) {
  const client = requireConnectedClient(accountId);
  const chats = await client.getChats();
  return chats
    .filter((c) => c.isGroup)
    .map((g) => ({
      id: g.id._serialized,
      name: g.name,
      participantsCount: Array.isArray(g.participants) ? g.participants.length : 0,
    }));
}

async function getGroupDetails(accountId, groupId) {
  const chat = await getGroupChat(accountId, groupId);
  return {
    id: chat.id._serialized,
    name: chat.name,
    description: chat.description || null,
    participants: (chat.participants || []).map((p) => ({
      id: p.id._serialized,
      isAdmin: Boolean(p.isAdmin),
      isSuperAdmin: Boolean(p.isSuperAdmin),
    })),
  };
}

async function addGroupParticipants(accountId, groupId, participants) {
  const chat = await getGroupChat(accountId, groupId);
  const chatIds = participants.slice(0, 50).map((p) => formatChatId(p));
  await chat.addParticipants(chatIds);
  return { groupId: chat.id._serialized, added: chatIds };
}

async function updateGroupSettings(accountId, groupId, { messagesAdminsOnly, infoAdminsOnly }) {
  const chat = await getGroupChat(accountId, groupId);
  if (typeof messagesAdminsOnly === 'boolean') {
    await chat.setMessagesAdminsOnly(messagesAdminsOnly);
  }
  if (typeof infoAdminsOnly === 'boolean') {
    await chat.setInfoAdminsOnly(infoAdminsOnly);
  }
  return { groupId: chat.id._serialized, messagesAdminsOnly, infoAdminsOnly };
}

async function getGroupInviteCode(accountId, groupId) {
  const chat = await getGroupChat(accountId, groupId);
  const code = await chat.getInviteCode();
  return { groupId: chat.id._serialized, inviteCode: code, inviteUrl: `https://chat.whatsapp.com/${code}` };
}

async function revokeGroupInviteCode(accountId, groupId) {
  const chat = await getGroupChat(accountId, groupId);
  const code = await chat.revokeInvite();
  return { groupId: chat.id._serialized, inviteCode: code, inviteUrl: `https://chat.whatsapp.com/${code}` };
}

async function destroySession(accountId, sessionId, { removeAuthData = false } = {}) {
  const session = activeSessions.get(accountId);
  intentionalDisconnects.add(accountId);
  if (session && session.client) {
    try {
      await session.client.destroy();
    } catch (err) {
      console.error(`Error destroying client for account ${accountId}:`, err.message);
      throw err;
    }
  }
  activeSessions.delete(accountId);
  setTimeout(() => intentionalDisconnects.delete(accountId), 5000);

  if (removeAuthData && sessionId) {
    const authDir = path.join(process.cwd(), '.wwebjs_auth', `session-${sessionId}`);
    fs.rmSync(authDir, { recursive: true, force: true });
  }
}

/**
 * Restore previously connected/authenticated sessions when the server starts.
 */
async function restoreExistingSessions(workerId) {
  if (!workerId) {
    throw new Error('A worker ID is required to restore WhatsApp sessions.');
  }
  const [accounts] = await pool.query(
    `SELECT * FROM whatsapp_accounts
     WHERE worker_id = ? AND status IN ('connected', 'authenticated')`,
    [workerId]
  );
  for (const account of accounts) {
    console.log(`Restoring WhatsApp session #${account.id} (${account.session_id})...`);
    startSession(account).catch((err) =>
      console.error(`Failed to restore session #${account.id}:`, err.message)
    );
  }
}

async function shutdownSessions() {
  const sessions = [...activeSessions.entries()];
  for (const [accountId, session] of sessions) {
    try {
      if (session.client) await session.client.destroy();
    } catch (err) {
      console.error(`Error stopping WhatsApp client for account ${accountId}:`, err.message);
    }
    activeSessions.delete(accountId);
  }
}

module.exports = {
  startSession,
  getSessionState,
  requestPairingCode,
  sendWhatsAppMessage,
  sendWhatsAppMedia,
  checkWhatsAppNumber,
  listGroups,
  getGroupDetails,
  addGroupParticipants,
  updateGroupSettings,
  getGroupInviteCode,
  revokeGroupInviteCode,
  destroySession,
  restoreExistingSessions,
  shutdownSessions,
};
