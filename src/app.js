const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const pool = require('./config/database');
const config = require('./config/env');

const pagesRoutes = require('./routes/pages.routes');
const authRoutes = require('./routes/auth.routes');
const plansRoutes = require('./routes/plans.routes');
const paystackRoutes = require('./routes/paystack.routes');
const accountsRoutes = require('./routes/accounts.routes');
const messagesRoutes = require('./routes/messages.routes');
const v2Routes = require('./routes/v2.routes');
const adminRoutes = require('./routes/admin.routes');

const app = express();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
app.locals.baseUrl = config.baseUrl;

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        ...helmet.contentSecurityPolicy.getDefaultDirectives(),
        'script-src': ["'self'", 'https://cdn.tailwindcss.com', 'https://cdn.jsdelivr.net', 'https://js.paystack.co', "'unsafe-inline'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'", 'https://api.paystack.co', 'https://*.paystack.com'],
        'frame-src': ["'self'", 'https://checkout.paystack.com', 'https://*.paystack.com'],
      },
    },
  })
);
app.use(cors());
app.use(cookieParser());
app.use(express.json({
  limit: '1mb',
  verify(req, res, buffer) {
    if (req.path === '/api/paystack/webhook') {
      req.rawBody = Buffer.from(buffer);
    }
  },
}));

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', service: 'wapify-whatsapp-api' });
  } catch (error) {
    console.error('API health check failed:', error.message);
    return res.status(503).json({ status: 'unavailable', service: 'wapify-whatsapp-api' });
  }
});

app.use('/', pagesRoutes);
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/api/auth', authRoutes);
app.use('/api/plans', plansRoutes);
app.use('/api/paystack', paystackRoutes);
app.use('/api/accounts', accountsRoutes);
app.use('/api/v1/messages', messagesRoutes);
app.use('/api/v2', v2Routes);
app.use('/api/admin', adminRoutes);

app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
