const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const multer = require('multer');

const PORT = process.env.PORT || 3000;

if (!process.env.DATABASE_URL) {
  console.error('ERROR: Falta la variable de entorno DATABASE_URL (conexión a PostgreSQL / Neon / Supabase).');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes('localhost') ? false : { rejectUnauthorized: false }
});

const getSetting = async (k, d = '') => {
  const { rows } = await pool.query('SELECT value FROM settings WHERE key = $1', [k]);
  return rows[0] ? rows[0].value : d;
};

const setSetting = async (k, v) => {
  await pool.query(
    'INSERT INTO settings(key, value) VALUES($1, $2) ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value',
    [k, String(v)]
  );
};

let JWT_SECRET = process.env.JWT_SECRET || '';

async function initDB() {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schema);
  await pool.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS wishlist TEXT DEFAULT ''");
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_code_hash TEXT');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_expires_at TIMESTAMPTZ');
  await pool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS reset_attempts INTEGER NOT NULL DEFAULT 0');

  if (!JWT_SECRET) {
    JWT_SECRET = await getSetting('jwt_secret');
    if (!JWT_SECRET) {
      JWT_SECRET = crypto.randomBytes(48).toString('hex');
      await setSetting('jwt_secret', JWT_SECRET);
    }
  }
  if (!(await getSetting('presupuesto'))) await setSetting('presupuesto', '$300 MXN');
  if (!(await getSetting('tematica'))) await setSetting('tematica', 'Libre');
  if ((await getSetting('hora', null)) === null) await setSetting('hora', 'Por definir');
  if ((await getSetting('lugar', null)) === null) await setSetting('lugar', 'Por definir');

  const adminCheck = await pool.query('SELECT 1 FROM users WHERE is_admin = TRUE LIMIT 1');
  if (adminCheck.rowCount === 0) {
    await pool.query(
      'INSERT INTO users(username, nickname, password_hash, is_admin, participa) VALUES($1, $2, $3, TRUE, TRUE)',
      ['admin', 'Admin', bcrypt.hashSync('admin123', 10)]
    );
    console.log('Usuario admin creado: admin / admin123 (cámbiala o edita tu perfil al entrar)');
  }
}

// Busca una permutación sin puntos fijos respetando reglas dirigidas (giver -> receiver prohibido)
function solveDerangement(ids, forbiddenMap, maxAttempts = 2000) {
  const n = ids.length;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const candidates = ids.slice();
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const result = new Map();
    const used = new Set();
    let ok = true;

    for (let i = 0; i < n; i++) {
      const giver = ids[i];
      const blocked = forbiddenMap.get(giver) || new Set();
      let picked = null;
      for (let k = 0; k < n; k++) {
        const cand = candidates[(i + k) % n];
        if (cand !== giver && !used.has(cand) && !blocked.has(cand)) {
          picked = cand;
          break;
        }
      }
      if (picked === null) {
        ok = false;
        break;
      }
      result.set(giver, picked);
      used.add(picked);
    }

    if (ok) return result;
  }
  return null;
}

// ---------- App ----------
const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(cookieParser());

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype))
});

async function auth(req, res, next) {
  try {
    const token = req.cookies.token;
    if (!token) throw new Error();
    const { id } = jwt.verify(token, JWT_SECRET);
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [id]);
    if (!rows[0]) throw new Error();
    req.user = rows[0];
    next();
  } catch {
    res.status(401).json({ error: 'Inicia sesión' });
  }
}

const adminOnly = (req, res, next) =>
  req.user.is_admin ? next() : res.status(403).json({ error: 'Solo administrador' });

const publicUser = u => ({
  id: u.id,
  username: u.username,
  nickname: u.nickname,
  is_admin: !!u.is_admin,
  participa: !!u.participa,
  photo: u.photo,
  wishlist: u.wishlist || '',
  colores: u.colores,
  entretenimiento: u.entretenimiento,
  snacks: u.snacks,
  talla: u.talla,
  no_quiero: u.no_quiero
});

