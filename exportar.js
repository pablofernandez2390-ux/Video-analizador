'use strict';
/* Exportar el documento maestro a Word (.docx) y a PDF.
   Recibe un "modelo" ya armado por app.js:
   { titulo, subtitulo, fecha, bloques:[{t:'h'|'p'|'q'|'o'|'img', ...}], fuentes:[{titulo,url}] }  */

const Exportar = (() => {
  const enc = new TextEncoder();
  const xesc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

  /* ---------- ZIP sin compresión (alcanza para un .docx) ---------- */
  const TABLA = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLA[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function zip(archivos) {
    const partes = [], central = [];
    let pos = 0;
    const d = new Date();
    const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dia = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    for (const a of archivos) {
      const nom = enc.encode(a.name), dat = a.data, crc = crc32(dat);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, hora, true); lh.setUint16(12, dia, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, dat.length, true); lh.setUint32(22, dat.length, true); lh.setUint16(26, nom.length, true); lh.setUint16(28, 0, true);
      partes.push(new Uint8Array(lh.buffer), nom, dat);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, hora, true); ch.setUint16(14, dia, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, dat.length, true); ch.setUint32(24, dat.length, true); ch.setUint16(28, nom.length, true);
      ch.setUint32(42, pos, true);
      central.push(new Uint8Array(ch.buffer), nom);
      pos += 30 + nom.length + dat.length;
    }
    let tamC = 0; central.forEach(p => { tamC += p.length; });
    const fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true); fin.setUint16(8, archivos.length, true); fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, tamC, true); fin.setUint32(16, pos, true);
    return new Blob([...partes, ...central, new Uint8Array(fin.buffer)], { type: 'application/zip' });
  }

  /* ---------- Imágenes: se pasan a JPEG y se limita el tamaño ---------- */
  async function imagenJpeg(blob, maxAncho) {
    const bmp = await createImageBitmap(blob);
    const esc = Math.min(1, maxAncho / bmp.width);
    const w = Math.max(1, Math.round(bmp.width * esc)), h = Math.max(1, Math.round(bmp.height * esc));
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d');
    cx.fillStyle = '#fff'; cx.fillRect(0, 0, w, h);
    cx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    const jb = await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88));
    return { bytes: new Uint8Array(await jb.arrayBuffer()), w, h };
  }

  const nombreArchivo = (titulo, ext) => {
    const s = String(titulo || 'documento').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'documento';
    return s + '.' + ext;
  };

  /* ---------- Word (.docx) ---------- */
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  const ESTILOS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-UY"/></w:rPr></w:rPrDefault>
<w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:color w:val="1F3A6E"/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="555555"/><w:sz w:val="22"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="1F3A6E"/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="7FA8FF"/></w:pBdr><w:spacing w:after="60"/><w:ind w:left="567"/></w:pPr><w:rPr><w:i/><w:color w:val="333333"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Fuente"><w:name w:val="Fuente"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="24" w:space="10" w:color="7FA8FF"/></w:pBdr><w:spacing w:after="200"/><w:ind w:left="567"/></w:pPr><w:rPr><w:color w:val="666666"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Opinion"><w:name w:val="Mi opinion"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="60" w:after="40"/></w:pPr><w:rPr><w:b/><w:color w:val="1F3A6E"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Pie"><w:name w:val="Pie de imagen"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="220"/><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:color w:val="555555"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
</w:styles>`;

  async function crearDocx(m) {
    const rels = [];   // {id, tipo, destino, externo}
    const archivos = [];
    let nId = 1, nImg = 0;
    const nuevoRel = (tipo, destino, externo) => { const id = 'rId' + (++nId); rels.push({ id, tipo, destino, externo }); return id; };
    const run = (t, extra) => `<w:r>${extra ? `<w:rPr>${extra}</w:rPr>` : ''}<w:t xml:space="preserve">${xesc(t)}</w:t></w:r>`;
    const parrafo = (estilo, contenido, pPr) => `<w:p><w:pPr>${estilo ? `<w:pStyle w:val="${estilo}"/>` : ''}${pPr || ''}</w:pPr>${contenido}</w:p>`;
    const enlace = (texto, url) => `<w:hyperlink r:id="${nuevoRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink', url, true)}" w:history="1"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t xml:space="preserve">${xesc(texto)}</w:t></w:r></w:hyperlink>`;
    const lineas = t => String(t || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);

    let cuerpo = parrafo('Title', run(m.titulo));
    cuerpo += parrafo('Subtitle', run(m.subtitulo || '') + (m.fecha ? run((m.subtitulo ? ' · ' : '') + m.fecha) : ''));

    for (const b of m.bloques) {
      if (b.t === 'h') cuerpo += parrafo('Heading1', run(b.texto));
      else if (b.t === 'p') lineas(b.texto).forEach(l => { cuerpo += parrafo('', run(l)); });
      else if (b.t === 'q') {
        const ls = lineas(b.texto);
        ls.forEach((l, i) => { cuerpo += parrafo('Quote', run(l), i === ls.length - 1 && !b.etiqueta ? '<w:spacing w:after="200"/>' : ''); });
        if (b.etiqueta) cuerpo += parrafo('Fuente', run(b.etiqueta));
      } else if (b.t === 'o') {
        cuerpo += parrafo('Opinion', run(b.etiqueta));
        lineas(b.texto).forEach(l => { cuerpo += parrafo('', run(l)); });
      } else if (b.t === 'img') {
        const im = await imagenJpeg(b.blob, 1400);
        nImg++;
        const ruta = 'media/imagen' + nImg + '.jpg';
        archivos.push({ name: 'word/' + ruta, data: im.bytes });
        const rid = nuevoRel('http://schemas.openxmlformats.org/officeDocument/2006/relationships/image', ruta, false);
        // Tamaño en EMU: hasta 15,5 cm de ancho y 12 cm de alto
        const k = Math.min(15.5 * 360000 / im.w, 12 * 360000 / im.h);
        const cx = Math.round(im.w * k), cy = Math.round(im.h * k);
        const dib = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${nImg}" name="Imagen ${nImg}" descr="${xesc(b.pie || 'Captura')}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${nImg}" name="imagen${nImg}.jpg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
        cuerpo += parrafo('', dib, '<w:keepNext/><w:spacing w:after="60"/><w:jc w:val="center"/>');
        if (b.pie) {
          let c = run(b.pie);
          if (b.enlace) c += run(' · ') + enlace(b.enlace, b.enlace);
          cuerpo += parrafo('Pie', c);
        } else cuerpo += parrafo('', '', '<w:spacing w:after="120"/>');
      }
    }
    if (m.fuentes && m.fuentes.length) {
      cuerpo += parrafo('Heading1', run('Fuentes consultadas'));
      m.fuentes.forEach((f, i) => { cuerpo += parrafo('', run('[' + (i + 1) + '] ' + f.titulo + (f.url ? ' — ' : '')) + (f.url ? enlace(f.url, f.url) : '')); });
    }

    const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${NS}><w:body>${cuerpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels.map(r => `<Relationship Id="${r.id}" Type="${r.tipo}" Target="${xesc(r.destino)}"${r.externo ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
    const ahora = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const tipos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
    const raiz = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
    const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xesc(m.titulo)}</dc:title><dc:creator>Investigación por videos</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${ahora}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${ahora}</dcterms:modified></cp:coreProperties>`;

    const todos = [
      { name: '[Content_Types].xml', data: enc.encode(tipos) },
      { name: '_rels/.rels', data: enc.encode(raiz) },
      { name: 'docProps/core.xml', data: enc.encode(core) },
      { name: 'word/document.xml', data: enc.encode(doc) },
      { name: 'word/styles.xml', data: enc.encode(ESTILOS) },
      { name: 'word/_rels/document.xml.rels', data: enc.encode(relsXml) },
      ...archivos
    ];
    const blob = zip(todos);
    return new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  }

  /* ---------- PDF (jsPDF) ---------- */
  const CP1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
  function limpiarPdf(s) {
    // Las tipografías estándar del PDF solo cubren el alfabeto latino: los emojis se quitan y lo demás se cambia por "?"
    let o = '';
    for (const ch of String(s == null ? '' : s)) {
      const c = ch.codePointAt(0);
      if (c === 9) o += '  ';
      else if (c === 10) o += '\n';
      else if (c < 32 || c === 127) continue;
      else if (c <= 255 || CP1252.includes(ch)) o += ch;
      else if (c === 0x2192) o += '->';
      else if (/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200D\u20E3\uFE0E\uFE0F]/u.test(ch)) continue;
      else o += '?';
    }
    return o;
  }

  /* La biblioteca de PDF pesa unos 400 KB: se carga recién cuando se pide un PDF */
  function cargarJsPdf() {
    if (window.jspdf) return Promise.resolve();
    return new Promise((ok, mal) => {
      const s = document.createElement('script');
      s.src = 'lib/jspdf.umd.min.js';
      s.onload = () => ok();
      s.onerror = () => mal(new Error('No se pudo cargar la biblioteca de PDF.'));
      document.head.appendChild(s);
    });
  }

  async function crearPdf(m) {
    await cargarJsPdf();
    const J = window.jspdf && window.jspdf.jsPDF;
    if (!J) throw new Error('Falta la biblioteca de PDF.');
    const pdf = new J({ unit: 'mm', format: 'a4', compress: true });
    const MARGEN = 20, ANCHO = 170, PIE = 277;
    let y = MARGEN;

    const envolver = (texto, maxW) => {
      const out = [];
      for (const par of limpiarPdf(texto).split('\n')) {
        if (!par.trim()) continue;
        let linea = '';
        for (const pal of par.split(/\s+/)) {
          if (!pal) continue;
          let p = pal;
          while (pdf.getTextWidth(p) > maxW) {   // palabra más larga que la línea (enlaces)
            let n = p.length;
            while (n > 1 && pdf.getTextWidth(p.slice(0, n)) > maxW) n--;
            if (linea) { out.push(linea); linea = ''; }
            out.push(p.slice(0, n)); p = p.slice(n);
          }
          const prueba = linea ? linea + ' ' + p : p;
          if (pdf.getTextWidth(prueba) <= maxW) linea = prueba;
          else { out.push(linea); linea = p; }
        }
        if (linea) out.push(linea);
      }
      return out;
    };
    const hoja = () => { pdf.addPage(); y = MARGEN; };
    const escribir = (texto, o) => {
      o = Object.assign({ size: 11, estilo: 'normal', color: [20, 20, 20], sangria: 0, despues: 3, barra: false, url: '' }, o || {});
      pdf.setFont('helvetica', o.estilo); pdf.setFontSize(o.size);
      const lh = o.size * 0.3528 * 1.38;
      const ls = envolver(texto, ANCHO - o.sangria - (o.barra ? 4 : 0));
      for (const l of ls) {
        if (y + lh > PIE) hoja();
        y += lh;
        pdf.setTextColor(...o.color);
        const x = MARGEN + o.sangria + (o.barra ? 4 : 0);
        if (o.url) pdf.textWithLink(l, x, y, { url: o.url }); else pdf.text(l, x, y);
        if (o.barra) { pdf.setFillColor(127, 168, 255); pdf.rect(MARGEN + o.sangria, y - lh + 1.2, 1, lh, 'F'); }
      }
      if (ls.length) y += o.despues;
    };

    escribir(m.titulo, { size: 22, estilo: 'bold', color: [31, 58, 110], despues: 2 });
    escribir((m.subtitulo || '') + (m.fecha ? (m.subtitulo ? ' · ' : '') + m.fecha : ''), { size: 10, color: [85, 85, 85], despues: 6 });

    let titPend = null;   // un título nunca queda solo al pie de una página: espera a ver qué sigue
    const soltarTitulo = necesita => {
      if (titPend === null) return;
      if (y + 12 + necesita > PIE) hoja();
      y += 4;
      escribir(titPend, { size: 15, estilo: 'bold', color: [31, 58, 110], despues: 2 });
      titPend = null;
    };
    for (const b of m.bloques) {
      if (b.t === 'h') {
        soltarTitulo(0);
        titPend = b.texto;
        continue;
      }
      if (b.t === 'img') {
        const im0 = await imagenJpeg(b.blob, 1400);
        b._im = im0;
        soltarTitulo(Math.min(105, im0.h * Math.min(150 / im0.w, 105 / im0.h)) + 14);
      } else soltarTitulo(14);
      if (b.t === 'p') {
        String(b.texto || '').split(/\r?\n/).filter(s => s.trim()).forEach(l => escribir(l, { despues: 2.5 }));
        y += 1.5;
      } else if (b.t === 'q') {
        String(b.texto || '').split(/\r?\n/).filter(s => s.trim()).forEach(l => escribir(l, { estilo: 'italic', color: [51, 51, 51], sangria: 4, barra: true, despues: 1.5 }));
        if (b.etiqueta) escribir(b.etiqueta, { size: 9, color: [102, 102, 102], sangria: 4, barra: true, despues: 0 });
        y += 4;
      } else if (b.t === 'o') {
        if (y + 14 > PIE) hoja();
        escribir(b.etiqueta, { size: 10, estilo: 'bold', color: [31, 58, 110], despues: 0.8 });
        String(b.texto || '').split(/\r?\n/).filter(s => s.trim()).forEach(l => escribir(l, { despues: 2 }));
        y += 2;
      } else if (b.t === 'img') {
        const im = b._im;
        const k = Math.min(150 / im.w, 105 / im.h);
        const w = im.w * k, h = im.h * k;
        if (y + h + 14 > PIE) hoja();
        const x = MARGEN + (ANCHO - w) / 2;
        pdf.addImage('data:image/jpeg;base64,' + aBase64(im.bytes), 'JPEG', x, y, w, h, undefined, 'FAST');
        y += h + 1;
        if (b.pie) {
          const ls = envolver(b.pie, ANCHO);
          pdf.setFont('helvetica', 'italic'); pdf.setFontSize(9); pdf.setTextColor(85, 85, 85);
          for (const l of ls) { if (y + 4 > PIE) hoja(); y += 4; pdf.text(l, MARGEN + ANCHO / 2, y, { align: 'center' }); }
        }
        y += 6;
      }
    }
    soltarTitulo(0);
    if (m.fuentes && m.fuentes.length) {
      if (y + 24 > PIE) hoja();
      y += 4;
      escribir('Fuentes consultadas', { size: 15, estilo: 'bold', color: [31, 58, 110], despues: 2 });
      m.fuentes.forEach((f, i) => {
        escribir('[' + (i + 1) + '] ' + f.titulo, { size: 10, despues: 0 });
        if (f.url) escribir(f.url, { size: 9, color: [5, 99, 193], sangria: 5, despues: 2, url: f.url });
      });
    }
    const n = pdf.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      pdf.setPage(i);
      pdf.setFont('helvetica', 'normal'); pdf.setFontSize(9); pdf.setTextColor(120, 120, 120);
      pdf.text('Página ' + i + ' de ' + n, 105, 290, { align: 'center' });
    }
    pdf.setProperties({ title: limpiarPdf(m.titulo) });
    return pdf.output('blob');
  }

  return { crearDocx, crearPdf, nombreArchivo };
})();
