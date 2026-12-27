const config = require('../config/env');
const { getWorkerForAccount } = require('./whatsappWorkers');

const WORKER_TIMEOUT_MS = 120000;

function localManager() {
  return require('./whatsappManager');
}

async function callWorker(accountId, endpoint, { method = 'GET', body } = {}) {
  const worker = await getWorkerForAccount(accountId);
  let response;
  try {
    response = await fetch(
      `${worker.base_url}/internal/accounts/${encodeURIComponent(accountId)}/${endpoint}`,
      {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Wapify-Worker-Token': config.whatsapp.workerSharedToken,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
      }
    );
  } catch (err) {
    const error = new Error(`WhatsApp worker request failed: ${err.message}`);
    error.statusCode = 503;
    throw error;
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`WhatsApp worker returned an invalid response (${response.status}).`);
  }

  if (!response.ok) {
    const error = new Error(payload.error || `WhatsApp worker request failed (${response.status}).`);
    error.statusCode = response.status;
    throw error;
  }
  return payload;
}

function useRemoteWorkers() {
  return config.whatsapp.workerMode === 'remote';
}

async function startSession(account) {
  if (!useRemoteWorkers()) return localManager().startSession(account);
  const result = await callWorker(account.id, 'start', { method: 'POST' });
  return result.session;
}

const requestPairingCode = (accountId, phoneNumber) =>
  invoke(accountId, 'requestPairingCode', [phoneNumber]);

async function getSessionState(accountId) {
  if (!useRemoteWorkers()) return localManager().getSessionState(accountId);
  const result = await callWorker(accountId, 'state');
  return result.session;
}

async function destroySession(accountId, sessionId, options = {}) {
  if (!useRemoteWorkers()) {
    return localManager().destroySession(accountId, sessionId, options);
  }
  await callWorker(accountId, 'destroy', {
    method: 'POST',
    body: { removeAuthData: Boolean(options.removeAuthData) },
  });
}

async function invoke(accountId, action, args) {
  if (!useRemoteWorkers()) return localManager()[action](accountId, ...args);
  const result = await callWorker(accountId, `actions/${action}`, {
    method: 'POST',
    body: { args },
  });
  return result.result;
}

const sendWhatsAppMessage = (accountId, to, message) =>
  invoke(accountId, 'sendWhatsAppMessage', [to, message]);

const sendWhatsAppMedia = (accountId, to, media) =>
  invoke(accountId, 'sendWhatsAppMedia', [to, media]);

const checkWhatsAppNumber = (accountId, phone) =>
  invoke(accountId, 'checkWhatsAppNumber', [phone]);

const listGroups = (accountId) => invoke(accountId, 'listGroups', []);
const getGroupDetails = (accountId, groupId) =>
  invoke(accountId, 'getGroupDetails', [groupId]);
const addGroupParticipants = (accountId, groupId, participants) =>
  invoke(accountId, 'addGroupParticipants', [groupId, participants]);
const updateGroupSettings = (accountId, groupId, settings) =>
  invoke(accountId, 'updateGroupSettings', [groupId, settings]);
const getGroupInviteCode = (accountId, groupId) =>
  invoke(accountId, 'getGroupInviteCode', [groupId]);
const revokeGroupInviteCode = (accountId, groupId) =>
  invoke(accountId, 'revokeGroupInviteCode', [groupId]);

module.exports = {
  addGroupParticipants,
  checkWhatsAppNumber,
  destroySession,
  getGroupDetails,
  getGroupInviteCode,
  getSessionState,
  listGroups,
  revokeGroupInviteCode,
  requestPairingCode,
  sendWhatsAppMedia,
  sendWhatsAppMessage,
  startSession,
  updateGroupSettings,
};
