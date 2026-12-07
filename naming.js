// FotoEdit – neue Dateinamen nach dem Schema JJMMTT-Anlass-Nummer.Endung

const p2 = n => String(n).padStart(2, '0');

export const yymmdd = d => p2(d.y % 100) + p2(d.mo) + p2(d.d);
export const sortKey = d => d ? `${d.y}${p2(d.mo)}${p2(d.d)}${p2(d.h)}${p2(d.mi)}${p2(d.s)}` : '99999999999999';

export function cleanAnlass(s) {
  return String(s || '').replace(/[\/\\:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
}

export function splitName(n) {
  const i = n.lastIndexOf('.');
  return i > 0 ? [n.slice(0, i), n.slice(i + 1)] : [n, ''];
}

const coll = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/**
 * items: [{ name, date: {y,mo,d,h,mi,s,src} }]
 * o: { anlass, start, dateMode: 'trip'|'photo', tripDate: 'JJMMTT', order: 'time'|'name', pad: 0|3, lowerExt }
 * Dateien mit gleichem Namen ohne Endung (RAW+JPEG, Live Photo HEIC+MOV) erhalten dieselbe Nummer.
 */
export function buildPlan(items, o) {
  const anlass = cleanAnlass(o.anlass);
  const start = Number.isFinite(+o.start) && +o.start >= 0 ? Math.floor(+o.start) : 1;

  const groups = new Map();
  items.forEach((it, idx) => {
    const [base, ext] = splitName(it.name);
    const key = base.toLowerCase();
    if (!groups.has(key)) groups.set(key, { base, members: [] });
    groups.get(key).members.push({ idx, ext, it });
  });

  const list = [...groups.values()];
  for (const g of list) {
    const withMeta = g.members.filter(m => m.it.date && m.it.date.src !== 'file');
    const pool = withMeta.length ? withMeta : g.members;
    g.date = pool.map(m => m.it.date).filter(Boolean).sort((a, b) => sortKey(a).localeCompare(sortKey(b)))[0] || null;
    g.members.sort((a, b) => coll.compare(a.ext, b.ext));
  }
  list.sort((a, b) => o.order === 'name'
    ? coll.compare(a.base, b.base)
    : sortKey(a.date).localeCompare(sortKey(b.date)) || coll.compare(a.base, b.base));

  const rows = [];
  list.forEach((g, i) => {
    const num = start + i;
    const numStr = o.pad ? String(num).padStart(o.pad, '0') : String(num);
    const prefix = o.dateMode === 'photo' ? (g.date ? yymmdd(g.date) : '000000') : (o.tripDate || '000000');
    const stem = [prefix, anlass, numStr].filter(Boolean).join('-');
    const seen = new Map();
    for (const m of g.members) {
      const ext = o.lowerExt ? m.ext.toLowerCase() : m.ext;
      const k = ext.toLowerCase();
      const dup = seen.get(k) || 0;
      seen.set(k, dup + 1);
      const suffix = dup ? '-' + String.fromCharCode(97 + dup) : '';
      rows.push({ idx: m.idx, oldName: m.it.name, newName: stem + suffix + (ext ? '.' + ext : ''),
                  num, date: m.it.date, groupSize: g.members.length });
    }
  });
  return { rows, groups: list.length, first: start, last: start + list.length - 1,
           firstDate: list.length ? list.map(g => g.date).filter(Boolean).sort((a, b) => sortKey(a).localeCompare(sortKey(b)))[0] || null : null };
}
