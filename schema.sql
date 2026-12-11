-- Esquema PostgreSQL (Neon / Supabase) - Se crea automáticamente al iniciar server.js
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin BOOLEAN NOT NULL DEFAULT FALSE,
  participa BOOLEAN NOT NULL DEFAULT TRUE,
  photo TEXT,
  wishlist TEXT DEFAULT '',
  colores TEXT DEFAULT '',
  entretenimiento TEXT DEFAULT '',
  snacks TEXT DEFAULT '',
  talla TEXT DEFAULT '',
  no_quiero TEXT DEFAULT '',
  reset_code_hash TEXT,
  reset_expires_at TIMESTAMPTZ,
  reset_attempts INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assignments (
  giver_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS exclusions (
  id SERIAL PRIMARY KEY,
  giver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  UNIQUE(giver_id, receiver_id)
);
