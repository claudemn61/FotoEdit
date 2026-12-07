// FotoEdit – Aufnahmedatum aus Foto- und Videodateien lesen, ohne Bibliotheken.
// Unterstützt: JPEG, HEIC/HEIF/AVIF, TIFF-basierte RAW (DNG, NEF, CR2, ARW, RW2, ORF, PEF …),
// Fuji RAF, MOV/MP4 (Apple-Aufnahmedatum, ©day, mvhd). Sonst: Änderungsdatum der Datei.
// Es werden nur die nötigen Teile der Datei gelesen, nie die ganze Datei.

async function rd(file, off, len) {
  const end = Math.min(file.size, off + len);
  if (!(off >= 0) || off >= end) return null;
  return new DataView(await file.slice(off, end).arrayBuffer());
}

function str(dv, o, n) {
  let s = '';
  for (let i = 0; i < n && o + i < dv.byteLength; i++) s += String.fromCharCode(dv.getUint8(o + i));
  return s;
}

function memReader(dv) {
  return (o, l) => (o >= 0 && o < dv.byteLength)
    ? new DataView(dv.buffer, dv.byteOffset + o, Math.min(l, dv.byteLength - o))
    : null;
}

export function parseDateString(s) {
  const m = /(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):?(\d{2})?/.exec(s || '');
  if (!m || +m[1] < 1800 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1) return null;
  return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) };
}

export function fromJsDate(dt) {
  return { y: dt.getFullYear(), mo: dt.getMonth() + 1, d: dt.getDate(),
           h: dt.getHours(), mi: dt.getMinutes(), s: dt.getSeconds() };
}

// ---------- TIFF / EXIF ----------
async function parseTiff(reader) {
  const h = await reader(0, 8);
  if (!h || h.byteLength < 8) return null;
  const bo = str(h, 0, 2);
  if (bo !== 'II' && bo !== 'MM') return null;
  const le = bo === 'II';
  const u16 = (dv, o) => dv.getUint16(o, le);
  const u32 = (dv, o) => dv.getUint32(o, le);

  async function ifd(off) {
    const c = await reader(off, 2);
    if (!c || c.byteLength < 2) return null;
    const n = u16(c, 0);
    if (n === 0 || n > 2000) return null;
    const dv = await reader(off + 2, n * 12);
    if (!dv) return null;
    const tags = {};
    for (let i = 0; i < n && i * 12 + 12 <= dv.byteLength; i++) {
      const b = i * 12;
      tags[u16(dv, b)] = { type: u16(dv, b + 2), cnt: u32(dv, b + 4), b, dv };
    }
    return tags;
  }
  async function ascii(t) {
    if (!t || t.type !== 2) return null;
    if (t.cnt <= 4) return str(t.dv, t.b + 8, t.cnt);
    const dv = await reader(u32(t.dv, t.b + 8), Math.min(t.cnt, 64));
    return dv ? str(dv, 0, dv.byteLength) : null;
  }

  const ifd0 = await ifd(u32(h, 4));
  if (!ifd0) return null;
  let date = null, tz = null;
  if (ifd0[0x8769]) {
    const ex = await ifd(u32(ifd0[0x8769].dv, ifd0[0x8769].b + 8));
    if (ex) {
      date = parseDateString(await ascii(ex[0x9003])) || parseDateString(await ascii(ex[0x9004]));
      const o = (await ascii(ex[0x9011])) || '';
      if (/^[+-]\d{2}:\d{2}/.test(o)) tz = o.slice(0, 6);
    }
  }
  if (!date) date = parseDateString(await ascii(ifd0[0x0132]));
  return date ? { ...date, tz } : null;
}

// ---------- JPEG ----------
async function jpeg(file, base) {
  let off = base + 2;
  for (let i = 0; i < 100; i++) {
    const h = await rd(file, off, 4);
    if (!h || h.byteLength < 4 || h.getUint8(0) !== 0xFF) return null;
    const mk = h.getUint8(1);
    if (mk === 0xFF) { off += 1; continue; }
    if (mk === 0xD8 || mk === 0x01 || (mk >= 0xD0 && mk <= 0xD7)) { off += 2; continue; }
    if (mk === 0xDA || mk === 0xD9) return null;
    const len = h.getUint16(2);
    if (mk === 0xE1) {
      const id = await rd(file, off + 4, 6);
      if (id && str(id, 0, 6) === 'Exif\0\0') {
        const t = off + 10;
        const r = await parseTiff((o, l) => rd(file, t + o, l));
        if (r) return r;
      }
    }
    off += 2 + len;
  }
  return null;
}

