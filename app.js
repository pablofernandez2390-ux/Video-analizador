'use strict';
/* Investigación por videos — todo se guarda en este dispositivo (IndexedDB). */

const $ = s => document.querySelector(s);
const app = $('#app');
let db;

/* ---------- Base de datos ---------- */
function abrirDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('investigacion-videos', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('inv', { keyPath: 'id' });
      d.createObjectStore('videos', { keyPath: 'id' }).createIndex('inv', 'invId');
      const e = d.createObjectStore('entradas', { keyPath: 'id' });
      e.createIndex('video', 'videoId');
      e.createIndex('inv', 'invId');
      d.createObjectStore('capturas', { keyPath: 'id' }).createIndex('video', 'videoId');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, modo, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(store, modo);
    let out;
    const rq = fn(t.objectStore(store));
    if (rq) rq.onsuccess = () => { out = rq.result; };
    t.oncomplete = () => res(out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const put = (st, o) => tx(st, 'readwrite', s => s.put(o));
const del = (st, id) => tx(st, 'readwrite', s => s.delete(id));
const get = (st, id) => tx(st, 'readonly', s => s.get(id));
const all = st => tx(st, 'readonly', s => s.getAll());
const porIndice = (st, ix, k) => tx(st, 'readonly', s => s.index(ix).getAll(k));

/* ---------- Utilidades ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtFecha = t => new Date(t).toLocaleString('es-UY', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const TIPOS = { resumen: 'Resumen', afirmacion: 'Afirmación', comentario: 'Comentario' };
const POSTURAS = { acuerdo: 'De acuerdo', desacuerdo: 'En desacuerdo', duda: 'Con dudas' };

function extraerUrl(t) {
  const m = String(t || '').match(/https?:\/\/[^\s<>"']+/);
  return m ? m[0] : '';
}
function plataforma(u) {
  let h = '';
  try { h = new URL(u).hostname.toLowerCase(); } catch (e) { return 'Web'; }
  if (/youtu\.?be/.test(h)) return 'YouTube';
  if (h.includes('tiktok')) return 'TikTok';
  if (h.includes('instagram')) return 'Instagram';
  if (h.includes('facebook') || h === 'fb.watch') return 'Facebook';
  if (h === 'x.com' || h.endsWith('.x.com') || h.includes('twitter')) return 'X';
  if (h.includes('vimeo')) return 'Vimeo';
  return 'Web';
}
function ytId(u) {
  try {
    const x = new URL(u);
    const h = x.hostname.toLowerCase();
    if (h === 'youtu.be') return x.pathname.slice(1).split('/')[0] || '';
    if (/youtube\.com$/.test(h)) {
      if (x.searchParams.get('v')) return x.searchParams.get('v');
      const m = x.pathname.match(/^\/(shorts|embed|live|v)\/([\w-]{6,})/);
      if (m) return m[2];
    }
  } catch (e) { /* nada */ }
  return '';
}
async function tituloYT(u) {
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 4500);
    const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(u), { signal: ctl.signal });
    clearTimeout(to);
    if (!r.ok) return '';
    const j = await r.json();
    return (j.title || '') + (j.author_name ? ' — ' + j.author_name : '');
  } catch (e) { return ''; }
}
function norm(s) { return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function normMap(s) {
  let n = ''; const m = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (const ch of c) { n += ch; m.push(i); }
  }
  return { n, m };
}
function resaltar(texto, tokens) {
  if (!tokens.length) return esc(texto.length > 320 ? texto.slice(0, 320) + '…' : texto);
  const { n, m } = normMap(texto);
  let rangos = [];
  for (const t of tokens) {
    let p = 0;
    while ((p = n.indexOf(t, p)) >= 0) { rangos.push([m[p], m[p + t.length - 1] + 1]); p += t.length; }
  }
  rangos.sort((a, b) => a[0] - b[0]);
  const un = [];
  for (const r of rangos) {
    if (un.length && r[0] <= un[un.length - 1][1]) un[un.length - 1][1] = Math.max(un[un.length - 1][1], r[1]);
    else un.push(r.slice());
  }
  let ini = 0, fin = texto.length;
  if (texto.length > 320 && un.length) { ini = Math.max(0, un[0][0] - 120); fin = Math.min(texto.length, ini + 320); }
  let out = ini > 0 ? '…' : '', cur = ini;
  for (const r of un) {
    if (r[1] <= ini || r[0] >= fin) continue;
    const a = Math.max(r[0], ini), b = Math.min(r[1], fin);
    out += esc(texto.slice(cur, a)) + '<mark>' + esc(texto.slice(a, b)) + '</mark>';
    cur = b;
  }
  out += esc(texto.slice(cur, fin)) + (fin < texto.length ? '…' : '');
  return out;
}
const blobADataURL = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });

