const config = require('./env');
const mysql = require('mysql2/promise');
const fs = require('node:fs');

const connectionConfig = {
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  ...(config.db.sslCa
    ? { ssl: { ca: fs.readFileSync(config.db.sslCa) } }
    : {}),
  ...(config.db.allowPublicKeyRetrieval
    ? { allowPublicKeyRetrieval: true }
    : {}),
};

async function ensureDatabaseExists() {
  const { database } = config.db;
  if (!/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error('DB_NAME may contain only letters, numbers, and underscores.');
  }

  const connection = await mysql.createConnection(connectionConfig);
  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await connection.end();
  }
}

const pool = mysql.createPool({
  ...connectionConfig,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  timezone: 'Z',
});

pool.ensureDatabaseExists = ensureDatabaseExists;

module.exports = pool;