// ---------- ISO-BMFF (HEIC, MOV, MP4) ----------
async function* boxes(read, start, end) {
  let off = start;
  while (off + 8 <= end) {
    const h = await read(off, 16);
    if (!h || h.byteLength < 8) return;
    let size = h.getUint32(0), hl = 8;
    const type = str(h, 4, 4);
    if (size === 1) {
      if (h.byteLength < 16) return;
      size = Number(h.getBigUint64(8)); hl = 16;
    } else if (size === 0) size = end - off;
    if (size < hl) return;
    yield { type, off, size, hl };
    off += size;
  }
}

function readN(dv, p, n) {
  if (n === 0) return 0;
  if (n === 4) return dv.getUint32(p);
  if (n === 8) return Number(dv.getBigUint64(p));
  if (n === 2) return dv.getUint16(p);
  return 0;
}

function exifItemId(dv, c) {
  let p = c.off + c.hl;
  const v = dv.getUint8(p); p += 4;
  p += v === 0 ? 2 : 4;
  const end = c.off + c.size;
  while (p + 12 <= end) {
    const size = dv.getUint32(p);
    if (size < 12) return null;
    if (str(dv, p + 4, 4) === 'infe') {
      const iv = dv.getUint8(p + 8);
      if (iv >= 2) {
        const id = iv === 2 ? dv.getUint16(p + 12) : dv.getUint32(p + 12);
        const tp = p + 12 + (iv === 2 ? 2 : 4) + 2;
        if (str(dv, tp, 4) === 'Exif') return id;
      }
    }
    p += size;
  }
  return null;
}

function ilocOffset(dv, c, wanted) {
  let p = c.off + c.hl;
  const v = dv.getUint8(p); p += 4;
  const b1 = dv.getUint8(p++), b2 = dv.getUint8(p++);
  const os = b1 >> 4, ls = b1 & 15, bs = b2 >> 4, is = (v === 1 || v === 2) ? (b2 & 15) : 0;
  const cnt = v < 2 ? dv.getUint16(p) : dv.getUint32(p);
  p += v < 2 ? 2 : 4;
  for (let i = 0; i < cnt; i++) {
    const id = v < 2 ? dv.getUint16(p) : dv.getUint32(p);
    p += v < 2 ? 2 : 4;
    let cm = 0;
    if (v === 1 || v === 2) { cm = dv.getUint16(p) & 15; p += 2; }
    p += 2; // data_reference_index
    const base = readN(dv, p, bs); p += bs;
    const ec = dv.getUint16(p); p += 2;
    let first = null;
    for (let e = 0; e < ec; e++) {
      p += is;
      const eo = readN(dv, p, os); p += os;
      p += ls;
      if (first === null) first = eo;
    }
    if (id === wanted) return cm === 0 && first !== null ? base + first : null;
  }
  return null;
}

async function heif(file) {
  for await (const b of boxes((o, l) => rd(file, o, l), 0, file.size)) {
    if (b.type !== 'meta') continue;
    if (b.size > 16e6) return null;
    const dv = await rd(file, b.off, b.size);
    if (!dv) return null;
    let id = null, iloc = null;
    for await (const c of boxes(memReader(dv), b.hl + 4, dv.byteLength)) {
      if (c.type === 'iinf') id = exifItemId(dv, c);
      if (c.type === 'iloc') iloc = c;
    }
    if (id === null || !iloc) return null;
    const loc = ilocOffset(dv, iloc, id);
    if (loc === null) return null;
    const hd = await rd(file, loc, 4);
    if (!hd || hd.byteLength < 4) return null;
    const t = loc + 4 + hd.getUint32(0);
    return parseTiff((o, l) => rd(file, t + o, l));
  }
  return null;
}