/* ---------- Diálogos ---------- */
function preguntar(titulo, campos, ok) {
  return new Promise(res => {
    const d = $('#dlg');
    d.innerHTML = `<form><h2>${esc(titulo)}</h2>${campos.map(c => `
      <label>${esc(c.label)}${c.ayuda ? `<small>${esc(c.ayuda)}</small>` : ''}
      ${c.type === 'textarea'
        ? `<textarea name="${c.name}" ${c.required ? 'required' : ''}>${esc(c.value || '')}</textarea>`
        : `<input name="${c.name}" type="${c.type || 'text'}" value="${esc(c.value || '')}" ${c.required ? 'required' : ''} autocomplete="off">`}
      </label>`).join('')}
      <div class="fila"><button type="button" class="btn" data-x="cancel">Cancelar</button><button class="btn primario" type="submit">${esc(ok || 'Guardar')}</button></div></form>`;
    const f = d.querySelector('form');
    let hecho = false;
    const fin = v => { if (hecho) return; hecho = true; if (d.open) d.close(); res(v); };
    f.addEventListener('submit', e => {
      e.preventDefault();
      const o = {};
      new FormData(f).forEach((v, k) => { o[k] = String(v).trim(); });
      fin(o);
    });
    d.querySelector('[data-x=cancel]').onclick = () => fin(null);
    d.oncancel = () => fin(null);
    d.onclose = () => fin(null);
    d.showModal();
    const p = d.querySelector('input,textarea');
    if (p) p.focus();
  });
}
function hoja(titulo, items) {
  const d = $('#dlg');
  d.innerHTML = `<h2>${esc(titulo)}</h2><div class="lista">${items.map((it, i) => `<button class="btn ${it.cls || ''}" data-i="${i}">${esc(it.texto)}</button>`).join('')}<button class="btn" data-i="x">Cerrar</button></div>`;
  d.onclose = null; d.oncancel = null;
  d.querySelector('.lista').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    d.close();
    if (b.dataset.i !== 'x') items[+b.dataset.i].fn();
  };
  d.showModal();
}
function aviso(titulo, html) {
  const d = $('#dlg');
  d.innerHTML = `<h2>${esc(titulo)}</h2><div>${html}</div><div class="fila"><button class="btn primario" data-c>Entendido</button></div>`;
  d.onclose = null; d.oncancel = null;
  d.querySelector('[data-c]').onclick = () => d.close();
  d.showModal();
}

/* ---------- Estructura común ---------- */
function cabecera(titulo, o = {}) {
  return `<header class="top">
    ${o.volver ? `<a class="ic" href="${o.volver}" aria-label="Volver">←</a>` : ''}
    <h1>${esc(titulo)}${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ''}</h1>
    ${o.menu ? `<button class="ic" data-a="${o.menu}" aria-label="Más opciones">⋮</button>` : ''}
  </header>`;
}
let urlsActivas = [];
function limpiarUrls() { urlsActivas.forEach(u => URL.revokeObjectURL(u)); urlsActivas = []; }

/* ---------- Pantalla: inicio ---------- */
async function pantallaInicio() {
  limpiarUrls();
  const invs = (await all('inv')).sort((a, b) => b.creada - a.creada);
  const vids = await all('videos');
  const ents = await all('entradas');
  const conResumen = new Set(ents.filter(e => e.tipo === 'resumen').map(e => e.videoId));
  const tarjetas = invs.map(i => {
    const vs = vids.filter(v => v.invId === i.id);
    const pend = vs.filter(v => !conResumen.has(v.id)).length;
    return `<a class="card" href="#/inv/${i.id}"><strong>${esc(i.titulo)}</strong>
      ${i.tema ? `<span class="tema">${esc(i.tema)}</span>` : ''}
      <span class="meta">${vs.length} video${vs.length === 1 ? '' : 's'}${pend ? ` · ${pend} sin resumen` : ''}</span></a>`;
  }).join('');
  app.innerHTML = cabecera('Mis investigaciones', { menu: 'menuGeneral' }) +
    `<main>${esInstalada() ? '' : `<div class="aviso"><strong>Instalá la app</strong><br>Sin instalar no aparece en el menú Compartir de YouTube.<div class="fila"><button class="btn primario" data-a="instalar">📲 Instalar app</button></div></div>`}${invs.length ? tarjetas : '<p class="vacio">Todavía no tenés ninguna investigación.<br>Creá la primera con el botón de abajo.</p>'}</main>
    <div class="barra"><button class="btn primario" data-a="nuevaInv">＋ Nueva investigación</button></div>`;
}

