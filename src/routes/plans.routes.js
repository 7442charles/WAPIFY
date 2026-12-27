const express = require('express');
const pool = require('../config/database');
const { authenticateJWT } = require('../middleware/auth');
const { logActivity } = require('../services/activityLogger');
const { parseJsonIfString } = require('../utils/json');
const { withPlanPricing } = require('../utils/planPricing');

const router = express.Router();

function normalizePlan(plan) {
  return withPlanPricing({ ...plan, features: parseJsonIfString(plan.features) });
}

router.get('/', async (req, res) => {
  try {
    const [plans] = await pool.query(
      `SELECT id, slug, name, price_ksh, billing_days, max_accounts, is_recommended,
              is_public, supports_annual, features
       FROM plans WHERE is_public = 1 ORDER BY price_ksh ASC, id ASC`
    );
    return res.json({ plans: plans.map(normalizePlan) });
  } catch (err) {
    console.error('List plans error:', err);
    return res.status(500).json({ error: 'Failed to load plans' });
  }
});

router.post('/subscribe', authenticateJWT, async (req, res) => {
  try {
    const slug = String(req.body?.slug || '').trim().toLowerCase();
    const requestedCycle = String(req.body?.billing_cycle || 'monthly').trim().toLowerCase();
    if (!['monthly', 'annual'].includes(requestedCycle)) {
      return res.status(400).json({ error: 'Billing cycle must be monthly or annual.' });
    }

    const [rows] = await pool.query('SELECT * FROM plans WHERE slug = ? LIMIT 1', [slug]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Plan not found' });
    }

    const plan = rows[0];
    if (!Number(plan.is_public)) {
      return res.status(404).json({ error: 'Plan not found' });
    }
    if (Number(plan.price_ksh) > 0) {
      return res.status(503).json({
        error: 'Paid plan purchases must be completed through Paystack checkout.',
      });
    }

    const billingCycle = 'monthly';
    await pool.query(
      `UPDATE users
       SET plan_id = ?, billing_cycle = ?, plan_expires_at = DATE_ADD(NOW(), INTERVAL ? DAY)
       WHERE id = ?`,
      [plan.id, billingCycle, plan.billing_days, req.user.id]
    );

    await logActivity({
      userId: req.user.id,
      action: 'PLAN_SUBSCRIBED',
      details: {
        planSlug: plan.slug,
        billingCycle,
        priceKsh: plan.price_ksh,
        maxAccounts: plan.max_accounts,
      },
      ipAddress: req.ip,
    });

    return res.json({
      success: true,
      message: `Activated ${plan.name} for ${plan.billing_days} days (${plan.max_accounts} WhatsApp instance${plan.max_accounts > 1 ? 's' : ''})`,
      plan: { ...normalizePlan(plan), billing_cycle: billingCycle },
    });
  } catch (err) {
    console.error('Subscribe plan error:', err);
    return res.status(500).json({ error: 'Failed to update subscription plan' });
  }
});

module.exports = router;
