const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('../config/database');
const config = require('../config/env');

const DEFAULT_PLANS = [
  {
    slug: 'trial',
    name: 'Free Trial',
    price_ksh: 0,
    billing_days: 3,
    max_accounts: 1,
    is_recommended: 0,
    is_public: 1,
    supports_annual: 0,
    features: [
      '1 WhatsApp instance',
      '3-day full API access',
      'Dedicated API key & webhooks',
      'No credit card required',
    ],
  },
  {
    slug: 'basic',
    name: 'Basic',
    price_ksh: 500,
    billing_days: 30,
    max_accounts: 1,
    is_recommended: 0,
    is_public: 1,
    supports_annual: 1,
    features: [
      '1 WhatsApp instance',
      'Valid for 30 days',
      'Unlimited messages (rate-limit protected)',
      'Text, Media & Webhooks',
    ],
  },
  {
    slug: 'standard',
    name: 'Standard',
    price_ksh: 900,
    billing_days: 30,
    max_accounts: 3,
    is_recommended: 1,
    is_public: 1,
    supports_annual: 1,
    features: [
      '3 WhatsApp instances',
      'Valid for 30 days',
      'Unlimited messages (rate-limit protected)',
      'Dedicated API keys & Webhooks per number',
    ],
  },
  {
    slug: 'enterprise',
    name: 'Enterprise',
    price_ksh: 1800,
    billing_days: 30,
    max_accounts: 5,
    is_recommended: 0,
    is_public: 1,
    supports_annual: 1,
    features: [
      '5 WhatsApp instances',
      'Valid for 30 days',
      'Unlimited messages (rate-limit protected)',
      'Group management, Webhooks & Priority support',
    ],
  },
  {
    slug: 'test',
    name: 'Test Package',
    price_ksh: 5,
    billing_days: 30,
    max_accounts: 1,
    is_recommended: 0,
    is_public: 0,
    supports_annual: 0,
    features: [
      '1 WhatsApp instance',
      'Valid for 30 days',
      'Admin-controlled public availability',
    ],
  },
];

async function ensureColumn(table, column, definition) {
  const [cols] = await pool.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [config.db.database, table, column]
  );
  if (cols.length === 0) {
    await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function ensureIndex(table, indexName, definition) {
  const [indexes] = await pool.query(
    `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [config.db.database, table, indexName]
  );
  if (indexes.length === 0) {
    await pool.query(`CREATE INDEX ${indexName} ON ${table} (${definition})`);
  }
}

async function seedDefaultPlans() {
  for (const plan of DEFAULT_PLANS) {
    await pool.query(
      `INSERT INTO plans
         (slug, name, price_ksh, billing_days, max_accounts, is_recommended, is_public, supports_annual, features)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         name = VALUES(name),
         price_ksh = VALUES(price_ksh),
         billing_days = VALUES(billing_days),
         max_accounts = VALUES(max_accounts),
         is_recommended = VALUES(is_recommended),
         supports_annual = VALUES(supports_annual),
         features = VALUES(features)`,
      [
        plan.slug,
        plan.name,
        plan.price_ksh,
        plan.billing_days,
        plan.max_accounts,
        plan.is_recommended,
        plan.is_public,
        plan.supports_annual,
        JSON.stringify(plan.features),
      ]
    );
  }
}

async function assignTrialPlanToUnassignedClients() {
  const [[trialPlan]] = await pool.query("SELECT id, billing_days FROM plans WHERE slug = 'trial' LIMIT 1");
  if (!trialPlan) return;

  await pool.query(
    `UPDATE users
     SET plan_id = ?, plan_expires_at = DATE_ADD(NOW(), INTERVAL ? DAY)
     WHERE role = 'client' AND plan_id IS NULL`,
    [trialPlan.id, trialPlan.billing_days]
  );
}

async function seedSuperAdmin() {
  if (!config.superAdmin.email || !config.superAdmin.password) return;

  const email = config.superAdmin.email.trim().toLowerCase();
  const [existing] = await pool.query(
    'SELECT id, role FROM users WHERE email = ? LIMIT 1',
    [email]
  );

  if (existing.length === 0) {
    const passwordHash = await bcrypt.hash(config.superAdmin.password, 12);
    await pool.query(
      'INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)',
      [email, passwordHash, 'super_admin']
    );
    console.log(`Seeded super_admin account: ${email}`);
  }
}

async function initDatabase() {
  if (config.nodeEnv !== 'production') {
    await pool.ensureDatabaseExists();
  }

  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');

  const statements = schemaSql
    .split(/;\s*(?:\r?\n|$)/)
    .map((stmt) => stmt.trim())
    .filter(Boolean);

  for (const statement of statements) {
    await pool.query(statement);
  }

  // Safe migrations for existing installations
  await ensureColumn('whatsapp_accounts', 'webhook_url', 'VARCHAR(512) NULL AFTER api_key');
  await ensureColumn('whatsapp_accounts', 'worker_id', 'VARCHAR(64) NULL AFTER webhook_url');
  await ensureColumn('notification_logs', 'media_url', 'VARCHAR(512) NULL AFTER message');
  await ensureColumn('notification_logs', 'media_filename', 'VARCHAR(255) NULL AFTER media_url');
  await ensureIndex('whatsapp_accounts', 'idx_wa_worker_id', 'worker_id');
  await ensureColumn('plans', 'is_public', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER is_recommended');
  await ensureColumn('plans', 'supports_annual', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER is_public');
  await ensureColumn('users', 'account_type', "ENUM('individual', 'business') NOT NULL DEFAULT 'individual' AFTER role");
  await ensureColumn('users', 'company_name', 'VARCHAR(120) NULL AFTER account_type');
  await ensureColumn('users', 'plan_id', 'INT NULL AFTER company_name');
  await ensureColumn('users', 'billing_cycle', "ENUM('monthly', 'annual') NOT NULL DEFAULT 'monthly' AFTER plan_id");
  await ensureColumn('users', 'plan_expires_at', 'TIMESTAMP NULL AFTER plan_id');

  // Migrate legacy 'user' role to 'client' if present
  const [roleCol] = await pool.query(
    `SELECT COLUMN_TYPE FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`,
    [config.db.database]
  );
  if (roleCol[0]?.COLUMN_TYPE && roleCol[0].COLUMN_TYPE.includes("'user'")) {
    await pool.query("ALTER TABLE users MODIFY COLUMN role ENUM('client', 'user', 'super_admin') NOT NULL DEFAULT 'client'");
    await pool.query("UPDATE users SET role = 'client' WHERE role = 'user'");
    await pool.query("ALTER TABLE users MODIFY COLUMN role ENUM('client', 'super_admin') NOT NULL DEFAULT 'client'");
  }

  await seedDefaultPlans();
  await assignTrialPlanToUnassignedClients();
  await seedSuperAdmin();
}

module.exports = { initDatabase };
