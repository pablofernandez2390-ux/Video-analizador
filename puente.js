'use strict';
/* Puente con Android (APK). En el navegador común todo esto queda desactivado y la app
   sigue funcionando como página: Nativo.es === false. */

const Nativo = (() => {
  const cap = window.Capacitor;
  const es = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
  const plug = nombre => (es && cap.Plugins && cap.Plugins[nombre]) || null;
  return { es, plug };
})();

const aBase64 = bytes => {
  let s = '';
  const t = 0x8000;
  for (let i = 0; i < bytes.length; i += t) s += String.fromCharCode.apply(null, bytes.subarray(i, i + t));
  return btoa(s);
};

/* Entrega un archivo al usuario:
   - en el APK: lo guarda en la caché y abre el menú Compartir de Android (Drive, WhatsApp, Guardar…);
   - en el navegador: lo descarga. */
async function entregarArchivo(nombre, blob) {
  const FS = Nativo.plug('Filesystem');
  const SH = Nativo.plug('Share');
  if (FS && SH) {
    const datos = aBase64(new Uint8Array(await blob.arrayBuffer()));
    const r = await FS.writeFile({ path: nombre, data: datos, directory: 'CACHE' });
    try {
      await SH.share({ title: nombre, files: [r.uri], dialogTitle: 'Compartir o guardar' });
    } catch (e) {
      // Si el usuario cierra el menú sin elegir nada, Android avisa con un error: no es un fallo real.
      if (!/cancel/i.test(String(e && (e.message || e)))) throw e;
    }
    return 'compartido';
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return 'descargado';
}
