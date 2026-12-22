/* unzip.js — open a ZIP in the browser (DecompressionStream, no outside script). Used by /contents/ (images) and /clia/ (PDP HTML), 2026-12-22.
   CliaUnzip(file, /\.(png|jpe?g|webp)$/i) → [File, …] — only the names that match */
(function (root) {
  const TYPE = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', html: 'text/html', htm: 'text/html' };
  root.CliaUnzip = async function (file, re) {
    const buf = new Uint8Array(await file.arrayBuffer()), dv = new DataView(buf.buffer), out = [];
    let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return out;
    let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true);
    for (let i = 0; i < n && dv.getUint32(p, true) === 0x02014b50; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      if (name.endsWith('/') || /__MACOSX|(^|\/)\./.test(name) || !re.test(name)) continue;
      const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), data = buf.subarray(start, start + csize);
      let blob;
      if (method === 0) blob = new Blob([data]);
      else if (method === 8 && 'DecompressionStream' in root) blob = await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      else continue;
      out.push(new File([blob], name.split('/').pop(), { type: TYPE[name.split('.').pop().toLowerCase()] || '' }));
    }
    return out;
  };
})(window);
