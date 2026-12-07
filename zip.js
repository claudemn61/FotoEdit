// FotoEdit – einfaches ZIP ohne Kompression (Fotos/Videos sind schon komprimiert).
// Die Dateien selbst werden nicht kopiert, sondern als Blob-Teile eingehängt.

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

async function crc32(blob, onBytes) {
  let c = 0xFFFFFFFF;
  const CH = 8 * 1024 * 1024;
  for (let off = 0; off < blob.size; off += CH) {
    const b = new Uint8Array(await blob.slice(off, off + CH).arrayBuffer());
    for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8);
    onBytes && onBytes(b.length);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function dos(d) {
  const y = Math.max(1980, d.y);
  return { time: (d.h << 11) | (d.mi << 5) | (d.s >> 1), date: ((y - 1980) << 9) | (d.mo << 5) | d.d };
}

export const ZIP_LIMIT = 0xFFFFFFFF - 1e7;

/** entries: [{ name, file, date:{y,mo,d,h,mi,s} }] → Blob */
export async function makeZip(entries, onProgress) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0, done = 0;
  const total = entries.reduce((s, e) => s + e.file.size, 0);
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = await crc32(e.file, n => { done += n; onProgress && onProgress(done, total); });
    const { time, date } = dos(e.date);
    const size = e.file.size;
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, time, true); lh.setUint16(12, date, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, e.file);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, time, true);
    ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true);
    ch.setUint32(24, size, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + size;
  }
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
