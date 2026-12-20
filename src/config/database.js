const config = require('./env');

if (config.db.client === 'sqlite') {
  const fs = require('fs');
  const path = require('path');
  const { DatabaseSync } = require('node:sqlite');
  const sqlitePath = config.db.sqlitePath;

  if (sqlitePath !== ':memory:') {
    fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
  }

  const database = new DatabaseSync(sqlitePath);
  database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');

  module.exports = {
    isSqlite: true,
    async query(sql, params = []) {
      const statement = database.prepare(sql);
      const values = params.map((value) =>
        value instanceof Date ? value.toISOString().replace('T', ' ').slice(0, 19) : value
      );

      if (/^(SELECT|PRAGMA|WITH)\b/i.test(sql.trimStart())) {
        const rows = statement.all(...values).map((row) => ({ ...row }));
        return [rows, []];
      }

      const result = statement.run(...values);
      return [
        {
          affectedRows: result.changes,
          insertId: Number(result.lastInsertRowid),
        },
        [],
      ];
    },
    async exec(sql) {
      database.exec(sql);
    },
    async end() {
      database.close();
    },
  };
} else {
  const mysql = require('mysql2/promise');
  const pool = mysql.createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    timezone: 'Z',
  });

  pool.isSqlite = false;
  module.exports = pool;
}