const setCookie = (res, u) => {
  const isProd = process.env.NODE_ENV === 'production' || !!process.env.RENDER;
  res.cookie('token', jwt.sign({ id: u.id }, JWT_SECRET, { expiresIn: '30d' }), {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 30 * 864e5
  });
};

app.post('/api/register', async (req, res, next) => {
  try {
    const { nickname, username, password } = req.body || {};
    if (!nickname?.trim() || !username?.trim() || !password) {
      return res.status(400).json({ error: 'Completa todos los campos' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 4 caracteres' });
    }
    const uname = username.trim().toLowerCase();
    const exists = await pool.query('SELECT 1 FROM users WHERE username = $1', [uname]);
    if (exists.rowCount > 0) {
      return res.status(409).json({ error: 'Ese usuario ya existe' });
    }
    const { rows } = await pool.query(
      'INSERT INTO users(username, nickname, password_hash) VALUES($1, $2, $3) RETURNING id',
      [uname, nickname.trim().slice(0, 40), bcrypt.hashSync(password, 10)]
    );
    setCookie(res, { id: rows[0].id });
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    const { rows } = await pool.query(
      'SELECT * FROM users WHERE username = $1',
      [String(username || '').trim().toLowerCase()]
    );
    const u = rows[0];
    if (!u || !bcrypt.compareSync(String(password || ''), u.password_hash)) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
    }
    setCookie(res, u);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/reset-password', async (req, res, next) => {
  try {
    const { username, code, new_password } = req.body || {};
    const uname = String(username || '').trim().toLowerCase();
    const cleanCode = String(code || '').trim();
    const newPw = String(new_password || '');

    if (!uname || !cleanCode || !newPw) {
      return res.status(400).json({ error: 'Completa todos los campos' });
    }
    if (newPw.length < 4) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 4 caracteres' });
    }

    const { rows } = await pool.query('SELECT * FROM users WHERE username = $1', [uname]);
    const u = rows[0];

    if (!u || !u.reset_code_hash || !u.reset_expires_at) {
      return res.status(400).json({ error: 'Código inválido o vencido. Pide uno nuevo al administrador.' });
    }
    if (new Date(u.reset_expires_at).getTime() <= Date.now()) {
      await pool.query(
        'UPDATE users SET reset_code_hash = NULL, reset_expires_at = NULL, reset_attempts = 0 WHERE id = $1',
        [u.id]
      );
      return res.status(400).json({ error: 'El código ya expiró. Pide uno nuevo al administrador.' });
    }
    if ((u.reset_attempts || 0) >= 5) {
      await pool.query(
        'UPDATE users SET reset_code_hash = NULL, reset_expires_at = NULL, reset_attempts = 0 WHERE id = $1',
        [u.id]
      );
      return res.status(400).json({ error: 'Demasiados intentos fallidos. Pide un código nuevo al administrador.' });
    }

    const valid = bcrypt.compareSync(cleanCode, u.reset_code_hash);
    if (!valid) {
      const nextAttempts = (u.reset_attempts || 0) + 1;
      if (nextAttempts >= 5) {
        await pool.query(
          'UPDATE users SET reset_code_hash = NULL, reset_expires_at = NULL, reset_attempts = 0 WHERE id = $1',
          [u.id]
        );
        return res.status(400).json({ error: 'Código bloqueado por seguridad. Pide uno nuevo al administrador.' });
      }
      await pool.query('UPDATE users SET reset_attempts = $1 WHERE id = $2', [nextAttempts, u.id]);
      return res.status(400).json({ error: 'Código incorrecto' });
    }

    await pool.query(
      `UPDATE users
       SET password_hash = $1, reset_code_hash = NULL, reset_expires_at = NULL, reset_attempts = 0
       WHERE id = $2`,
      [bcrypt.hashSync(newPw, 10), u.id]
    );
    setCookie(res, u);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json(publicUser(req.user)));

app.get('/api/members', auth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, nickname, photo, wishlist, colores, entretenimiento, snacks, talla, no_quiero FROM users ORDER BY LOWER(nickname)'
    );
    res.json(rows.map(m => ({
      id: m.id,
      nickname: m.nickname,
      photo: m.photo,
      wishlist: m.wishlist || '',
      colores: m.colores || '',
      entretenimiento: m.entretenimiento || '',
      snacks: m.snacks || '',
      talla: m.talla || '',
      no_quiero: m.no_quiero || ''
    })));
  } catch (err) { next(err); }
});

