-- Tabela kont służbowych (Planista / Dyspozytor)
CREATE TABLE IF NOT EXISTS staff_users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL,
  display_name TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL,
  last_login_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_staff_users_username ON staff_users (username);
CREATE INDEX IF NOT EXISTS idx_staff_users_email ON staff_users (email);

-- Tabela aktywnych sesji logowania
CREATE TABLE IF NOT EXISTS staff_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES staff_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_user ON staff_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_expires ON staff_sessions (expires_at_ms);