/* ---------- Pantalla: una investigación ---------- */
async function pantallaInv(id) {
  limpiarUrls();
  const inv = await get('inv', id);
  if (!inv) { location.hash = '#/'; return; }
  const vids = (await porIndice('videos', 'inv', id)).sort((a, b) => b.creado - a.creado);
  const ents = await porIndice('entradas', 'inv', id);
  const conResumen = new Set(ents.filter(e => e.tipo === 'resumen').map(e => e.videoId));
  const pend = vids.filter(v => !conResumen.has(v.id)).length;
  const lista = vids.map(v => {
    const n = ents.filter(e => e.videoId === v.id).length;
    const img = v.ytId ? `<img src="https://i.ytimg.com/vi/${esc(v.ytId)}/mqdefault.jpg" alt="" loading="lazy">` : `<div class="nothumb" aria-hidden="true">▶</div>`;
    return `<a class="card vcard" href="#/video/${v.id}">${img}<div class="txt"><strong>${esc(v.titulo)}</strong>
      <span class="meta">${esc(v.plataforma)} · ${fmtFecha(v.creado)}</span>
      <span>${conResumen.has(v.id) ? `<span class="badge">${n} nota${n === 1 ? '' : 's'}</span>` : '<span class="badge pend">Sin resumen</span>'}</span></div></a>`;
  }).join('');
  app.innerHTML = cabecera(inv.titulo, { volver: '#/', menu: 'menuInv', sub: inv.tema }) +
    `<main>${pend ? `<div class="aviso">Tenés ${pend} video${pend === 1 ? '' : 's'} sin resumen. Un resumen con tus palabras es lo que después te permite buscar y comparar.</div>` : ''}
    ${vids.length ? lista : '<p class="vacio">Esta investigación está vacía.<br>Compartí un video desde YouTube u otra red y elegí esta app, o pegá un enlace con el botón de abajo.</p>'}</main>
    <div class="barra"><a class="btn" href="#/buscar/${id}">🔍 Buscar</a><button class="btn primario" data-a="agregarEnlace" data-id="${id}">＋ Agregar enlace</button></div>`;
}

async function crearVideo(invId, url, tituloSug) {
  const ex = (await porIndice('videos', 'inv', invId)).find(v => v.url === url);
  if (ex) return { v: ex, dup: true };
  const plat = plataforma(url);
  let titulo = tituloSug || '';
  if (!titulo && plat === 'YouTube') titulo = await tituloYT(url);
  const v = { id: uid(), invId, url, plataforma: plat, ytId: ytId(url), titulo: titulo || url, creado: Date.now() };
  await put('videos', v);
  return { v, dup: false };
}

