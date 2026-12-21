'use strict';
const VERSION = 'iv-v2';
const SHELL = ['./', 'index.html', 'app.js', 'puente.js', 'exportar.js', 'lib/jspdf.umd.min.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const SHARE_CACHE = 'share-tmp';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== SHARE_CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function recibirCompartido(request) {
  try {
    const fd = await request.formData();
    const c = await caches.open(SHARE_CACHE);
    const claves = await c.keys();
    await Promise.all(claves.map(k => c.delete(k)));
    const files = fd.getAll('capturas').filter(f => f && typeof f === 'object' && 'size' in f);
    const datos = {
      title: String(fd.get('title') || ''),
      text: String(fd.get('text') || ''),
      url: String(fd.get('url') || ''),
      nfiles: files.length
    };
    await c.put(new Request(new URL('__share/data', self.registration.scope).href), new Response(JSON.stringify(datos), { headers: { 'Content-Type': 'application/json' } }));
    for (let i = 0; i < files.length; i++) {
      await c.put(
        new Request(new URL('__share/file-' + i, self.registration.scope).href),
        new Response(files[i], { headers: { 'Content-Type': files[i].type || 'image/png', 'X-Name': encodeURIComponent(files[i].name || ('captura-' + i)) } })
      );
    }
  } catch (err) { /* si falla, igual abrimos la app */ }
  return Response.redirect(new URL('./?compartido=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.pathname.endsWith('/compartir')) {
    e.respondWith(recibirCompartido(req));
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  // Red primero (para recibir actualizaciones), caché si no hay conexión
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) {
        const copia = res.clone();
        caches.open(VERSION).then(c => c.put(req, copia));
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./')))
  );
});
