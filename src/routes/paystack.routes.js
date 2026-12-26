const express = require('express');
const { authenticateJWT } = require('../middleware/auth');
const {
  createPlanPayment,
  processSuccessfulWebhook,
  verifyPaymentForUser,
  verifyWebhookSignature,
} = require('../services/paystack');

const router = express.Router();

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
