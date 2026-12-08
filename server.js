const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const multer = require('multer');

const PORT = process.env.PORT || 3000;
const UPLOADS = path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

// ---------- Base de datos (se crea sola al iniciar) ----------
const db = new Database(path.join(__dirname, 'amigo_secreto.db'));
db.pragma('journal_mode = WAL');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
const getSetting = (k, d = '') => (db.prepare('SELECT value FROM settings WHERE key=?').get(k) || { value: d }).value;
const setSetting = (k, v) => db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));

if (!getSetting('jwt_secret')) setSetting('jwt_secret', crypto.randomBytes(48).toString('hex'));
if (!getSetting('presupuesto')) setSetting('presupuesto', '$300 MXN');
if (!getSetting('tematica')) setSetting('tematica', 'Libre');
if (!db.prepare('SELECT 1 FROM users WHERE is_admin=1').get()) {
  db.prepare('INSERT INTO users(username,nickname,password_hash,is_admin) VALUES(?,?,?,1)')
    .run('admin', 'Admin', bcrypt.hashSync('admin123', 10));
  console.log('Usuario admin creado: admin / admin123 (cámbiala cuando puedas)');
}
const JWT_SECRET = getSetting('jwt_secret');

// ---------- App ----------
const app = express();
app.use(express.json());
app.use(cookieParser());

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase().replace(/[^.a-z0-9]/g, ''))
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype))
});

function auth(req, res, next) {
  try {
    const { id } = jwt.verify(req.cookies.token, JWT_SECRET);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    if (!u) throw new Error();
    req.user = u; next();
  } catch { res.status(401).json({ error: 'Inicia sesión' }); }
}
const adminOnly = (req, res, next) => req.user.is_admin ? next() : res.status(403).json({ error: 'Solo administrador' });
const publicUser = u => ({ id: u.id, username: u.username, nickname: u.nickname, is_admin: !!u.is_admin, participa: !!u.participa,
  photo: u.photo, colores: u.colores, entretenimiento: u.entretenimiento, snacks: u.snacks, talla: u.talla, no_quiero: u.no_quiero });
const setCookie = (res, u) => res.cookie('token', jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '30d' }),
  { httpOnly: true, sameSite: 'lax', maxAge: 30 * 864e5 });

app.post('/api/register', (req, res) => {
  const { nickname, username, password } = req.body || {};
  if (!nickname?.trim() || !username?.trim() || !password) return res.status(400).json({ error: 'Completa todos los campos' });
  if (password.length < 4) return res.status(400).json({ error: 'La contraseña debe tener al menos 4 caracteres' });
  const uname = username.trim().toLowerCase();
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(uname)) return res.status(409).json({ error: 'Ese usuario ya existe' });
  const r = db.prepare('INSERT INTO users(username,nickname,password_hash) VALUES(?,?,?)').run(uname, nickname.trim().slice(0, 40), bcrypt.hashSync(password, 10));
  setCookie(res, { id: r.lastInsertRowid });
  res.json({ ok: true });
});
app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE username=?').get(String(username || '').trim().toLowerCase());
  if (!u || !bcrypt.compareSync(String(password || ''), u.password_hash)) return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  setCookie(res, u); res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json(publicUser(req.user)));

app.put('/api/profile', auth, upload.single('photo'), (req, res) => {
  const b = req.body || {}; const cut = s => String(s || '').slice(0, 500);
  let photo = req.user.photo;
  if (req.file) { if (photo) fs.unlink(path.join(UPLOADS, photo), () => {}); photo = req.file.filename; }
  db.prepare('UPDATE users SET nickname=?, photo=?, colores=?, entretenimiento=?, snacks=?, talla=?, no_quiero=? WHERE id=?')
    .run(cut(b.nickname).trim() || req.user.nickname, photo, cut(b.colores), cut(b.entretenimiento), cut(b.snacks), cut(b.talla), cut(b.no_quiero), req.user.id);
  res.json(publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id)));
});

app.get('/api/event', auth, (req, res) => res.json({ presupuesto: getSetting('presupuesto'), tematica: getSetting('tematica') }));

// Anti-spoilers: solo devuelve a la persona asignada al usuario autenticado
app.get('/api/reveal', auth, (req, res) => {
  const row = db.prepare('SELECT receiver_id FROM assignments WHERE giver_id=?').get(req.user.id);
  if (!row) {
    const drawn = db.prepare('SELECT COUNT(*) c FROM assignments').get().c > 0;
    return res.json({ status: drawn ? 'no_participa' : 'sin_sorteo',
      message: drawn ? 'En esta ronda no estás participando en el intercambio. ¡Pero tu cuenta sigue guardada para la próxima!'
                     : 'Todavía no se realiza el sorteo. ¡Regresa pronto!' });
  }
  const t = db.prepare('SELECT * FROM users WHERE id=?').get(row.receiver_id);
  res.json({ status: 'ok', friend: { nickname: t.nickname, photo: t.photo, colores: t.colores, entretenimiento: t.entretenimiento, snacks: t.snacks, talla: t.talla, no_quiero: t.no_quiero } });
});

// ---------- Admin ----------
app.put('/api/admin/event', auth, adminOnly, (req, res) => {
  setSetting('presupuesto', String(req.body.presupuesto || '').slice(0, 100));
  setSetting('tematica', String(req.body.tematica || '').slice(0, 200));
  res.json({ ok: true });
});
app.get('/api/admin/users', auth, adminOnly, (req, res) =>
  res.json(db.prepare('SELECT id,nickname,username,participa,is_admin FROM users ORDER BY nickname COLLATE NOCASE').all().map(u => ({ ...u, participa: !!u.participa }))));
app.put('/api/admin/users/:id/participa', auth, adminOnly, (req, res) => {
  db.prepare('UPDATE users SET participa=? WHERE id=?').run(req.body.participa ? 1 : 0, req.params.id);
  res.json({ ok: true });
});
app.post('/api/admin/draw', auth, adminOnly, (req, res) => {
  const ids = db.prepare('SELECT id FROM users WHERE participa=1').all().map(r => r.id);
  if (ids.length < 3) return res.status(400).json({ error: 'Se necesitan al menos 3 participantes' });
  for (let i = ids.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  // Ciclo cerrado: cada quien regala a la siguiente persona de la lista barajada
  db.transaction(() => {
    db.prepare('DELETE FROM assignments').run();
    const ins = db.prepare('INSERT INTO assignments(giver_id,receiver_id) VALUES(?,?)');
    ids.forEach((g, i) => ins.run(g, ids[(i + 1) % ids.length]));
  })();
  res.json({ ok: true, participantes: ids.length });
});

app.use('/uploads', auth, express.static(UPLOADS));
app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => res.status(400).json({ error: err.message || 'Error' }));
app.listen(PORT, () => console.log(`Amigo Secreto en http://localhost:${PORT}`));
