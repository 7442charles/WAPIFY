CREATE TABLE IF NOT EXISTS plans (
  id INT AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(64) NOT NULL,
  price_ksh INT NOT NULL DEFAULT 0,
  billing_days INT NOT NULL DEFAULT 30,
  max_accounts INT NOT NULL DEFAULT 1,
  is_recommended TINYINT(1) NOT NULL DEFAULT 0,
  is_public TINYINT(1) NOT NULL DEFAULT 1,
  supports_annual TINYINT(1) NOT NULL DEFAULT 1,
  features JSON NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('client', 'super_admin') NOT NULL DEFAULT 'client',
  account_type ENUM('individual', 'business') NOT NULL DEFAULT 'individual',
  company_name VARCHAR(120) NULL,
  plan_id INT NULL,
  billing_cycle ENUM('monthly', 'annual') NOT NULL DEFAULT 'monthly',
  plan_expires_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_user_plan FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  session_id VARCHAR(100) NOT NULL UNIQUE,
  label VARCHAR(100) NOT NULL DEFAULT 'WhatsApp Account',
  phone_number VARCHAR(32) NULL,
  status ENUM('disconnected', 'qr_ready', 'authenticated', 'connected', 'failed') NOT NULL DEFAULT 'disconnected',
  api_key VARCHAR(128) NOT NULL UNIQUE,
  webhook_url VARCHAR(512) NULL,
  worker_id VARCHAR(64) NULL,
  last_connected_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_wa_user_id (user_id),
  INDEX idx_wa_status (status),
  INDEX idx_wa_worker_id (worker_id),
  CONSTRAINT fk_wa_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS whatsapp_workers (
  worker_id VARCHAR(64) PRIMARY KEY,
  base_url VARCHAR(255) NOT NULL,
  last_seen_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS message_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  whatsapp_account_id INT NOT NULL,
  recipient VARCHAR(64) NOT NULL,
  message_body TEXT NOT NULL,
  status ENUM('sent', 'failed') NOT NULL,
  whatsapp_message_id VARCHAR(128) NULL,
  error_message TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_msg_user_id (user_id),
  INDEX idx_msg_account_id (whatsapp_account_id),
  INDEX idx_msg_created_at (created_at),
  CONSTRAINT fk_msg_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_msg_account FOREIGN KEY (whatsapp_account_id) REFERENCES whatsapp_accounts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS activity_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  whatsapp_account_id INT NULL,
  action VARCHAR(64) NOT NULL,
  details JSON NULL,
  ip_address VARCHAR(45) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_activity_created_at (created_at),
  INDEX idx_activity_action (action),
  INDEX idx_activity_user_id (user_id),
  CONSTRAINT fk_act_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_act_account FOREIGN KEY (whatsapp_account_id) REFERENCES whatsapp_accounts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notification_logs (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  source_account_id INT NULL,
  admin_account_id INT NULL,
  recipient VARCHAR(32) NULL,
  channel ENUM('whatsapp') NOT NULL DEFAULT 'whatsapp',
  notification_type VARCHAR(64) NOT NULL,
  reference VARCHAR(96) NULL,
  message TEXT NOT NULL,
  media_url VARCHAR(512) NULL,
  media_filename VARCHAR(255) NULL,
  status ENUM('pending', 'sent', 'failed') NOT NULL DEFAULT 'pending',
  error_message TEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  sent_at TIMESTAMP NULL,
  INDEX idx_notification_user_type (user_id, notification_type),
  INDEX idx_notification_status (status),
  UNIQUE KEY uq_notification_reference (user_id, notification_type, reference),
  CONSTRAINT fk_notification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT fk_notification_source_account FOREIGN KEY (source_account_id) REFERENCES whatsapp_accounts(id) ON DELETE SET NULL,
  CONSTRAINT fk_notification_admin_account FOREIGN KEY (admin_account_id) REFERENCES whatsapp_accounts(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS plan_payments (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  reference VARCHAR(96) NOT NULL UNIQUE,
  user_id INT NOT NULL,
  plan_id INT NOT NULL,
  billing_cycle ENUM('monthly', 'annual') NOT NULL,
  amount_subunits INT UNSIGNED NOT NULL,
  currency CHAR(3) NOT NULL,
  status ENUM('pending', 'successful', 'failed') NOT NULL DEFAULT 'pending',
  paystack_transaction_id VARCHAR(64) NULL,
  paid_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_plan_payments_user_created_at (user_id, created_at),
  INDEX idx_plan_payments_status (status),
  CONSTRAINT fk_plan_payment_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_plan_payment_plan FOREIGN KEY (plan_id) REFERENCES plans(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
