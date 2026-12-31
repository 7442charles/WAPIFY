const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/database');
const config = require('../config/env');
const { authenticateJWT, loadUserWithPlan } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const { notifyRegistrationWelcome } = require('../services/notificationService');

const router = express.Router();

function signToken(user) {
  return jwt.sign(
    { userId: user.id, email: user.email, role: user.role },
    config.jwt.secret,
    { expiresIn: config.jwt.expiresIn }
  );
}

function setAuthCookie(res, token) {
  res.cookie('wa_token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

router.post('/register', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const accountType = req.body?.account_type === 'business' ? 'business' : 'individual';
    const companyName = req.body?.company_name ? String(req.body.company_name).trim().slice(0, 120) : null;

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const [existing] = await pool.query('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
    if (existing.length > 0) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const [[trialPlan]] = await pool.query(
      "SELECT id, billing_days FROM plans WHERE slug = 'trial' LIMIT 1"
    );

    const passwordHash = await bcrypt.hash(password, 12);
    const trialDays = trialPlan ? trialPlan.billing_days : 3;
    const [result] = await pool.query(
      `INSERT INTO users (email, password_hash, role, account_type, company_name, plan_id, plan_expires_at)
       VALUES (?, ?, 'client', ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))`,
      [
        email,
        passwordHash,
        accountType,
        companyName,
        trialPlan ? trialPlan.id : null,
        trialDays,
      ]
    );

    const user = await loadUserWithPlan(result.insertId);
    const token = signToken(user);
    setAuthCookie(res, token);

    await logActivity({
      userId: user.id,
      action: 'CLIENT_REGISTERED',
      details: { email, accountType, companyName, plan: 'trial' },
      ipAddress: req.ip,
    });
    await notifyRegistrationWelcome({ userId: user.id }).catch((error) =>
      console.error('Failed to queue WhatsApp welcome notification:', error.message)
    );

    return res.status(201).json({ token, user });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Failed to register client account' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const [rows] = await pool.query(
      'SELECT id, email, password_hash, role FROM users WHERE email = ? LIMIT 1',
      [email]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const userRow = rows[0];
    const isMatch = await bcrypt.compare(password, userRow.password_hash);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = await loadUserWithPlan(userRow.id);
    const token = signToken(user);
    setAuthCookie(res, token);

    await logActivity({
      userId: user.id,
      action: user.role === 'super_admin' ? 'ADMIN_LOGIN' : 'CLIENT_LOGIN',
      details: { email: user.email },
      ipAddress: req.ip,
    });

    return res.json({ token, user });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Failed to log in' });
  }
});

router.post('/logout', (req, res) => {
  res.clearCookie('wa_token');
  return res.json({ ok: true });
});

router.get('/me', authenticateJWT, async (req, res) => {
  try {
    const [counts] = await pool.query(
      `SELECT
         COUNT(*) AS totalAccounts,
         SUM(CASE WHEN status = 'connected' THEN 1 ELSE 0 END) AS connectedAccounts
       FROM whatsapp_accounts
       WHERE user_id = ?`,
      [req.user.id]
    );

    return res.json({
      user: req.user,
      stats: {
        totalAccounts: Number(counts[0].totalAccounts || 0),
        connectedAccounts: Number(counts[0].connectedAccounts || 0),
        maxAccounts: Number(req.user.max_accounts || 1),
      },
    });
  } catch (err) {
    console.error('Profile error:', err);
    return res.status(500).json({ error: 'Failed to load profile' });
  }
});

module.exports = router;
