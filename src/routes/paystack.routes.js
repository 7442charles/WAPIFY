const express = require('express');
const pool = require('../config/database');
const { authenticateJWT } = require('../middleware/auth');
const {
  createPlanPayment,
  processSuccessfulWebhook,
  verifyPaymentForUser,
  verifyWebhookSignature,
} = require('../services/paystack');

const router = express.Router();
const terminalPaymentStatuses = new Set(['failed', 'abandoned', 'reversed']);

router.get('/callback', async (req, res) => {
  const reference = String(req.query.reference || req.query.trxref || '').trim();
  if (!reference || reference.length > 96) {
    return res.redirect('/pricing?payment=verification_failed');
  }

  try {
    const [payments] = await pool.query(
      'SELECT user_id FROM plan_payments WHERE reference = ? LIMIT 1',
      [reference]
    );
    if (payments.length === 0) {
      return res.redirect('/pricing?payment=verification_failed');
    }

    const result = await verifyPaymentForUser(reference, payments[0].user_id, req.ip);
    if (result.paid) return res.redirect('/dashboard');
    return res.redirect(`/pricing?payment=${terminalPaymentStatuses.has(result.status) ? 'verification_failed' : 'verification_pending'}`);
  } catch (error) {
    console.error('Paystack callback verification error:', error.message);
    return res.redirect('/pricing?payment=verification_failed');
  }
});

router.post('/initialize', authenticateJWT, async (req, res) => {
  try {
    const slug = String(req.body?.slug || '').trim().toLowerCase();
    const billingCycle = String(req.body?.billing_cycle || '').trim().toLowerCase();
    const payment = await createPlanPayment({
      userId: req.user.id,
      email: req.user.email,
      slug,
      billingCycle,
    });
    return res.status(201).json(payment);
  } catch (error) {
    console.error('Paystack initialization error:', error.message);
    return res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Failed to initialize Paystack payment.',
    });
  }
});

router.post('/verify', authenticateJWT, async (req, res) => {
  try {
    const result = await verifyPaymentForUser(
      String(req.body?.reference || ''),
      req.user.id,
      req.ip
    );
    if (!result.paid) {
      return res.status(202).json({
        status: result.status || 'pending',
        message: 'Payment is not confirmed yet. We will update your plan after Paystack confirms it.',
      });
    }

    return res.json({
      success: true,
      message: result.alreadyProcessed
        ? 'Payment was already applied to your account.'
        : `${result.planName} plan activated successfully.`,
    });
  } catch (error) {
    console.error('Paystack verification error:', error.message);
    return res.status(error.statusCode || 500).json({
      error: error.statusCode ? error.message : 'Failed to verify Paystack payment.',
    });
  }
});

router.post('/webhook', async (req, res) => {
  const headers = {
    'paystack-signature': req.get('paystack-signature'),
    'x-paystack-signature': req.get('x-paystack-signature'),
  };
  if (!verifyWebhookSignature(req.rawBody, headers)) {
    return res.status(401).json({ error: 'Invalid Paystack webhook signature.' });
  }
  if (req.body?.event !== 'charge.success') {
    return res.sendStatus(200);
  }

  try {
    const result = await processSuccessfulWebhook(req.body.data);
    if (!result.found) return res.sendStatus(200);
    if (!result.paid) {
      return res.status(400).json({ error: 'Paystack payment could not be applied.' });
    }
    return res.sendStatus(200);
  } catch (error) {
    console.error('Paystack webhook processing error:', error.message);
    return res.status(error.statusCode || 500).json({
      error: 'Paystack webhook processing failed.',
    });
  }
});

module.exports = router;