/* ---------- Pantalla: un video ---------- */
let videoActual = '', tabActual = 'resumen';
async function pantallaVideo(id) {
  limpiarUrls();
  const v = await get('videos', id);
  if (!v) { location.hash = '#/'; return; }
  if (videoActual !== id) { videoActual = id; tabActual = 'resumen'; }
  const ents = (await porIndice('entradas', 'video', id)).sort((a, b) => b.fecha - a.fecha);
  const caps = (await porIndice('capturas', 'video', id)).sort((a, b) => b.fecha - a.fecha);
  const cuenta = { resumen: 0, afirmacion: 0, comentario: 0 };
  ents.forEach(e => { cuenta[e.tipo]++; });
  const reproductor = v.ytId
    ? `<div class="video-wrap"><iframe src="https://www.youtube-nocookie.com/embed/${esc(v.ytId)}" title="Video" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`
    : `<div class="sin-embed"><span>${esc(v.plataforma)}: esta red no permite verlo dentro de la app.</span></div>`;
  const tabs = [['resumen', 'Resumen'], ['afirmacion', 'Afirmaciones'], ['comentario', 'Comentarios'], ['capturas', 'Capturas']];
  const tabsHtml = `<div class="tabs" role="tablist">${tabs.map(([k, n]) => {
    const c = k === 'capturas' ? caps.length : cuenta[k];
    return `<button class="tab" role="tab" aria-selected="${tabActual === k}" data-a="tab" data-t="${k}">${n} (${c})</button>`;
  }).join('')}</div>`;

  let cuerpo = '';
  if (tabActual === 'capturas') {
    const miniaturas = caps.map(c => { const u = URL.createObjectURL(c.blob); urlsActivas.push(u); return `<button data-a="verCaptura" data-id="${c.id}" aria-label="Ver captura del ${esc(fmtFecha(c.fecha))}"><img src="${u}" alt="Captura"></button>`; }).join('');
    cuerpo = `<p class="ayuda">También podés compartir una captura de pantalla a esta app desde la galería: te pregunta a qué video va.</p>
      <div class="fila" style="margin-top:0;margin-bottom:12px"><label class="btn primario" style="cursor:pointer">＋ Agregar captura<input type="file" id="fileCap" accept="image/*" multiple hidden></label></div>
      ${caps.length ? `<div class="caps">${miniaturas}</div>` : '<p class="vacio">Sin capturas todavía.</p>'}`;
  } else {
    const t = tabActual;
    const ayudas = {
      resumen: ['Resumen con tus palabras', '¿Qué dice este video? Escribilo sin copiar y pegar: si lo decís vos, después lo encontrás.'],
      afirmacion: ['Una afirmación del video', 'Una sola idea que el video da por cierta. Luego marcás tu postura.'],
      comentario: ['Mi comentario', '¿Qué pensás vos de esto? No se puede editar después: si cambiás de opinión, agregá otro.']
    }[t];
    const lista = ents.filter(e => e.tipo === t).map(e => `<article class="entrada"><div class="et">
      ${e.postura ? `<span class="badge ${e.postura}">${POSTURAS[e.postura]}</span>` : ''}<time>${esc(fmtFecha(e.fecha))}</time></div><p>${esc(e.texto)}</p></article>`).join('');
    cuerpo = `<form class="nuevo" data-f="entrada">
      <label>${ayudas[0]}<small>${ayudas[1]}</small><textarea name="texto" required></textarea></label>
      ${t === 'afirmacion' ? `<fieldset><legend>Mi postura</legend>
        <label class="radio"><input type="radio" name="postura" value="acuerdo" checked><span>De acuerdo</span></label>
        <label class="radio"><input type="radio" name="postura" value="duda"><span>Con dudas</span></label>
        <label class="radio"><input type="radio" name="postura" value="desacuerdo"><span>En desacuerdo</span></label></fieldset>` : ''}
      <button class="btn primario" type="submit">Agregar</button></form>
      ${lista || '<p class="vacio">Todavía no hay nada acá.</p>'}`;
  }
  app.innerHTML = cabecera(v.titulo, { volver: '#/inv/' + v.invId, menu: 'menuVideo', sub: v.plataforma }) +
    `<main>${reproductor}
    <p style="margin:0 0 6px"><a class="btn" href="${esc(v.url)}" target="_blank" rel="noopener">Abrir en ${esc(v.plataforma)} ↗</a></p>
    ${tabsHtml}${cuerpo}</main>`;
}

