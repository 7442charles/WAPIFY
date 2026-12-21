const { startWorker } = require('./src/services/whatsappWorkerServer');

startWorker().catch((error) => {
  console.error('Failed to start WhatsApp worker:', error);
  process.exit(1);
});
