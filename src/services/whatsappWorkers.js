const pool = require('../config/database');
const config = require('../config/env');

const WORKER_HEARTBEAT_TTL_MS = 30000;

function isWorkerOnline(worker, now = Date.now()) {
  const timestamp = worker.last_seen_at instanceof Date
    ? worker.last_seen_at
    : new Date(String(worker.last_seen_at || '').replace(' ', 'T') + 'Z');
  const lastSeen = timestamp.getTime();
  return Number.isFinite(lastSeen) && now - lastSeen <= WORKER_HEARTBEAT_TTL_MS;
}

async function selectWorkerForAccount(database = pool, lock = false) {
  const lockClause = lock ? ' FOR UPDATE' : '';
  const [workers] = await database.query(
    `SELECT worker_id, base_url, last_seen_at
     FROM whatsapp_workers
     ORDER BY worker_id${lockClause}`
  );
  const onlineWorkers = workers.filter((worker) => isWorkerOnline(worker));
  if (onlineWorkers.length === 0) {
    const error = new Error('No WhatsApp workers are currently available.');
    error.statusCode = 503;
    throw error;
  }

  const [counts] = await database.query(
    `SELECT worker_id, COUNT(*) AS account_count
     FROM whatsapp_accounts
     WHERE worker_id IS NOT NULL
     GROUP BY worker_id`
  );
  const accountCounts = new Map(
    counts.map((row) => [row.worker_id, Number(row.account_count)])
  );

  return onlineWorkers
    .map((worker) => ({
      ...worker,
      accountCount: accountCounts.get(worker.worker_id) || 0,
    }))
    .sort((left, right) => left.accountCount - right.accountCount)[0];
}

async function insertAccountWithWorker({ userId, sessionId, label, apiKey }) {
  const insertSql = `INSERT INTO whatsapp_accounts
    (user_id, session_id, label, status, api_key, worker_id)
    VALUES (?, ?, ?, 'disconnected', ?, ?)`;

  if (config.whatsapp.workerMode === 'local') {
    const [result] = await pool.query(insertSql, [
      userId,
      sessionId,
      label,
      apiKey,
      null,
    ]);
    return { result, worker: null };
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const worker = await selectWorkerForAccount(connection, true);
    const [result] = await connection.query(insertSql, [
      userId,
      sessionId,
      label,
      apiKey,
      worker.worker_id,
    ]);
    await connection.commit();
    return { result, worker };
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error('Failed to roll back WhatsApp account assignment:', rollbackError.message);
    }
    throw error;
  } finally {
    connection.release();
  }
}

async function getWorkerForAccount(accountId) {
  const [rows] = await pool.query(
    `SELECT wa.worker_id AS assigned_worker_id,
            w.worker_id, w.base_url, w.last_seen_at
     FROM whatsapp_accounts wa
     LEFT JOIN whatsapp_workers w ON w.worker_id = wa.worker_id
     WHERE wa.id = ?
     LIMIT 1`,
    [accountId]
  );
  const account = rows[0];
  if (!account) {
    const error = new Error('The WhatsApp account is unavailable.');
    error.statusCode = 404;
    throw error;
  }

  let worker = account.worker_id
    ? {
        worker_id: account.worker_id,
        base_url: account.base_url,
        last_seen_at: account.last_seen_at,
      }
    : null;

  if (config.whatsapp.workerMode === 'remote' && (!worker || !isWorkerOnline(worker))) {
    const replacement = await selectWorkerForAccount();
    await pool.query(
      'UPDATE whatsapp_accounts SET worker_id = ? WHERE id = ?',
      [replacement.worker_id, accountId]
    );
    worker = replacement;
  }

  if (!worker || !isWorkerOnline(worker)) {
    const error = new Error('The WhatsApp worker assigned to this account is unavailable.');
    error.statusCode = 503;
    throw error;
  }
  return worker;
}

async function registerWorker(workerId, baseUrl) {
  await pool.query(
    `INSERT INTO whatsapp_workers (worker_id, base_url, last_seen_at)
     VALUES (?, ?, CURRENT_TIMESTAMP)
     ON DUPLICATE KEY UPDATE
       base_url = VALUES(base_url),
       last_seen_at = CURRENT_TIMESTAMP`,
    [workerId, baseUrl]
  );
}

async function heartbeatWorker(workerId) {
  await pool.query(
    'UPDATE whatsapp_workers SET last_seen_at = CURRENT_TIMESTAMP WHERE worker_id = ?',
    [workerId]
  );
}

async function markWorkerOffline(workerId) {
  await pool.query(
    'UPDATE whatsapp_workers SET last_seen_at = NULL WHERE worker_id = ?',
    [workerId]
  );
}

module.exports = {
  getWorkerForAccount,
  heartbeatWorker,
  insertAccountWithWorker,
  isWorkerOnline,
  markWorkerOffline,
  registerWorker,
  selectWorkerForAccount,
};
