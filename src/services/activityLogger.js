const pool = require('../config/database');

/**
 * Record a platform activity event in MySQL.
 * Fails silently with console.error so it never breaks primary request flows.
 */
async function logActivity({
  userId = null,
  whatsappAccountId = null,
  action,
  details = null,
  ipAddress = null,
}) {
  try {
    const serializedDetails = details ? JSON.stringify(details) : null;
    await pool.query(
      `INSERT INTO activity_logs (user_id, whatsapp_account_id, action, details, ip_address)
       VALUES (?, ?, ?, ?, ?)`,
      [userId, whatsappAccountId, action, serializedDetails, ipAddress]
    );
  } catch (err) {
    console.error('Failed to write activity log:', err.message);
  }
}

module.exports = { logActivity };