app.get('/api/members/:id', auth, async (req, res, next) => {
  try {
    const memberId = Number(req.params.id);
    if (!Number.isInteger(memberId)) {
      return res.status(400).json({ error: 'ID inválido' });
    }
    const { rows } = await pool.query(
      'SELECT id, nickname, photo, wishlist, colores, entretenimiento, snacks, talla, no_quiero FROM users WHERE id = $1',
      [memberId]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: 'Integrante no encontrado' });
    }
    const m = rows[0];
    res.json({
      id: m.id,
      nickname: m.nickname,
      photo: m.photo,
      wishlist: m.wishlist || '',
      colores: m.colores || '',
      entretenimiento: m.entretenimiento || '',
      snacks: m.snacks || '',
      talla: m.talla || '',
      no_quiero: m.no_quiero || ''
    });
  } catch (err) { next(err); }
});

app.put('/api/profile', auth, upload.single('photo'), async (req, res, next) => {
  try {
    const b = req.body || {};
    const cut = s => String(s || '').slice(0, 500);
    let photo = req.user.photo;
    if (req.file) {
      photo = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
    }
    const { rows } = await pool.query(
      `UPDATE users
       SET nickname = $1, photo = $2, wishlist = $3, colores = $4, entretenimiento = $5, snacks = $6, talla = $7, no_quiero = $8
       WHERE id = $9 RETURNING *`,
      [
        cut(b.nickname).trim() || req.user.nickname,
        photo,
        cut(b.wishlist),
        cut(b.colores),
        cut(b.entretenimiento),
        cut(b.snacks),
        cut(b.talla),
        cut(b.no_quiero),
        req.user.id
      ]
    );
    res.json(publicUser(rows[0]));
  } catch (err) { next(err); }
});

app.put('/api/account', auth, async (req, res, next) => {
  try {
    const { username, new_password, current_password } = req.body || {};
    if (!current_password || !bcrypt.compareSync(String(current_password), req.user.password_hash)) {
      return res.status(401).json({ error: 'La contraseña actual es incorrecta' });
    }
    const uname = String(username || '').trim().toLowerCase();
    if (!uname) {
      return res.status(400).json({ error: 'El nombre de usuario no puede estar vacío' });
    }
    if (uname.length > 40) {
      return res.status(400).json({ error: 'El usuario es demasiado largo' });
    }
    if (uname !== req.user.username) {
      const exists = await pool.query('SELECT 1 FROM users WHERE username = $1 AND id <> $2', [uname, req.user.id]);
      if (exists.rowCount > 0) {
        return res.status(409).json({ error: 'Ese usuario ya está en uso por otra persona' });
      }
    }
    let passwordHash = req.user.password_hash;
    if (new_password && String(new_password).trim()) {
      if (String(new_password).length < 4) {
        return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 4 caracteres' });
      }
      passwordHash = bcrypt.hashSync(String(new_password), 10);
    }
    const { rows } = await pool.query(
      'UPDATE users SET username = $1, password_hash = $2 WHERE id = $3 RETURNING *',
      [uname, passwordHash, req.user.id]
    );
    setCookie(res, rows[0]);
    res.json({ ok: true, user: publicUser(rows[0]) });
  } catch (err) { next(err); }
});

