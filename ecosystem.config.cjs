require('dotenv').config();

const commonEnv = {
  NODE_ENV: 'production',
  WHATSAPP_WORKER_MODE: 'remote',
  PORT: 5050,
  APP_URL: process.env.APP_URL,
  PAYSTACK_MODE: process.env.PAYSTACK_MODE,
  PAYSTACK_CURRENCY: process.env.PAYSTACK_CURRENCY,
  PAYSTACK_PUBLIC_KEY: process.env.PAYSTACK_PUBLIC_KEY,
  PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY,
  PAYSTACK_WEBHOOK_SECRET: process.env.PAYSTACK_WEBHOOK_SECRET,
  PUPPETEER_EXECUTABLE_PATH: process.env.PUPPETEER_EXECUTABLE_PATH,
};

module.exports = {
  apps: [
    {
      name: 'wapify-app',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      env: commonEnv,
    },
    {
      name: 'wapify-whatsapp-worker',
      script: 'worker.js',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      env: {
        ...commonEnv,
        WHATSAPP_WORKER_ID: 'worker-pm2',
        WHATSAPP_WORKER_BASE_URL: 'http://127.0.0.1:5051',
        WORKER_PORT: 5051,
      },
    },
  ],
};
