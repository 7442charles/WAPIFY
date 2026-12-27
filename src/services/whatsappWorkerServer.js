const crypto = require('crypto');
const express = require('express');
const config = require('../config/env');
const pool = require('../config/database');
const manager = require('./whatsappManager');
const {
  heartbeatWorker,
  markWorkerOffline,
  registerWorker,
} = require('./whatsappWorkers');

const app = express();
app.use(express.json({ limit: '1mb' }));

function isAuthorized(req) {
  const expected = Buffer.from(config.whatsapp.workerSharedToken);
  const received = Buffer.from(req.get('X-Wapify-Worker-Token') || '');
  return expected.length > 0
    && expected.length === received.length
    && crypto.timingSafeEqual(expected, received);
}

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', workerId: config.whatsapp.workerId });
  } catch (error) {
    console.error(`Worker ${config.whatsapp.workerId} health check failed:`, error.message);
    return res.status(503).json({ status: 'unavailable', workerId: config.whatsapp.workerId });
  }
});

app.use('/internal', (req, res, next) => {
  if (!isAuthorized(req)) {
    return res.status(401).json({ error: 'Worker authentication required' });
  }
  return next();
});

async function getOwnedAccount(accountId, res) {
  const [accounts] = await pool.query(
    'SELECT * FROM whatsapp_accounts WHERE id = ? AND worker_id = ? LIMIT 1',
    [accountId, config.whatsapp.workerId]
  );
  if (accounts.length === 0) {
    res.status(404).json({ error: 'Account is not assigned to this WhatsApp worker.' });
    return null;
  }
  return accounts[0];
}

function serializeSession(session) {
  if (!session) return null;
  return {
    status: session.status,
    sessionId: session.sessionId,
    userId: session.userId,
    qrDataUrl: session.qrDataUrl,
    pairingCode: session.pairingCode,
    errorMessage: session.errorMessage,
  };
}

function sendHandlerError(res, error) {
  console.error(`WhatsApp worker ${config.whatsapp.workerId} request failed:`, error);
  return res.status(error.statusCode || 500).json({
    error: error.message || 'WhatsApp worker request failed',
  });
}

app.post('/internal/accounts/:id/start', async (req, res) => {
  try {
    const account = await getOwnedAccount(Number(req.params.id), res);
    if (!account) return;
    const session = await manager.startSession(account);
    return res.json({ session: serializeSession(session) });
  } catch (error) {
    return sendHandlerError(res, error);
  }
});

app.get('/internal/accounts/:id/state', async (req, res) => {
  try {
    const account = await getOwnedAccount(Number(req.params.id), res);
    if (!account) return;
    return res.json({ session: serializeSession(manager.getSessionState(account.id)) });
  } catch (error) {
    return sendHandlerError(res, error);
  }
});

app.post('/internal/accounts/:id/destroy', async (req, res) => {
  try {
    const account = await getOwnedAccount(Number(req.params.id), res);
    if (!account) return;
    await manager.destroySession(account.id, account.session_id, {
      removeAuthData: Boolean(req.body?.removeAuthData),
    });
    return res.json({ destroyed: true });
  } catch (error) {
    return sendHandlerError(res, error);
  }
});

const allowedActions = new Set([
  'sendWhatsAppMessage',
  'sendWhatsAppMedia',
  'checkWhatsAppNumber',
  'listGroups',
  'getGroupDetails',
  'addGroupParticipants',
  'updateGroupSettings',
  'getGroupInviteCode',
  'revokeGroupInviteCode',
  'requestPairingCode',
]);

app.post('/internal/accounts/:id/actions/:action', async (req, res) => {
  try {
    const accountId = Number(req.params.id);
    const account = await getOwnedAccount(accountId, res);
    if (!account) return;

    const { action } = req.params;
    if (!allowedActions.has(action)) {
      return res.status(404).json({ error: 'Unsupported WhatsApp worker action.' });
    }

    const args = req.body?.args;
    if (!Array.isArray(args)) {
      return res.status(400).json({ error: 'Action arguments must be an array.' });
    }
    const result = await manager[action](accountId, ...args);
    return res.json({ result });
  } catch (error) {
    return sendHandlerError(res, error);
  }
});

async function waitForDatabase(maxAttempts = 15, delayMs = 2000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await pool.query('SELECT worker_id FROM whatsapp_workers LIMIT 0');
      return;
    } catch (error) {
      if (attempt === maxAttempts) throw error;
      console.warn(
        `Worker database is not ready (attempt ${attempt}/${maxAttempts}): ${error.message}`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function startWorker() {
  if (!config.whatsapp.workerId || !config.whatsapp.workerBaseUrl) {
    throw new Error('WHATSAPP_WORKER_ID and WHATSAPP_WORKER_BASE_URL are required for worker startup.');
  }
  if (!config.whatsapp.workerSharedToken) {
    throw new Error('WORKER_SHARED_TOKEN is required for worker startup.');
  }

  await waitForDatabase();
  const server = app.listen(config.whatsapp.workerPort, '0.0.0.0');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  await registerWorker(config.whatsapp.workerId, config.whatsapp.workerBaseUrl);
  console.log(
    `WhatsApp worker ${config.whatsapp.workerId} listening on port ${config.whatsapp.workerPort}`
  );

  const heartbeat = setInterval(() => {
    heartbeatWorker(config.whatsapp.workerId).catch((error) => {
      console.error(`Worker heartbeat failed: ${error.message}`);
    });
  }, 10000);
  heartbeat.unref();

  let stopping;
  const shutdown = async () => {
    if (stopping) return stopping;
    stopping = (async () => {
      clearInterval(heartbeat);
      await new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
      await manager.shutdownSessions();
      await markWorkerOffline(config.whatsapp.workerId);
      await pool.end();
    })();
    return stopping;
  };
  const handleSignal = () => {
    shutdown().then(() => process.exit(0)).catch((error) => {
      console.error(`Failed to stop WhatsApp worker cleanly: ${error.message}`);
      process.exit(1);
    });
  };
  process.once('SIGINT', handleSignal);
  process.once('SIGTERM', handleSignal);

  await manager.restoreExistingSessions(config.whatsapp.workerId);
}

module.exports = { app, startWorker };
