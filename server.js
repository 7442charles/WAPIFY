const app = require('./src/app');
const config = require('./src/config/env');
const pool = require('./src/config/database');
const { initDatabase } = require('./src/db/init');
const {
  notifyPlanExpiry,
  notifyPlanExpiry48Hours,
} = require('./src/services/notificationService');

async function notifyUpcomingPlanExpiry() {
  const [users] = await pool.query(
    `SELECT u.id, u.plan_expires_at, p.name AS plan_name,
            wa.phone_number
     FROM users u
     LEFT JOIN plans p ON p.id = u.plan_id
     LEFT JOIN whatsapp_accounts wa ON wa.id = (
       SELECT wa2.id
       FROM whatsapp_accounts wa2
       WHERE wa2.user_id = u.id AND wa2.phone_number IS NOT NULL
       ORDER BY wa2.last_connected_at DESC
       LIMIT 1
     )
     WHERE u.role = 'client'
       AND u.plan_expires_at IS NOT NULL
       AND (
         (u.plan_expires_at BETWEEN NOW() AND DATE_ADD(NOW(), INTERVAL 7 DAY))
         OR (u.plan_expires_at BETWEEN DATE_SUB(NOW(), INTERVAL 1 DAY) AND NOW())
       )`
  );

  for (const user of users) {
    const expiresAt = new Date(user.plan_expires_at);
    const isExpired = expiresAt <= new Date();
    await notifyPlanExpiry({
      userId: user.id,
      recipient: user.phone_number,
      planName: user.plan_name || 'current',
      expiresAt,
      isExpired,
    }).catch((error) =>
      console.error(`Failed to queue plan expiry notification for user ${user.id}:`, error.message)
    );
  }
}

async function notifyPlansExpiringIn48Hours() {
  const [users] = await pool.query(
    `SELECT u.id, u.plan_expires_at, p.name AS plan_name,
            wa.phone_number
     FROM users u
     LEFT JOIN plans p ON p.id = u.plan_id
     LEFT JOIN whatsapp_accounts wa ON wa.id = (
       SELECT wa2.id
       FROM whatsapp_accounts wa2
       WHERE wa2.user_id = u.id AND wa2.phone_number IS NOT NULL
       ORDER BY wa2.last_connected_at DESC
       LIMIT 1
     )
     WHERE u.role = 'client'
       AND u.plan_expires_at BETWEEN DATE_ADD(NOW(), INTERVAL 47 HOUR)
                                     AND DATE_ADD(NOW(), INTERVAL 49 HOUR)`
  );

  for (const user of users) {
    await notifyPlanExpiry48Hours({
      userId: user.id,
      recipient: user.phone_number,
      planName: user.plan_name || 'current',
      expiresAt: user.plan_expires_at,
    }).catch((error) =>
      console.error(`Failed to queue 48-hour plan expiry reminder for user ${user.id}:`, error.message)
    );
  }
}

async function initDatabaseWithRetry(maxAttempts = 10, delayMs = 3000) {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await initDatabase();
      return;
    } catch (err) {
      if (attempt === maxAttempts) throw err;
      console.warn(
        `Database not ready (attempt ${attempt}/${maxAttempts}): ${err.message}. Retrying in ${delayMs / 1000}s...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function startServer() {
  try {
    await initDatabaseWithRetry();
    console.log(`Connected to MySQL database "${config.db.database}" and verified schema.`);

    const server = app.listen(config.port, '0.0.0.0', () => {
      console.log(`Wapify server running on http://0.0.0.0:${config.port}`);
    });

    await notifyUpcomingPlanExpiry();
    await notifyPlansExpiringIn48Hours();
    setInterval(() => {
      notifyUpcomingPlanExpiry().catch((error) =>
        console.error('Plan expiry notification sweep failed:', error.message)
      );
      notifyPlansExpiringIn48Hours().catch((error) =>
        console.error('48-hour plan expiry reminder sweep failed:', error.message)
      );
    }, 60 * 60 * 1000);

    let shuttingDown = false;
    const shutdown = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      server.close(() => {
        pool.end().then(() => process.exit(0)).catch((error) => {
          console.error('Failed to close database pool:', error);
          process.exit(1);
        });
      });
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();
