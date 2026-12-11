const $ = s => document.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let me = null;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3200); }
async function api(url, opt = {}) {
  if (opt.body && !(opt.body instanceof FormData)) { opt.headers = { 'Content-Type': 'application/json' }; opt.body = JSON.stringify(opt.body); }
  let r; try { r = await fetch(url, opt); } catch { throw new Error('No hay conexión con el servidor'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && me) { me = null; start(); } throw new Error(d.error || 'Ocurrió un error'); }
  return d;
}
const photoSrc = p => !p ? '' : (p.startsWith('data:') || p.startsWith('http') ? p : '/uploads/' + encodeURIComponent(p));
const defaultAvatar = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="40" fill="#eaf8f4"/><circle cx="40" cy="31" r="13" fill="#9C19E0"/><path d="M16 69c3-13 13-20 24-20s21 7 24 20" fill="#000D6B"/></svg>');

function renderPreferences(p, emptyMsg = 'Todavía no ha llenado su lista de gustos.') {
  const it = (t, v, c = '') => v ? `<div class="item ${c}"><small>${t}</small>${esc(v)}</div>` : '';
  const body = `${it('Wishlist / Cosas que le gustarían', p.wishlist, 'wish')}${it('Colores favoritos', p.colores)}${it('Series, películas o música', p.entretenimiento)}${it('Dulces o snacks', p.snacks)}${it('Talla', p.talla)}${it('Cosas que NO quiere', p.no_quiero, 'no')}`;
  return body || `<p class="muted">${esc(emptyMsg)}</p>`;
}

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
  const tabs = [['home', 'Inicio'], ['people', 'Perfiles'], ['profile', 'Mi perfil']].concat(me.is_admin ? [['admin', 'Admin']] : []).concat([['out', 'Salir']]);
  n.innerHTML = tabs.map(([k, t]) => `<button data-go="${k}" class="${k === active ? 'on' : ''}">${t}</button>`).join('');
  n.onclick = e => { const g = e.target.dataset.go; if (g === 'out') api('/api/logout', { method: 'POST' }).then(() => { me = null; start(); }); else if (g) views[g](); };
}

