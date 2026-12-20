const app = require('./src/app');
const config = require('./src/config/env');
const { initDatabase } = require('./src/db/init');
const { restoreExistingSessions } = require('./src/services/whatsappManager');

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

    app.listen(config.port, '0.0.0.0', () => {
      console.log(`Ping Bridge server running on http://0.0.0.0:${config.port}`);
    });

    await restoreExistingSessions();
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();