/* ---------- Pantalla: búsqueda ---------- */
let busq = { q: '', tipo: 'todo', orden: 'desc' };
async function pantallaBuscar(invId) {
  limpiarUrls();
  const inv = await get('inv', invId);
  if (!inv) { location.hash = '#/'; return; }
  const vids = await porIndice('videos', 'inv', invId);
  const ents = await porIndice('entradas', 'inv', invId);
  const vPorId = Object.fromEntries(vids.map(v => [v.id, v]));
  app.innerHTML = cabecera('Buscar', { volver: '#/inv/' + invId, sub: inv.titulo }) +
    `<main><div class="buscador"><label>Palabra o frase<input type="search" id="q" value="${esc(busq.q)}" placeholder="Ej.: inflación" autocomplete="off"></label></div>
    <div class="chips" id="chips">${[['todo', 'Todo'], ['resumen', 'Resúmenes'], ['afirmacion', 'Afirmaciones'], ['comentario', 'Comentarios']].map(([k, n]) => `<button class="chip" data-k="${k}" aria-pressed="${busq.tipo === k}">${n}</button>`).join('')}
    <button class="chip" id="orden" aria-label="Cambiar orden">${busq.orden === 'desc' ? 'Más recientes primero' : 'Más antiguos primero'}</button></div>
    <div id="res"></div></main>`;
  const pintar = () => {
    const tokens = norm(busq.q).split(/\s+/).filter(Boolean);
    const r = $('#res');
    if (!tokens.length) { r.innerHTML = '<p class="vacio">Escribí una palabra para ver dónde aparece en tus resúmenes, afirmaciones y comentarios.</p>'; return; }
    const items = [];
    ents.forEach(e => {
      if (busq.tipo !== 'todo' && e.tipo !== busq.tipo) return;
      const n = norm(e.texto);
      if (tokens.every(t => n.includes(t))) items.push({ fecha: e.fecha, tipo: e.tipo, postura: e.postura, texto: e.texto, v: vPorId[e.videoId], tab: e.tipo });
    });
    if (busq.tipo === 'todo') vids.forEach(v => {
      const n = norm(v.titulo + ' ' + v.url);
      if (tokens.every(t => n.includes(t))) items.push({ fecha: v.creado, tipo: 'video', texto: v.titulo, v, tab: 'resumen' });
    });
    items.sort((a, b) => busq.orden === 'desc' ? b.fecha - a.fecha : a.fecha - b.fecha);
    if (!items.length) { r.innerHTML = '<p class="vacio">No aparece en ninguna parte de esta investigación.</p>'; return; }
    r.innerHTML = `<p class="ayuda" role="status">${items.length} resultado${items.length === 1 ? '' : 's'}</p>` + items.map(it => `
      <a class="card" href="#/video/${it.v ? it.v.id : ''}" data-a="abrirDesde" data-t="${it.tab}">
        <div class="et" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <span class="badge">${it.tipo === 'video' ? 'Título del video' : TIPOS[it.tipo]}</span>
          ${it.postura ? `<span class="badge ${it.postura}">${POSTURAS[it.postura]}</span>` : ''}
          <span class="meta">${esc(fmtFecha(it.fecha))}</span></div>
        <span>${resaltar(it.texto, tokens)}</span>
        <span class="meta">En: ${esc(it.v ? it.v.titulo : '')}</span></a>`).join('');
  };
  $('#q').addEventListener('input', e => { busq.q = e.target.value; pintar(); });
  $('#chips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'orden') { busq.orden = busq.orden === 'desc' ? 'asc' : 'desc'; b.textContent = busq.orden === 'desc' ? 'Más recientes primero' : 'Más antiguos primero'; }
    else { busq.tipo = b.dataset.k; document.querySelectorAll('#chips [data-k]').forEach(c => c.setAttribute('aria-pressed', c.dataset.k === busq.tipo)); }
    pintar();
  });
  pintar();
  if (!busq.q) $('#q').focus();
}

/* ---------- Pantalla: contenido compartido desde otra app ---------- */
let compartido = null;
const claveShare = n => new URL('__share/' + n, location.href.split('#')[0].split('?')[0]).href;
async function pantallaCompartido() {
  limpiarUrls();
  let datos = null;
  try { const c = await caches.open('share-tmp'); const r = await c.match(claveShare('data')); if (r) datos = await r.json(); } catch (e) { /* nada */ }
  if (!datos) {
    app.innerHTML = cabecera('Compartir', { volver: '#/' }) + '<main><p class="vacio">No llegó ningún contenido para guardar.</p></main>';
    return;
  }
  const url = datos.url || extraerUrl(datos.text) || extraerUrl(datos.title);
  let sug = (datos.title || '').trim();
  if (!sug && datos.text) sug = datos.text.replace(url, '').trim();
  if (sug === url) sug = '';
  compartido = { url, titulo: sug.slice(0, 200), nfiles: datos.nfiles || 0, invId: null };
  await pantallaCompartidoInv();
}
async function pantallaCompartidoInv() {
  const invs = (await all('inv')).sort((a, b) => b.creada - a.creada);
  const c = compartido;
  if (!c.url && !c.nfiles) {
    app.innerHTML = cabecera('Compartir', { volver: '#/' }) + '<main><p class="vacio">Lo que compartiste no trae un enlace ni imágenes. Probá compartir el enlace del video.</p></main>';
    return;
  }
  const que = c.url ? `Enlace recibido:<br><strong style="word-break:break-all">${esc(c.url)}</strong>${c.nfiles ? `<br>+ ${c.nfiles} imagen${c.nfiles === 1 ? '' : 'es'}` : ''}` : `${c.nfiles} imagen${c.nfiles === 1 ? '' : 'es'} recibida${c.nfiles === 1 ? '' : 's'}. Elegí la investigación y luego el video al que van.`;
  app.innerHTML = cabecera('¿En qué investigación?', { volver: '#/' }) +
    `<main><div class="aviso">${que}</div>
    ${invs.map(i => `<button class="card" style="width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer" data-a="elegirInv" data-id="${i.id}"><strong>${esc(i.titulo)}</strong>${i.tema ? `<span class="tema">${esc(i.tema)}</span>` : ''}</button>`).join('')}
    </main><div class="barra"><button class="btn primario" data-a="elegirInvNueva">＋ Nueva investigación</button></div>`;
}
async function leerArchivosCompartidos() {
  const out = [];
  try {
    const c = await caches.open('share-tmp');
    for (let i = 0; i < compartido.nfiles; i++) {
      const r = await c.match(claveShare('file-' + i));
      if (r) out.push({ blob: await r.blob(), nombre: decodeURIComponent(r.headers.get('X-Name') || 'captura') });
    }
  } catch (e) { /* nada */ }
  return out;
}
async function guardarCapturas(videoId, invId, archivos) {
  for (const f of archivos) await put('capturas', { id: uid(), videoId, invId, blob: f.blob, nombre: f.nombre, fecha: Date.now() });
}
async function terminarCompartido(invId) {
  const c = compartido;
  const archivos = await leerArchivosCompartidos();
  if (c.url) {
    app.innerHTML = cabecera('Guardando…') + '<main><p class="vacio">Guardando el video…</p></main>';
    const { v, dup } = await crearVideo(invId, c.url, c.titulo);
    await guardarCapturas(v.id, invId, archivos);
    await caches.delete('share-tmp');
    compartido = null; videoActual = ''; tabActual = 'resumen';
    if (dup) setTimeout(() => aviso('Ya estaba guardado', '<p>Ese enlace ya estaba en esta investigación. Te llevé a ese video.</p>'), 300);
    location.hash = '#/video/' + v.id;
  } else {
    const vids = (await porIndice('videos', 'inv', invId)).sort((a, b) => b.creado - a.creado);
    compartido.invId = invId;
    app.innerHTML = cabecera('¿A qué video?', { volver: '#/compartido' }) +
      `<main>${vids.length ? vids.map(v => `<button class="card" style="width:100%;text-align:left;font:inherit;color:inherit;cursor:pointer" data-a="elegirVideo" data-id="${v.id}"><strong>${esc(v.titulo)}</strong><span class="meta">${esc(v.plataforma)}</span></button>`).join('') : '<p class="vacio">Esta investigación no tiene videos todavía.</p>'}</main>`;
  }
}

