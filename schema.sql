-- Esquema limpio (compatible con SQLite; para MySQL cambia AUTOINCREMENT por AUTO_INCREMENT)
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  participa INTEGER NOT NULL DEFAULT 1,
  photo TEXT,
  colores TEXT DEFAULT '',
  entretenimiento TEXT DEFAULT '',
  snacks TEXT DEFAULT '',
  talla TEXT DEFAULT '',
  no_quiero TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS assignments (
  giver_id INTEGER PRIMARY KEY REFERENCES users(id),
  receiver_id INTEGER NOT NULL REFERENCES users(id)
);