app.get('/api/event', auth, async (req, res, next) => {
  try {
    res.json({
      presupuesto: await getSetting('presupuesto'),
      tematica: await getSetting('tematica'),
      hora: await getSetting('hora'),
      lugar: await getSetting('lugar')
    });
  } catch (err) { next(err); }
});

// Anti-spoilers: solo devuelve a la persona asignada al usuario autenticado
app.get('/api/reveal', auth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT receiver_id FROM assignments WHERE giver_id = $1',
      [req.user.id]
    );
    if (!rows[0]) {
      const countRes = await pool.query('SELECT COUNT(*)::int AS c FROM assignments');
      const drawn = countRes.rows[0].c > 0;
      return res.json({
        status: drawn ? 'no_participa' : 'sin_sorteo',
        message: drawn
          ? 'En esta ronda no estás participando en el intercambio. ¡Pero tu cuenta sigue guardada para la próxima!'
          : 'Todavía no se realiza el sorteo. ¡Regresa pronto!'
      });
    }
    const targetRes = await pool.query('SELECT * FROM users WHERE id = $1', [rows[0].receiver_id]);
    const t = targetRes.rows[0];
    res.json({
      status: 'ok',
      friend: {
        nickname: t.nickname,
        photo: t.photo,
        wishlist: t.wishlist || '',
        colores: t.colores,
        entretenimiento: t.entretenimiento,
        snacks: t.snacks,
        talla: t.talla,
        no_quiero: t.no_quiero
      }
    });
  } catch (err) { next(err); }
});

// ---------- Admin ----------
app.put('/api/admin/event', auth, adminOnly, async (req, res, next) => {
  try {
    await setSetting('presupuesto', String(req.body.presupuesto || '').slice(0, 100));
    await setSetting('tematica', String(req.body.tematica || '').slice(0, 200));
    await setSetting('hora', String(req.body.hora || '').slice(0, 150));
    await setSetting('lugar', String(req.body.lugar || '').slice(0, 200));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.get('/api/admin/users', auth, adminOnly, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, nickname, username, participa, is_admin FROM users ORDER BY LOWER(nickname)'
    );
    res.json(rows.map(u => ({ ...u, participa: !!u.participa })));
  } catch (err) { next(err); }
});

app.put('/api/admin/users/:id/participa', auth, adminOnly, async (req, res, next) => {
  try {
    await pool.query('UPDATE users SET participa = $1 WHERE id = $2', [!!req.body.participa, req.params.id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/admin/users/:id/reset-code', auth, adminOnly, async (req, res, next) => {
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId)) {
      return res.status(400).json({ error: 'ID inválido' });
    }
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'Puedes cambiar tu propia contraseña desde Mi perfil' });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const codeHash = bcrypt.hashSync(code, 10);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

    const { rows } = await pool.query(
      `UPDATE users
       SET reset_code_hash = $1, reset_expires_at = $2, reset_attempts = 0
       WHERE id = $3
       RETURNING id, username, nickname`,
      [codeHash, expiresAt, targetId]
    );
    if (!rows[0]) {
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }
    res.json({
      ok: true,
      username: rows[0].username,
      nickname: rows[0].nickname,
      code,
      expires_minutes: 30
    });
  } catch (err) { next(err); }
});

