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

  if (!JWT_SECRET) {
    JWT_SECRET = await getSetting('jwt_secret');
    if (!JWT_SECRET) {
      JWT_SECRET = crypto.randomBytes(48).toString('hex');
      await setSetting('jwt_secret', JWT_SECRET);
    }
  }
  if (!(await getSetting('presupuesto'))) await setSetting('presupuesto', '$300 MXN');
  if (!(await getSetting('tematica'))) await setSetting('tematica', 'Libre');

  const adminCheck = await pool.query('SELECT 1 FROM users WHERE is_admin = TRUE LIMIT 1');
  if (adminCheck.rowCount === 0) {
    await pool.query(
      'INSERT INTO users(username, nickname, password_hash, is_admin, participa) VALUES($1, $2, $3, TRUE, TRUE)',
      ['admin', 'Admin', bcrypt.hashSync('admin123', 10)]
    );
    console.log('Usuario admin creado: admin / admin123 (cámbiala o edita tu perfil al entrar)');
  }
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

app.post('/api/logout', (req, res) => {
  res.clearCookie('token');
  res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json(publicUser(req.user)));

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
       SET nickname = $1, photo = $2, colores = $3, entretenimiento = $4, snacks = $5, talla = $6, no_quiero = $7
       WHERE id = $8 RETURNING *`,
      [
        cut(b.nickname).trim() || req.user.nickname,
        photo,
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

app.get('/api/event', auth, async (req, res, next) => {
  try {
    res.json({
      presupuesto: await getSetting('presupuesto'),
      tematica: await getSetting('tematica')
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

app.post('/api/admin/draw', auth, adminOnly, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const { rows } = await client.query('SELECT id FROM users WHERE participa = TRUE');
    const ids = rows.map(r => r.id);
    if (ids.length < 3) {
      return res.status(400).json({ error: 'Se necesitan al menos 3 participantes' });
    }
    for (let i = ids.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    await client.query('BEGIN');
    await client.query('DELETE FROM assignments');
    for (let i = 0; i < ids.length; i++) {
      const giver = ids[i];
      const receiver = ids[(i + 1) % ids.length];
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
