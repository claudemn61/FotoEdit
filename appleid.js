// iPhone-Fotos tragen in der Apple-MakerNote eine „PhotoIdentifier“-UUID (Tag 0x002B).
// Fotos am Mac erkennt daran ein Bild wieder, das schon in der Mediathek ist, und übernimmt
// dessen alten Dateinamen (IMG_1234). Für die Kopie wird die UUID durch eine neue ersetzt –
// gleiche Länge, sonst bleibt jedes Byte gleich. Die ContentIdentifier (Live-Photo-Paar) bleibt.

const SCAN = 1024 * 1024; // MakerNote liegt bei iPhone-JPEG/HEIC am Dateianfang
const SIG = [0x41, 0x70, 0x70, 0x6c, 0x65, 0x20, 0x69, 0x4f, 0x53, 0x00]; // "Apple iOS\0"
const UUID_RE = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;

function find(u8, sig, from = 0) {
  outer: for (let i = from; i <= u8.length - sig.length; i++) {
    for (let j = 0; j < sig.length; j++) if (u8[i + j] !== sig[j]) continue outer;
    return i;
  }
  return -1;
}

// Liefert die Position der 36 UUID-Zeichen im Puffer oder -1.
export function locatePhotoId(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  for (let mn = find(u8, SIG); mn >= 0; mn = find(u8, SIG, mn + 1)) {
    if (mn + 16 > u8.length) break;
    const bo = String.fromCharCode(u8[mn + 12], u8[mn + 13]);
    if (bo !== 'MM' && bo !== 'II') continue;
    const le = bo === 'II';
    const ifd = mn + 14; // Offsets in der Apple-MakerNote zählen ab ihrem Anfang
    if (ifd + 2 > u8.length) continue;
    const n = dv.getUint16(ifd, le);
    for (let k = 0; k < n; k++) {
      const e = ifd + 2 + k * 12;
      if (e + 12 > u8.length) break;
      if (dv.getUint16(e, le) !== 0x002b || dv.getUint16(e + 2, le) !== 2) continue;
      const count = dv.getUint32(e + 4, le);
      if (count < 36) break;
      const pos = mn + dv.getUint32(e + 8, le);
      if (pos + 36 > u8.length) break;
      const s = String.fromCharCode(...u8.subarray(pos, pos + 36));
      return UUID_RE.test(s) ? pos : -1;
    }
  }
  return -1;
}

function newUuid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().toUpperCase();
  const h = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`.toUpperCase();
}

// Gibt eine Datei mit neuem Namen zurück; bei iPhone-Fotos mit erneuerter PhotoIdentifier.
export async function freshCopy(file, name, type) {
  const opts = { type, lastModified: file.lastModified };
  try {
    const head = new Uint8Array(await file.slice(0, SCAN).arrayBuffer());
    const pos = locatePhotoId(head);
    if (pos >= 0) {
      const start = head.slice(0, pos + 36); // nur den kleinen Anfang im Speicher halten
      start.set(new TextEncoder().encode(newUuid()), pos);
      return new File([start, file.slice(pos + 36)], name, opts);
    }
  } catch {}
  return new File([file], name, opts);
}