app.delete('/api/admin/users/:id', auth, adminOnly, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const targetId = Number(req.params.id);
    if (!Number.isInteger(targetId)) {
      return res.status(400).json({ error: 'ID inválido' });
    }
    if (targetId === req.user.id) {
      return res.status(400).json({ error: 'No puedes eliminar tu propia cuenta de administrador' });
    }
    await client.query('BEGIN');
    await client.query('DELETE FROM assignments');
    const del = await client.query('DELETE FROM users WHERE id = $1', [targetId]);
    if (del.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Usuario no encontrado' });
    }
    await client.query('COMMIT');
    res.json({ ok: true });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

app.get('/api/admin/exclusions', auth, adminOnly, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT e.id, e.giver_id, e.receiver_id,
              g.nickname AS giver_nickname, r.nickname AS receiver_nickname
       FROM exclusions e
       JOIN users g ON g.id = e.giver_id
       JOIN users r ON r.id = e.receiver_id
       ORDER BY LOWER(g.nickname), LOWER(r.nickname)`
    );
    res.json(rows);
  } catch (err) { next(err); }
});

app.post('/api/admin/exclusions', auth, adminOnly, async (req, res, next) => {
  try {
    const giverId = Number(req.body?.giver_id);
    const receiverId = Number(req.body?.receiver_id);
    if (!Number.isInteger(giverId) || !Number.isInteger(receiverId)) {
      return res.status(400).json({ error: 'Selecciona ambos participantes' });
    }
    if (giverId === receiverId) {
      return res.status(400).json({ error: 'Una persona ya no puede tocarse a sí misma por defecto' });
    }
    const { rows } = await pool.query(
      `INSERT INTO exclusions(giver_id, receiver_id)
       VALUES($1, $2)
       ON CONFLICT(giver_id, receiver_id) DO UPDATE SET receiver_id = EXCLUDED.receiver_id
       RETURNING id, giver_id, receiver_id`,
      [giverId, receiverId]
    );
    const names = await pool.query(
      `SELECT e.id, e.giver_id, e.receiver_id,
              g.nickname AS giver_nickname, r.nickname AS receiver_nickname
       FROM exclusions e
       JOIN users g ON g.id = e.giver_id
       JOIN users r ON r.id = e.receiver_id
       WHERE e.id = $1`,
      [rows[0].id]
    );
    res.json(names.rows[0]);
  } catch (err) { next(err); }
});

app.delete('/api/admin/exclusions/:id', auth, adminOnly, async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ID inválido' });
    await pool.query('DELETE FROM exclusions WHERE id = $1', [id]);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.post('/api/admin/draw', auth, adminOnly, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { rows } = await client.query('SELECT id FROM users WHERE participa = TRUE');
    const ids = rows.map(r => r.id);
    if (ids.length < 3) {
      return res.status(400).json({ error: 'Se necesitan al menos 3 participantes' });
    }

    const activeSet = new Set(ids);
    const exRows = await client.query('SELECT giver_id, receiver_id FROM exclusions');
    const forbiddenMap = new Map(ids.map(id => [id, new Set()]));
    for (const ex of exRows.rows) {
      if (activeSet.has(ex.giver_id) && activeSet.has(ex.receiver_id)) {
        forbiddenMap.get(ex.giver_id).add(ex.receiver_id);
      }
    }

    const assigned = solveDerangement(ids, forbiddenMap);
    if (!assigned) {
      return res.status(400).json({
        error: 'Las restricciones actuales impiden armar un sorteo válido para todos. Quita alguna restricción e inténtalo de nuevo.'
      });
    }

    await client.query('BEGIN');
    await client.query('DELETE FROM assignments');
    for (const [giver, receiver] of assigned.entries()) {
      await client.query('INSERT INTO assignments(giver_id, receiver_id) VALUES($1, $2)', [giver, receiver]);
    }
    await client.query('COMMIT');
    res.json({ ok: true, participantes: ids.length });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(err);
  } finally {
    client.release();
  }
});

app.delete('/api/admin/draw', auth, adminOnly, async (req, res, next) => {
  try {
    await pool.query('DELETE FROM assignments');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(400).json({ error: err.message || 'Error en el servidor' });
});

initDB()
  .then(() => {
    app.listen(PORT, () => console.log(`Amigo Secreto listo en puerto ${PORT}`));
  })
  .catch(err => {
    console.error('Error conectando a la base de datos:', err);
    process.exit(1);
  });
