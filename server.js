const app = require('./src/app');
const config = require('./src/config/env');
const { initDatabase } = require('./src/db/init');
const { restoreExistingSessions } = require('./src/services/whatsappManager');

async function startServer() {
  try {
    await initDatabase();
    console.log(`Connected to MySQL database "${config.db.database}" and verified schema.`);

    app.listen(config.port, () => {
      console.log(`WhatsApp API server running on http://localhost:${config.port}`);
    });

    await restoreExistingSessions();
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

startServer();
