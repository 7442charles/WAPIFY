const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const config = require('../config/env');

function extractJwtToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies && req.cookies.wa_token) {
    return req.cookies.wa_token;
  }
  return null;
}

async function loadUserWithPlan(userId) {
  const [rows] = await pool.query(
    `SELECT u.id, u.email, u.role, u.account_type, u.company_name,
            u.plan_id, u.plan_expires_at, u.created_at,
            u.billing_cycle,
            p.slug AS plan_slug, p.name AS plan_name,
            p.price_ksh AS plan_price_ksh, p.max_accounts AS max_accounts
     FROM users u
     LEFT JOIN plans p ON p.id = u.plan_id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

/**
 * Authenticate dashboard/API users via Bearer JWT token or wa_token cookie.
 */
async function authenticateJWT(req, res, next) {
  const token = extractJwtToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const payload = jwt.verify(token, config.jwt.secret);
    const user = await loadUserWithPlan(payload.userId);
    if (!user) {
      return res.status(401).json({ error: 'User no longer exists' });
    }
    req.user = user;
    return next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Attach req.user if logged in via cookie/header, otherwise req.user = null.
 */
async function optionalAuth(req, res, next) {
  const token = extractJwtToken(req);
  if (!token) {
    req.user = null;
    return next();
  }
  try {
    const payload = jwt.verify(token, config.jwt.secret);
    req.user = await loadUserWithPlan(payload.userId);
  } catch {
    req.user = null;
  }
  return next();
}

/**
 * Restrict route access to super_admin users.
 */
function requireSuperAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Super admin access required' });
  }
  return next();
}

/**
 * Authenticate programmatic WhatsApp API calls via `x-api-key` header
 * (or `Authorization: Bearer <api_key>`).
 */
async function authenticateApiKey(req, res, next) {
  let apiKey = req.headers['x-api-key'];
  if (!apiKey && req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    apiKey = req.headers.authorization.slice(7).trim();
  }

  if (!apiKey || typeof apiKey !== 'string') {
    return res.status(401).json({ error: 'API key is required (Authorization: Bearer YOUR_API_KEY)' });
  }

  try {
    const [rows] = await pool.query(
      `SELECT wa.*, u.email AS user_email
       FROM whatsapp_accounts wa
       JOIN users u ON u.id = wa.user_id
       WHERE wa.api_key = ?
       LIMIT 1`,
      [apiKey.trim()]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid API key' });
    }

    req.whatsappAccount = rows[0];
    return next();
  } catch (err) {
    console.error('API key authentication error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = {
  authenticateJWT,
  optionalAuth,
  requireSuperAdmin,
  authenticateApiKey,
  loadUserWithPlan,
};