/* ---------- Instalación como app ---------- */
let promptInstalacion = null;
const esInstalada = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptInstalacion = e; });
window.addEventListener('appinstalled', () => { promptInstalacion = null; if (/^#?\/?$/.test(location.hash)) route(); });
async function diagnosticoInstalacion() {
  const filas = [];
  const ok = (b, t) => filas.push(`<li>${b ? '✅' : '❌'} ${esc(t)}</li>`);
  ok(location.protocol === 'https:', 'La página se abre por https');
  let man = null, murl = '';
  try {
    const l = document.querySelector('link[rel=manifest]');
    murl = new URL(l.getAttribute('href'), location.href).href;
    const r = await fetch(murl, { cache: 'no-store' });
    ok(r.ok, 'El manifest se descarga (' + r.status + ')');
    man = await r.json();
  } catch (e) { ok(false, 'No se pudo leer el manifest'); }
  if (man) {
    const start = new URL(man.start_url || '.', murl);
    const scope = new URL(man.scope || '.', murl);
    ok(start.pathname.startsWith(scope.pathname), 'start_url está dentro del scope (' + start.pathname + ')');
    ok(location.pathname.startsWith(scope.pathname), 'Esta página está dentro del scope (' + scope.pathname + ')');
    ok((man.icons || []).some(i => /192/.test(i.sizes)) && (man.icons || []).some(i => /512/.test(i.sizes)), 'Tiene íconos de 192 y 512');
    for (const i of man.icons || []) {
      try { const r = await fetch(new URL(i.src, murl), { cache: 'no-store' }); if (!r.ok) ok(false, 'Falta el ícono ' + i.src); } catch (e) { ok(false, 'Falta el ícono ' + i.src); }
    }
  }
  ok(!!(navigator.serviceWorker && navigator.serviceWorker.controller), 'El service worker está activo en esta página (si no, recargá una vez)');
  ok(!esInstalada(), 'Se está usando en el navegador (no como app ya instalada)');
  ok(!!promptInstalacion, 'Chrome ofreció instalarla');
  aviso('Estado de la instalación', `<ul style="padding-left:1.1em;margin:0 0 10px">${filas.join('')}</ul>
    <p class="ayuda">Si todo está ✅ salvo el último punto, Chrome ya la considera instalada o pospuso la oferta. Buscá el ícono “Investigación” en el cajón de apps, o borrá los datos del sitio en Chrome y recargá.</p>`);
}

/* ---------- Acciones (clics) ---------- */
const acciones = {
  async nuevaInv() {
    const r = await preguntar('Nueva investigación', [
      { name: 'titulo', label: 'Título', required: true },
      { name: 'tema', label: 'Tema', ayuda: 'Opcional: de qué trata o qué querés averiguar.', type: 'textarea' }
    ], 'Crear');
    if (!r) return;
    const i = { id: uid(), titulo: r.titulo, tema: r.tema, creada: Date.now() };
    await put('inv', i);
    location.hash = '#/inv/' + i.id;
  },
  async agregarEnlace(d) {
    const r = await preguntar('Agregar enlace de video', [
      { name: 'url', label: 'Enlace', type: 'url', required: true },
      { name: 'titulo', label: 'Título', ayuda: 'Opcional. En YouTube se completa solo.' }
    ], 'Agregar');
    if (!r) return;
    const url = extraerUrl(r.url) || r.url;
    app.querySelector('main').insertAdjacentHTML('afterbegin', '<p class="aviso" role="status">Guardando…</p>');
    const { v, dup } = await crearVideo(d.id, url, r.titulo);
    if (dup) aviso('Ya estaba guardado', '<p>Ese enlace ya estaba en esta investigación.</p>');
    videoActual = ''; location.hash = '#/video/' + v.id;
  },
  async instalar() {
    if (promptInstalacion) {
      const p = promptInstalacion; promptInstalacion = null;
      p.prompt();
      try { await p.userChoice; } catch (e) { /* nada */ }
    } else diagnosticoInstalacion();
  },
  diagnostico() { diagnosticoInstalacion(); },
  tab(d) { tabActual = d.t; route(); },
  abrirDesde(d) { videoActual = ''; tabActual = d.t; },
  menuGeneral() {
    hoja('Opciones', [
      { texto: '💾 Guardar copia de todo (exportar)', fn: exportar },
      { texto: '📂 Cargar una copia (importar)', fn: () => $('#fileImp').click() },
      ...(esInstalada() ? [] : [{ texto: '📲 Instalar app', fn: () => acciones.instalar() }, { texto: '🔧 ¿Por qué no se instala?', fn: diagnosticoInstalacion }]),
      { texto: 'ℹ️ Cómo guardar videos desde otras apps', fn: () => aviso('Cómo guardar videos', '<p>Instalá esta app (menú del navegador → Instalar app). Después, en YouTube u otra red, tocá <strong>Compartir</strong> y elegí <strong>Investigación</strong> en la lista de apps. Vas a poder elegir en qué investigación guardarlo.</p><p>Tus datos quedan solo en este teléfono. Hacé copias de vez en cuando.</p>') }
    ]);
  },
  menuInv() {
    const id = location.hash.split('/')[2];
    hoja('Esta investigación', [
      { texto: '✏️ Cambiar título y tema', fn: async () => {
        const inv = await get('inv', id);
        const r = await preguntar('Editar investigación', [{ name: 'titulo', label: 'Título', value: inv.titulo, required: true }, { name: 'tema', label: 'Tema', value: inv.tema, type: 'textarea' }]);
        if (r) { inv.titulo = r.titulo; inv.tema = r.tema; await put('inv', inv); route(); }
      } },
      { texto: '🗑️ Eliminar investigación', cls: 'peligro', fn: async () => {
        if (!confirm('¿Eliminar esta investigación con todos sus videos, notas y capturas? No se puede deshacer.')) return;
        for (const v of await porIndice('videos', 'inv', id)) await borrarVideo(v.id);
        await del('inv', id);
        location.hash = '#/';
      } }
    ]);
  },
  menuVideo() {
    const id = location.hash.split('/')[2];
    hoja('Este video', [
      { texto: '✏️ Cambiar título', fn: async () => {
        const v = await get('videos', id);
        const r = await preguntar('Título del video', [{ name: 'titulo', label: 'Título', value: v.titulo, required: true }]);
        if (r) { v.titulo = r.titulo; await put('videos', v); route(); }
      } },
      { texto: '🗑️ Eliminar video', cls: 'peligro', fn: async () => {
        const v = await get('videos', id);
        if (!confirm('¿Eliminar este video con sus notas y capturas? No se puede deshacer.')) return;
        await borrarVideo(id);
        location.hash = '#/inv/' + v.invId;
      } }
    ]);
  },
  async verCaptura(d) {
    const c = await get('capturas', d.id); if (!c) return;
    const u = URL.createObjectURL(c.blob);
    const dl = $('#dlg');
    dl.innerHTML = `<img class="grande" src="${u}" alt="Captura"><div class="fila"><button class="btn peligro" data-del>Eliminar</button><button class="btn primario" data-c>Cerrar</button></div>`;
    dl.onclose = () => URL.revokeObjectURL(u); dl.oncancel = null;
    dl.querySelector('[data-c]').onclick = () => dl.close();
    dl.querySelector('[data-del]').onclick = async () => { if (confirm('¿Eliminar esta captura?')) { await del('capturas', c.id); dl.close(); route(); } };
    dl.showModal();
  },
  elegirInv(d) { terminarCompartido(d.id); },
  async elegirInvNueva() {
    const r = await preguntar('Nueva investigación', [{ name: 'titulo', label: 'Título', required: true }, { name: 'tema', label: 'Tema', type: 'textarea' }], 'Crear y guardar acá');
    if (!r) return;
    const i = { id: uid(), titulo: r.titulo, tema: r.tema, creada: Date.now() };
    await put('inv', i);
    terminarCompartido(i.id);
  },
  async elegirVideo(d) {
    const archivos = await leerArchivosCompartidos();
    await guardarCapturas(d.id, compartido.invId, archivos);
    await caches.delete('share-tmp');
    compartido = null; videoActual = ''; tabActual = 'capturas';
    location.hash = '#/video/' + d.id;
  }
};
async function borrarVideo(id) {
  for (const e of await porIndice('entradas', 'video', id)) await del('entradas', e.id);
  for (const c of await porIndice('capturas', 'video', id)) await del('capturas', c.id);
  await del('videos', id);
}

app.addEventListener('click', e => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const f = acciones[b.dataset.a];
  if (f) f(b.dataset, e);
});
app.addEventListener('submit', async e => {
  const f = e.target.closest('[data-f="entrada"]');
  if (!f) return;
  e.preventDefault();
  const texto = f.elements.texto.value.trim();
  if (!texto) return;
  const tipo = tabActual, vid = videoActual;
  const postura = tipo === 'afirmacion' ? f.elements.postura.value : '';
  const v = await get('videos', vid);
  const reg = { id: uid(), videoId: v.id, invId: v.invId, tipo, texto, fecha: Date.now() };
  if (postura) reg.postura = postura;
  await put('entradas', reg);
  route();
});
app.addEventListener('change', async e => {
  if (e.target.id !== 'fileCap') return;
  const v = await get('videos', videoActual);
  const archivos = [...e.target.files].map(f => ({ blob: f, nombre: f.name }));
  await guardarCapturas(v.id, v.invId, archivos);
  route();
});

/* ---------- Copia de seguridad ---------- */
async function exportar() {
  const caps = await all('capturas');
  const data = {
    app: 'investigacion-videos', version: 1, fecha: Date.now(),
    inv: await all('inv'), videos: await all('videos'), entradas: await all('entradas'),
    capturas: await Promise.all(caps.map(async c => ({ ...c, blob: await blobADataURL(c.blob) })))
  };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'investigacion-videos-' + new Date().toISOString().slice(0, 10) + '.json';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
$('#fileImp').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== 'investigacion-videos') throw new Error('formato');
    for (const i of d.inv || []) await put('inv', i);
    for (const v of d.videos || []) await put('videos', v);
    for (const x of d.entradas || []) await put('entradas', x);
    for (const c of d.capturas || []) { c.blob = await (await fetch(c.blob)).blob(); await put('capturas', c); }
    aviso('Copia cargada', `<p>Se cargaron ${(d.inv || []).length} investigaciones y ${(d.videos || []).length} videos. Lo que ya tenías sigue ahí.</p>`);
    route();
  } catch (err) {
    aviso('No se pudo cargar', '<p>Ese archivo no parece una copia de esta app.</p>');
  }
});

/* ---------- Rutas ---------- */
function route() {
  const [a, b] = location.hash.replace(/^#\/?/, '').split('/');
  const p = a === 'inv' && b ? pantallaInv(b)
    : a === 'video' && b ? pantallaVideo(b)
    : a === 'buscar' && b ? pantallaBuscar(b)
    : a === 'compartido' ? pantallaCompartido()
    : pantallaInicio();
  p.catch(err => { app.innerHTML = `<main><p class="vacio">Ocurrió un error: ${esc(err && err.message)}</p></main>`; });
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

(async function iniciar() {
  try { db = await abrirDB(); } catch (e) { app.innerHTML = '<main><p class="vacio">Este navegador no permite guardar datos locales.</p></main>'; return; }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (new URLSearchParams(location.search).has('compartido')) {
    history.replaceState(null, '', location.pathname + '#/compartido');
  }
  route();
})();
