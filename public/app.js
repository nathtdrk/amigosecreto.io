const $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = null;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800); }
async function api(url, opt = {}) {
  if (opt.body && !(opt.body instanceof FormData)) { opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(opt.body); }
  let r; try { r = await fetch(url, opt); } catch { throw new Error('No hay conexión con el servidor'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && me) { me = null; start(); } throw new Error(d.error || 'Ocurrió un error'); }
  return d;
}
const photoSrc = p => !p ? '' : (p.startsWith('data:') || p.startsWith('http') ? p : '/uploads/' + encodeURIComponent(p));

// Reduce fotos grandes del celular antes de subirlas
async function shrink(file) {
  if (!file || !file.size || !file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const k = Math.min(1, 720 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .78));
    return blob ? new File([blob], 'foto.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

function nav(active) {
  const n = $('#nav'); n.hidden = !me; if (!me) return;
  const tabs = [['home', 'Inicio'], ['profile', 'Mi perfil']].concat(me.is_admin ? [['admin', 'Admin']] : []).concat([['out', 'Salir']]);
  n.innerHTML = tabs.map(([k, t]) => `<button data-go="${k}" class="${k === active ? 'on' : ''}">${t}</button>`).join('');
  n.onclick = e => { const g = e.target.dataset.go; if (g === 'out') api('/api/logout', { method: 'POST' }).then(() => { me = null; start(); }); else if (g) views[g](); };
}

function authView(mode = 'login') {
  const reg = mode === 'register';
  app.innerHTML = `<div class="card"><h2 class="center">${reg ? 'Crear cuenta' : 'Iniciar sesión'}</h2>
  <form id="f">${reg ? `<label>Tu nombre o apodo</label><input name="nickname" required maxlength="40" placeholder="Ej. Lupita">` : ''}
  <label>Usuario</label><input name="username" required autocapitalize="none" autocorrect="off" autocomplete="username">
  <label>Contraseña</label><input name="password" id="pw" type="password" required autocomplete="${reg ? 'new-password' : 'current-password'}">
  <label class="check"><input type="checkbox" id="showpw"> Mostrar contraseña</label>
  <button class="btn">${reg ? 'Crear mi cuenta' : 'Entrar'}</button></form>
  <p class="center" style="margin:1rem 0 0"><button class="btn link" id="sw">${reg ? 'Ya tengo cuenta' : 'Soy nuevo, quiero registrarme'}</button></p></div>`;
  $('#sw').onclick = () => authView(reg ? 'login' : 'register');
  $('#showpw').onchange = e => { $('#pw').type = e.target.checked ? 'text' : 'password'; };
  $('#f').onsubmit = async e => {
    e.preventDefault();
    try { await api(reg ? '/api/register' : '/api/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); await start(); if (reg) { toast('Cuenta creada. Completa tu perfil.'); views.profile(); } }
    catch (err) { toast(err.message); }
  };
}

const views = {
  async home() {
    nav('home'); const ev = await api('/api/event');
    app.innerHTML = `<h2>Hola, ${esc(me.nickname)}</h2>
    <div class="info"><div class="card"><span>Presupuesto de este año</span><b>${esc(ev.presupuesto)}</b></div>
    <div class="card"><span>Temática</span><b>${esc(ev.tematica)}</b></div></div>
    <button class="btn big" id="rev">Da clic para conocer a tu amigo secreto</button>`;
    $('#rev').onclick = views.reveal;
  },
  async reveal() {
    nav('home'); const r = await api('/api/reveal');
    if (r.status !== 'ok') { app.innerHTML = `<div class="card center"><h2>Aún no hay nada por aquí</h2><p class="muted">${esc(r.message)}</p><button class="btn" onclick="views.home()">Volver</button></div>`; return; }
    const f = r.friend, it = (t, v, c = '') => v ? `<div class="item ${c}"><small>${t}</small>${esc(v)}</div>` : '';
    app.innerHTML = `<div class="card center"><p class="muted" style="margin:0">Tu amigo secreto es</p><div class="name">${esc(f.nickname)}</div>
    ${f.photo ? `<img class="photo" src="${photoSrc(f.photo)}" alt="Foto de ${esc(f.nickname)}">` : '<p class="muted">Todavía no sube su foto.</p>'}</div>
    <div class="card"><h3>Sus gustos</h3>${it('Colores favoritos', f.colores)}${it('Series, películas o música', f.entretenimiento)}${it('Dulces o snacks', f.snacks)}${it('Talla', f.talla)}${it('Cosas que NO quiere', f.no_quiero, 'no')}
    ${!(f.colores || f.entretenimiento || f.snacks || f.talla || f.no_quiero) ? '<p class="muted">Todavía no ha llenado su lista de gustos.</p>' : ''}</div>
    <button class="btn ghost" onclick="views.home()">Volver</button>`;
  },
  profile() {
    nav('profile');
    app.innerHTML = `<div class="card"><h2>Mi perfil</h2><form id="f">
    <img id="pv" class="preview" src="${photoSrc(me.photo)}" alt="" ${me.photo ? '' : 'style="visibility:hidden"'}>
    <label>Mi foto (la más divertida)</label><input type="file" name="photo" accept="image/*" id="ph">
    <label>Mi nombre o apodo</label><input name="nickname" value="${esc(me.nickname)}" maxlength="40">
    <label>Colores favoritos</label><textarea name="colores" rows="2">${esc(me.colores)}</textarea>
    <label>Series, películas o música</label><textarea name="entretenimiento" rows="2">${esc(me.entretenimiento)}</textarea>
    <label>Dulces o snacks favoritos</label><textarea name="snacks" rows="2">${esc(me.snacks)}</textarea>
    <label>Talla de ropa o calzado (opcional)</label><input name="talla" value="${esc(me.talla)}">
    <label>Cosas que definitivamente NO quiero</label><textarea name="no_quiero" rows="2">${esc(me.no_quiero)}</textarea>
    <button class="btn">Guardar mi perfil</button></form></div>`;
    $('#ph').onchange = e => { const f = e.target.files[0]; if (f) { $('#pv').src = URL.createObjectURL(f); $('#pv').style.visibility = 'visible'; } };
    $('#f').onsubmit = async e => {
      e.preventDefault(); const b = e.target.querySelector('.btn'); b.disabled = true; b.textContent = 'Guardando...';
      try {
        const fd = new FormData(e.target), f = fd.get('photo');
        if (f && f.size) fd.set('photo', await shrink(f)); else fd.delete('photo');
        me = await api('/api/profile', { method: 'PUT', body: fd }); toast('Perfil guardado'); nav('profile');
      } catch (err) { toast(err.message); }
      b.disabled = false; b.textContent = 'Guardar mi perfil';
    };
  },
  async admin() {
    nav('admin'); const [ev, users] = await Promise.all([api('/api/event'), api('/api/admin/users')]);
    app.innerHTML = `<div class="card"><h2>Configuración del evento</h2><form id="ev">
    <label>Presupuesto</label><input name="presupuesto" value="${esc(ev.presupuesto)}">
    <label>Temática</label><input name="tematica" value="${esc(ev.tematica)}">
    <button class="btn">Guardar</button></form></div>
    <div class="card"><h2>Participantes (<span id="cnt"></span>)</h2>
    ${users.map(u => `<label class="row"><span>${esc(u.nickname)} <small>${esc(u.username)}</small></span><input type="checkbox" data-id="${u.id}" ${u.participa ? 'checked' : ''}></label>`).join('')}</div>
    <div class="card center"><h2>Sorteo</h2><p class="muted">Si ya hubo sorteo, se reemplazará por completo.</p><button class="btn alt" id="draw">Realizar / Reiniciar sorteo</button></div>`;
    const count = () => $('#cnt').textContent = document.querySelectorAll('[data-id]:checked').length; count();
    $('#ev').onsubmit = async e => { e.preventDefault(); try { await api('/api/admin/event', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('Guardado'); } catch (err) { toast(err.message); } };
    document.querySelectorAll('[data-id]').forEach(c => c.onchange = async () => { count(); try { await api(`/api/admin/users/${c.dataset.id}/participa`, { method: 'PUT', body: { participa: c.checked } }); } catch (err) { toast(err.message); } });
    $('#draw').onclick = async () => {
      if (!confirm('¿Seguro? Se realizará un nuevo sorteo y se borrará el anterior.')) return;
      try { const r = await api('/api/admin/draw', { method: 'POST' }); toast(`Sorteo realizado con ${r.participantes} participantes`); } catch (err) { toast(err.message); }
    };
  }
};

async function start() {
  try { me = await api('/api/me'); views.home(); } catch { me = null; nav(); authView(); }
}
start();