function authView(mode = 'login') {
  if (mode === 'reset') {
    app.innerHTML = `<div class="card"><h2 class="center">Recuperar contraseña</h2>
    <p class="muted" style="margin-top:0;font-size:.92rem">Pide al administrador del intercambio un código temporal de un solo uso para restablecer tu contraseña.</p>
    <form id="rf">
      <label>Tu usuario</label><input name="username" required autocapitalize="none" autocorrect="off" autocomplete="username">
      <label>Código temporal (6 dígitos)</label><input name="code" required inputmode="numeric" maxlength="6" placeholder="Ej. 482910" autocomplete="one-time-code">
      <label>Nueva contraseña</label><input name="new_password" id="rpw" type="password" required minlength="4" placeholder="Mínimo 4 caracteres" autocomplete="new-password">
      <label class="check"><input type="checkbox" id="showrpw"> Mostrar contraseña</label>
      <button class="btn">Guardar nueva contraseña</button>
    </form>
    <p class="center" style="margin:1rem 0 0"><button class="btn link" id="backLogin">Volver a iniciar sesión</button></p></div>`;
    $('#showrpw').onchange = e => { $('#rpw').type = e.target.checked ? 'text' : 'password'; };
    $('#backLogin').onclick = () => authView('login');
    $('#rf').onsubmit = async e => {
      e.preventDefault();
      try {
        await api('/api/reset-password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
        await start();
        toast('Contraseña actualizada. ¡Bienvenido de vuelta!');
      } catch (err) { toast(err.message); }
    };
    return;
  }

  const reg = mode === 'register';
  app.innerHTML = `<div class="card"><h2 class="center">${reg ? 'Crear cuenta' : 'Iniciar sesión'}</h2>
  <form id="f">${reg ? `<label>Tu nombre o apodo</label><input name="nickname" required maxlength="40" placeholder="Ej. Lupita">` : ''}
  <label>Usuario</label><input name="username" required autocapitalize="none" autocorrect="off" autocomplete="username">
  <label>Contraseña</label><input name="password" id="pw" type="password" required autocomplete="${reg ? 'new-password' : 'current-password'}">
  <label class="check"><input type="checkbox" id="showpw"> Mostrar contraseña</label>
  <button class="btn">${reg ? 'Crear mi cuenta' : 'Entrar'}</button></form>
  ${reg ? '' : `<p class="center" style="margin:.9rem 0 0"><button class="btn link" id="forgot">¿Olvidaste tu contraseña?</button></p>`}
  <p class="center" style="margin:.8rem 0 0"><button class="btn link" id="sw">${reg ? 'Ya tengo cuenta' : 'Soy nuevo, quiero registrarme'}</button></p></div>`;
  $('#sw').onclick = () => authView(reg ? 'login' : 'register');
  if (!reg) $('#forgot').onclick = () => authView('reset');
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
    <div class="info">
      <div class="card"><span>Presupuesto de este año</span><b>${esc(ev.presupuesto)}</b></div>
      <div class="card"><span>Temática</span><b>${esc(ev.tematica)}</b></div>
      <div class="card"><span>Fecha y hora</span><b>${esc(ev.hora || 'Por definir')}</b></div>
      <div class="card"><span>Lugar</span><b>${esc(ev.lugar || 'Por definir')}</b></div>
    </div>
    <button class="btn big" id="rev">Da clic para conocer a tu amigo secreto</button>
    <button class="btn ghost" id="goPeople">Ver perfiles y wishlists de los demás</button>`;
    $('#rev').onclick = views.reveal;
    $('#goPeople').onclick = views.people;
  },
  async reveal() {
    nav('home'); const r = await api('/api/reveal');
    if (r.status !== 'ok') { app.innerHTML = `<div class="card center"><h2>Aún no hay nada por aquí</h2><p class="muted">${esc(r.message)}</p><button class="btn" onclick="views.home()">Volver</button></div>`; return; }
    const f = r.friend;
    app.innerHTML = `<div class="card center"><p class="muted" style="margin:0">Tu amigo secreto es</p><div class="name">${esc(f.nickname)}</div>
    ${f.photo ? `<img class="photo" src="${photoSrc(f.photo)}" alt="Foto de ${esc(f.nickname)}">` : '<p class="muted">Todavía no sube su foto.</p>'}</div>
    <div class="card"><h3>Sus gustos</h3>${renderPreferences(f)}</div>
    <button class="btn ghost" onclick="views.home()">Volver</button>`;
  },
  async people() {
    nav('people');
    const members = await api('/api/members');
    app.innerHTML = `<div class="card"><h2>Perfiles del grupo</h2>
    <p class="muted" style="margin-top:0;font-size:.92rem">Toca a cualquier integrante para ver su foto, wishlist y gustos (el sorteo sigue siendo secreto).</p>
    <div id="plist">${members.map(m => `<button type="button" class="member-btn" data-member="${m.id}">
      <div class="member-info">
        <img class="avatar-sm" src="${m.photo ? photoSrc(m.photo) : defaultAvatar}" alt="">
        <div>
          <span class="member-name">${esc(m.nickname)}${m.id === me.id ? ' <small>(Tú)</small>' : ''}</span>
          <span class="member-sub">${m.wishlist ? 'Tiene wishlist' : 'Sin wishlist aún'}</span>
        </div>
      </div>
      <span class="btn link">Ver</span>
    </button>`).join('')}</div></div>`;
    document.querySelectorAll('[data-member]').forEach(btn => {
      btn.onclick = () => views.memberDetail(btn.dataset.member);
    });
  },
  async memberDetail(id) {
    nav('people');
    const m = await api(`/api/members/${encodeURIComponent(id)}`);
    app.innerHTML = `<div class="card center"><div class="name">${esc(m.nickname)}</div>
    ${m.photo ? `<img class="photo" src="${photoSrc(m.photo)}" alt="Foto de ${esc(m.nickname)}">` : `<img class="preview" src="${defaultAvatar}" alt=""><p class="muted">Todavía no sube su foto.</p>`}</div>
    <div class="card"><h3>Gustos y wishlist</h3>${renderPreferences(m)}</div>
    <button class="btn ghost" id="backPeople">Volver a perfiles</button>`;
    $('#backPeople').onclick = views.people;
  },
  profile() {
    nav('profile');
    app.innerHTML = `<div class="card"><h2>Mi perfil</h2><form id="f">
    <img id="pv" class="preview" src="${photoSrc(me.photo)}" alt="" ${me.photo ? '' : 'style="visibility:hidden"'}>
    <label>Mi foto (la más divertida)</label><input type="file" name="photo" accept="image/*" id="ph">
    <label>Mi nombre o apodo</label><input name="nickname" value="${esc(me.nickname)}" maxlength="40">
    <label>Wishlist / Cosas que me gustarían (ideal si la temática es libre)</label><textarea name="wishlist" rows="3" placeholder="Ej. Un libro de misterio, calcetines divertidos, una taza...">${esc(me.wishlist)}</textarea>
    <label>Colores favoritos</label><textarea name="colores" rows="2">${esc(me.colores)}</textarea>
    <label>Series, películas o música</label><textarea name="entretenimiento" rows="2">${esc(me.entretenimiento)}</textarea>
    <label>Dulces o snacks favoritos</label><textarea name="snacks" rows="2">${esc(me.snacks)}</textarea>
    <label>Talla de ropa o calzado (opcional)</label><input name="talla" value="${esc(me.talla)}">
    <label>Cosas que definitivamente NO quiero</label><textarea name="no_quiero" rows="2">${esc(me.no_quiero)}</textarea>
    <button class="btn">Guardar mi perfil</button></form></div>
    <div class="card"><h2>Usuario y contraseña</h2><form id="acc">
    <label>Usuario para iniciar sesión</label><input name="username" value="${esc(me.username)}" required autocapitalize="none" autocorrect="off" autocomplete="username">
    <label>Nueva contraseña (déjalo vacío si no deseas cambiarla)</label><input name="new_password" id="npw" type="password" placeholder="Mínimo 4 caracteres" autocomplete="new-password">
    <label class="check"><input type="checkbox" id="shownpw"> Mostrar nueva contraseña</label>
    <label>Contraseña actual (obligatoria para confirmar cambios)</label><input name="current_password" id="cpw" type="password" required autocomplete="current-password">
    <button class="btn alt">Actualizar usuario / contraseña</button></form></div>`;
    $('#ph').onchange = e => { const f = e.target.files[0]; if (f) { $('#pv').src = URL.createObjectURL(f); $('#pv').style.visibility = 'visible'; } };
    $('#shownpw').onchange = e => { $('#npw').type = e.target.checked ? 'text' : 'password'; };
    $('#f').onsubmit = async e => {
      e.preventDefault(); const b = e.target.querySelector('.btn'); b.disabled = true; b.textContent = 'Guardando...';
      try {
        const fd = new FormData(e.target), f = fd.get('photo');
        if (f && f.size) fd.set('photo', await shrink(f)); else fd.delete('photo');
        me = await api('/api/profile', { method: 'PUT', body: fd }); toast('Perfil guardado'); nav('profile');
      } catch (err) { toast(err.message); }
      b.disabled = false; b.textContent = 'Guardar mi perfil';
    };
    $('#acc').onsubmit = async e => {
      e.preventDefault(); const b = e.target.querySelector('.btn'); b.disabled = true; b.textContent = 'Actualizando...';
      try {
        const r = await api('/api/account', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) });
        me = r.user; $('#npw').value = ''; $('#cpw').value = ''; toast('Datos de acceso actualizados');
      } catch (err) { toast(err.message); }
      b.disabled = false; b.textContent = 'Actualizar usuario / contraseña';
    };
  },
  async admin() {
    nav('admin'); const [ev, users] = await Promise.all([api('/api/event'), api('/api/admin/users')]);
    const opts = users.map(u => `<option value="${u.id}">${esc(u.nickname)} (@${esc(u.username)})</option>`).join('');
    let saveClicks = 0, saveTimer = null;
    app.innerHTML = `<div class="card"><h2>Configuración del evento</h2><form id="ev">
    <label>Presupuesto</label><input name="presupuesto" value="${esc(ev.presupuesto)}">
    <label>Temática</label><input name="tematica" value="${esc(ev.tematica)}">
    <label>Fecha y hora</label><input name="hora" value="${esc(ev.hora)}" placeholder="Ej. 24 de diciembre, 8:00 PM">
    <label>Lugar</label><input name="lugar" value="${esc(ev.lugar)}" placeholder="Ej. Casa de la abuela">
    <button type="submit" class="btn" id="saveEv">Guardar configuración</button></form></div>
    <div class="card"><h2>Participantes (<span id="cnt"></span>)</h2>
    <p class="muted" style="margin-top:0;font-size:.9rem">Marca quién participa en el sorteo, genera un código temporal si alguien olvidó su contraseña o elimina cuentas.</p>
    <div id="codeBox" class="code-box" hidden></div>
    <div id="ulist">${users.map(u => `<div class="row" data-row="${u.id}">
      <span>${esc(u.nickname)} <small>@${esc(u.username)}${u.is_admin ? ' · Admin' : ''}</small></span>
      <div class="row-actions">
        <input type="checkbox" title="Participa en el sorteo" data-id="${u.id}" ${u.participa ? 'checked' : ''}>
        ${u.id !== me.id ? `<button type="button" class="btn ghost sm" data-resetpw="${u.id}" data-name="${esc(u.nickname)}">Código</button>` : ''}
        ${u.id !== me.id ? `<button type="button" class="btn danger sm" data-del="${u.id}" data-name="${esc(u.nickname)}">Eliminar</button>` : ''}
      </div>
    </div>`).join('')}</div></div>
    <div class="card" id="rulesCard" hidden><h2>Reglas especiales</h2>
    <form id="ruleForm" class="rule-form">
      <select name="giver_id" aria-label="Participante A" required>${opts}</select>
      <span class="rule-arrow">-&gt;</span>
      <select name="receiver_id" aria-label="Participante B" required>${opts}</select>
      <button type="submit" class="btn sm">Guardar</button>
    </form>
    <div id="rlist" style="margin-top:.8rem"></div></div>
    <div class="card center"><h2>Sorteo</h2>
    <p class="muted">Realiza el sorteo o déjalo en ceros antes de iniciar una nueva ronda para evitar confusiones.</p>
    <button class="btn alt" id="draw">Realizar sorteo</button>
    <button class="btn danger" id="reset" style="margin-top:.7rem">Reiniciar sorteo (dejar en ceros)</button></div>`;
    const count = () => $('#cnt').textContent = document.querySelectorAll('[data-id]:checked').length; count();
    const bindRuleDelete = btn => {
      btn.onclick = async () => {
        try {
          await api(`/api/admin/exclusions/${btn.dataset.delrule}`, { method: 'DELETE' });
          btn.closest('[data-rule]').remove();
          toast('Regla eliminada');
        } catch (err) { toast(err.message); }
      };
    };
    const loadRules = async () => {
      const exclusions = await api('/api/admin/exclusions');
      $('#rlist').innerHTML = exclusions.map(ex => `<div class="row" data-rule="${ex.id}">
        <span><b>${esc(ex.giver_nickname)}</b> -&gt; <b>${esc(ex.receiver_nickname)}</b></span>
        <button type="button" class="btn danger sm" data-delrule="${ex.id}">Quitar</button>
      </div>`).join('');
      document.querySelectorAll('[data-delrule]').forEach(bindRuleDelete);
      $('#rulesCard').hidden = false;
    };
    $('#ev').onsubmit = async e => {
      e.preventDefault();
      saveClicks += 1;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saveClicks = 0; }, 1800);
      const shouldOpenRules = saveClicks >= 3;
      if (shouldOpenRules) saveClicks = 0;
      try {
        await api('/api/admin/event', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) });
        if (shouldOpenRules) await loadRules();
        toast('Configuración guardada');
      } catch (err) { toast(err.message); }
    };
    document.querySelectorAll('[data-id]').forEach(c => c.onchange = async () => { count(); try { await api(`/api/admin/users/${c.dataset.id}/participa`, { method: 'PUT', body: { participa: c.checked } }); } catch (err) { toast(err.message); } });
    document.querySelectorAll('[data-resetpw]').forEach(btn => btn.onclick = async () => {
      try {
        const r = await api(`/api/admin/users/${btn.dataset.resetpw}/reset-code`, { method: 'POST' });
        const box = $('#codeBox');
        box.hidden = false;
        box.innerHTML = `<div>Código temporal para <b>${esc(r.nickname)}</b> (usuario: <b>${esc(r.username)}</b>)</div>
          <span class="code-val">${esc(r.code)}</span>
          <small class="muted">Válido por 30 minutos y de un solo uso. Compártelo solo con ${esc(r.nickname)}.</small>`;
        box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        toast('Código temporal generado');
      } catch (err) { toast(err.message); }
    });
    document.querySelectorAll('[data-del]').forEach(btn => btn.onclick = async () => {
      if (!confirm(`¿Seguro que deseas eliminar permanentemente a "${btn.dataset.name}"? También se reiniciará cualquier sorteo activo.`)) return;
      try {
        await api(`/api/admin/users/${btn.dataset.del}`, { method: 'DELETE' });
        btn.closest('[data-row]').remove();
        count();
        toast('Usuario eliminado y sorteo dejado en ceros');
      } catch (err) { toast(err.message); }
    });
    $('#ruleForm').onsubmit = async e => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      try {
        await api('/api/admin/exclusions', { method: 'POST', body });
        await loadRules();
        toast('Regla guardada');
      } catch (err) { toast(err.message); }
    };
    $('#draw').onclick = async () => {
      if (!confirm('¿Seguro? Se realizará un nuevo sorteo entre los participantes marcados.')) return;
      try { const r = await api('/api/admin/draw', { method: 'POST' }); toast(`Sorteo realizado con ${r.participantes} participantes`); } catch (err) { toast(err.message); }
    };
    $('#reset').onclick = async () => {
      if (!confirm('¿Seguro que deseas borrar el sorteo actual y dejarlo en ceros? Nadie podrá ver un amigo asignado hasta que realices un nuevo sorteo.')) return;
      try { await api('/api/admin/draw', { method: 'DELETE' }); toast('Sorteo reiniciado en ceros'); } catch (err) { toast(err.message); }
    };
  }
};

async function start() {
  try { me = await api('/api/me'); views.home(); } catch { me = null; nav(); authView(); }
}
start();