function tzOf(s) {
  const m = /([+-])(\d{2}):?(\d{2})$/.exec(s || '');
  return m ? `${m[1]}${m[2]}:${m[3]}` : null;
}

async function walkMoov(dv, start, end, out) {
  const read = memReader(dv);
  for await (const c of boxes(read, start, end)) {
    const body = c.off + c.hl, cend = c.off + c.size;
    if (c.type === 'mvhd') {
      const v = dv.getUint8(body);
      const t = v === 1 ? Number(dv.getBigUint64(body + 4)) : dv.getUint32(body + 4);
      if (t > 2082844800) out.mvhd = fromJsDate(new Date((t - 2082844800) * 1000));
    } else if (c.type === 'udta') {
      await walkMoov(dv, body, cend, out);
    } else if (c.type === 'meta') {
      // QuickTime-meta: direkt Kinder; ISO-meta: zuerst 4 Byte Version/Flags
      const s = str(dv, body + 4, 4) === 'hdlr' ? body : body + 4;
      await walkMoov(dv, s, cend, out);
    } else if (c.type === 'keys') {
      let p = body + 4;
      const n = dv.getUint32(p); p += 4;
      out.keys = {};
      for (let i = 1; i <= n && p + 8 <= cend; i++) {
        const size = dv.getUint32(p);
        if (size < 8) break;
        out.keys[i] = str(dv, p + 8, size - 8);
        p += size;
      }
    } else if (c.type === 'ilst') {
      out.ilst = c;
    } else if (c.type === '©day') {
      const n = dv.getUint16(body);
      out.day = str(dv, body + 4, n);
    }
  }
}

async function video(file) {
  for await (const b of boxes((o, l) => rd(file, o, l), 0, file.size)) {
    if (b.type !== 'moov') continue;
    if (b.size > 64e6) return null;
    const dv = await rd(file, b.off, b.size);
    if (!dv) return null;
    const out = {};
    await walkMoov(dv, b.hl, dv.byteLength, out);
    if (out.keys && out.ilst) {
      const kIdx = Object.keys(out.keys).find(k => out.keys[k] === 'com.apple.quicktime.creationdate');
      if (kIdx) {
        for await (const it of boxes(memReader(dv), out.ilst.off + out.ilst.hl, out.ilst.off + out.ilst.size)) {
          if (dv.getUint32(it.off + 4) !== +kIdx) continue;
          for await (const d of boxes(memReader(dv), it.off + 8, it.off + it.size)) {
            if (d.type !== 'data') continue;
            const s = str(dv, d.off + 16, d.size - 16);
            const r = parseDateString(s);
            if (r) return { ...r, tz: tzOf(s) };
          }
        }
      }
    }
    if (out.day) { const r = parseDateString(out.day); if (r) return { ...r, tz: tzOf(out.day) }; }
    if (out.mvhd) return { ...out.mvhd, tz: null };
    return null;
  }
  return null;
}

// ---------- Einstieg ----------
const HEIF_BRANDS = /^(heic|heix|heim|heis|hevc|hevx|mif1|msf1|avif|avis)/;

export async function readCaptureDate(file) {
  try {
    const h = await rd(file, 0, 16);
    if (h && h.byteLength >= 12) {
      let r = null;
      if (h.getUint8(0) === 0xFF && h.getUint8(1) === 0xD8) r = await jpeg(file, 0);
      else if (/^(II|MM)/.test(str(h, 0, 2))) r = await parseTiff((o, l) => rd(file, o, l));
      else if (str(h, 0, 15) === 'FUJIFILMCCD-RAW') {
        const p = await rd(file, 84, 4);
        if (p) r = await jpeg(file, p.getUint32(0));
      } else if (str(h, 4, 4) === 'ftyp') {
        r = HEIF_BRANDS.test(str(h, 8, 4)) ? await heif(file) : await video(file);
      }
      if (r) return { ...r, src: 'meta' };
    }
  } catch (e) { /* defekte Datei: Dateidatum nehmen */ }
  return { ...fromJsDate(new Date(file.lastModified || Date.now())), tz: null, src: 'file' };
}
