const app = require('./src/app');
const config = require('./src/config/env');
const pool = require('./src/config/database');
const { initDatabase } = require('./src/db/init');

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
    const databaseDescription = config.db.client === 'sqlite'
      ? `SQLite database "${config.db.sqlitePath}"`
      : `MySQL database "${config.db.database}"`;
    console.log(`Connected to ${databaseDescription} and verified schema.`);

    const server = app.listen(config.port, '0.0.0.0', () => {
      console.log(`Wapify server running on http://0.0.0.0:${config.port}`);
    });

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
