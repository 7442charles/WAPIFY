const express = require('express');
const pool = require('../config/database');
const config = require('../config/env');
const { optionalAuth } = require('../middleware/auth');
const { withPlanPricing } = require('../utils/planPricing');

const router = express.Router();

router.use(optionalAuth);

async function getPlans() {
  const [plans] = await pool.query(
    `SELECT id, slug, name, price_ksh, billing_days, max_accounts, is_recommended,
            is_public, supports_annual, features
     FROM plans WHERE is_public = 1 ORDER BY price_ksh ASC, id ASC`
  );
  return plans.map(withPlanPricing);
}

router.get('/', async (req, res) => {
  const plans = await getPlans();
  res.render('landing', { user: req.user, plans });
});

router.get('/pricing', async (req, res) => {
  const plans = await getPlans();
  res.render('pricing', { user: req.user, plans });
});

router.get('/docs', (req, res) => {
  res.render('docs', { user: req.user, baseUrl: config.baseUrl });
});

router.get('/login', (req, res) => {
  if (req.user) {
    return res.redirect(req.user.role === 'super_admin' ? '/admin' : '/dashboard');
  }
  return res.render('auth', { user: null, mode: 'login' });
});

router.get('/register', (req, res) => {
  if (req.user) {
    return res.redirect(req.user.role === 'super_admin' ? '/admin' : '/dashboard');
  }
  return res.render('auth', { user: null, mode: 'register' });
});

router.get('/dashboard', (req, res) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.role === 'super_admin') return res.redirect('/admin');
  return res.render('dashboard', { user: req.user });
});

router.get('/admin/login', (req, res) => {
  if (req.user && req.user.role === 'super_admin') {
    return res.redirect('/admin');
  }
  return res.render('admin-login', { user: req.user });
});

router.get('/admin', (req, res) => {
  if (!req.user || req.user.role !== 'super_admin') {
    return res.redirect('/admin/login');
  }
  return res.render('admin', { user: req.user });
});

module.exports = router;
