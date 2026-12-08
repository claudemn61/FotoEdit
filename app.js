// FotoEdit – Fotos von der SD-Karte als umbenannte Kopien auf die SSD sichern.
import { readCaptureDate } from './exif.js';
import { buildPlan, cleanAnlass, splitName } from './naming.js';
import { makeZip, ZIP_LIMIT } from './zip.js';
import { freshCopy } from './appleid.js';

const APP_VERSION = '1.3.0'; // zusammen mit VERSION in sw.js erhöhen

const $ = s => document.querySelector(s);
const p2 = n => String(n).padStart(2, '0');
const fmtDate = d => d ? `${p2(d.d)}.${p2(d.mo)}.${d.y} ${p2(d.h)}:${p2(d.mi)}` : '–';
const isoDay = d => d ? `${d.y}-${p2(d.mo)}-${p2(d.d)}` : '';
const isoToYymmdd = s => /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(2, 4) + s.slice(5, 7) + s.slice(8, 10) : '';
const fmtSize = b => b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(b / 1e6)) + ' MB';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', heic: 'image/heic', heif: 'image/heif', png: 'image/png',
  mov: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/mp4', dng: 'image/x-adobe-dng', avif: 'image/avif' };

// ---------- Speicher ----------
const load = (k, def) => { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
let trips = load('fe_reisen', {});   // { "Oman": { trip: "2025-11-21", next: 502 } }
const prefs = load('fe_prefs', { dateMode: 'trip', order: 'time', pad: 0, lowerExt: false, batch: 50 });

// ---------- Zustand ----------
let items = [];          // { file, name, date }
let plan = null;
let tripTouched = false;
let savedBatches = new Set();

// ---------- Einstellungen ----------
function readOpts() {
  return {
    anlass: $('#anlass').value,
    start: parseInt($('#start').value, 10),
    dateMode: document.querySelector('input[name=dateMode]:checked').value,
    tripDate: isoToYymmdd($('#tripDate').value),
    order: document.querySelector('input[name=order]:checked').value,
    pad: +document.querySelector('input[name=pad]:checked').value,
    lowerExt: $('#lowerExt').checked,
  };
}
function applyPrefs() {
  for (const k of ['dateMode', 'order', 'pad']) {
    const el = document.querySelector(`input[name=${k}][value="${prefs[k]}"]`);
    if (el) el.checked = true;
  }
  $('#lowerExt').checked = !!prefs.lowerExt;
  $('#batch').value = String(prefs.batch);
  if (!$('#batch').value) $('#batch').value = '50';
}
function storePrefs() {
  const o = readOpts();
  save('fe_prefs', { dateMode: o.dateMode, order: o.order, pad: o.pad, lowerExt: o.lowerExt, batch: +$('#batch').value });
}
function fillTripList() {
  $('#reisen').innerHTML = Object.keys(trips).sort().map(k => `<option value="${esc(k)}">`).join('');
}

// ---------- Dateien einlesen ----------
async function onPick(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  items = files.map(f => ({ file: f, name: f.name, date: null }));
  prepared.clear();
  savedBatches = new Set();
  tripTouched = false;
  $('#status').textContent = `Lese Aufnahmedaten … 0 / ${items.length}`;
  let done = 0, next = 0;
  async function worker() {
    while (next < items.length) {
      const it = items[next++];
      it.date = await readCaptureDate(it.file);
      done++;
      if (done % 5 === 0 || done === items.length) $('#status').textContent = `Lese Aufnahmedaten … ${done} / ${items.length}`;
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  const total = items.reduce((s, i) => s + i.file.size, 0);
  $('#status').textContent = `${items.length} Dateien gewählt (${fmtSize(total)}).`;
  for (const id of ['#settings', '#preview', '#save']) $(id).hidden = false;
  onAnlass();
}

// ---------- Anlass / bekannte Reise ----------
function onAnlass() {
  const key = cleanAnlass($('#anlass').value);
  const t = trips[key];
  if (t) {
    $('#start').value = t.next;
    if (t.trip) { $('#tripDate').value = t.trip; tripTouched = true; }
    $('#known').hidden = false;
    $('#known').textContent = `Bekannte Reise: weiter ab Nr. ${t.next}` + (t.trip ? `, Reisebeginn ${t.trip.split('-').reverse().join('.')}` : '') + '.';
  } else {
    $('#known').hidden = true;
  }
  render();
}

// ---------- Vorschau ----------
function render() {
  if (!items.length) return;
  $('#tripWrap').hidden = document.querySelector('input[name=dateMode]:checked').value !== 'trip';
  let o = readOpts();
  if (!tripTouched || !o.tripDate) {
    const first = buildPlan(items, { ...o, tripDate: '' }).firstDate;
    $('#tripDate').value = isoDay(first);
    o = readOpts();
  }
  plan = buildPlan(items, o);
  const rows = plan.rows;
  const fileDates = rows.filter(r => r.date && r.date.src === 'file').length;
  const pairs = rows.length - plan.groups;
  $('#summary').innerHTML =
    `${rows.length} Dateien → Nummern <b>${plan.first}</b> bis <b>${plan.last}</b>` +
    (pairs ? ` · ${pairs} Dateien teilen ihre Nummer (RAW+JPEG / Live Photo)` : '') +
    (fileDates ? ` · <span class="warn">${fileDates} ohne Aufnahmedatum im Bild (⚠︎ Dateidatum verwendet)</span>` : '');
  $('#example').textContent = rows.length ? `${rows[0].oldName} → ${rows[0].newName}` : '';
  const max = 500;
  $('#table tbody').innerHTML = rows.slice(0, max).map(r =>
    `<tr><td class="old">${esc(r.oldName)}</td><td class="new">${esc(r.newName)}</td>` +
    `<td class="date${r.date && r.date.src === 'file' ? ' warn' : ''}">${fmtDate(r.date)}${r.date && r.date.src === 'file' ? ' ⚠︎' : ''}</td></tr>`
  ).join('') + (rows.length > max ? `<tr><td colspan="3" class="old">… und ${rows.length - max} weitere</td></tr>` : '');
  renderBatches();
  storePrefs();
}

// Ordnerwahl gibt es nur, wo der Browser showDirectoryPicker kann (Chrome/Edge, nicht Safari).
const canDir = typeof window.showDirectoryPicker === 'function';
// Mac (nicht iPad): Das Teilen-Menü hat dort kein „In Dateien sichern“.
const isMac = /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;

function renderBatches() {
  const size = +$('#batch').value;
  const rows = plan.rows;
  const canShare = !!(navigator.canShare && navigator.share);
  prepared.clear(); // Namen könnten sich geändert haben
  $('#dirWrap').hidden = !canDir;
  $('#machint').hidden = canDir || !isMac;
  $('#shareWrap').hidden = canDir;
  $('#shareHint').hidden = isMac;
  $('#macShareHint').hidden = !isMac;
  $('#noshare').hidden = canShare;
  const box = $('#batches');
  box.innerHTML = '';
  if (!canShare) return;
  for (let i = 0, n = 0; i < rows.length; i += size, n++) {
    const part = rows.slice(i, i + size);
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn' + (savedBatches.has(`${size}:${n}`) ? ' done' : ' primary');
    const bytes = part.reduce((s, r) => s + items[r.idx].file.size, 0);
    b.textContent = (rows.length > size ? `Paket ${n + 1}: ` : 'Alle ') + `${part.length} Dateien (${fmtSize(bytes)})` +
      (savedBatches.has(`${size}:${n}`) ? ' ✓' : '');
    b.addEventListener('click', () => shareBatch(part, `${size}:${n}`, b));
    box.appendChild(b);
  }
}

function renamed(r) {
  const f = items[r.idx].file;
  const ext = splitName(r.newName)[1].toLowerCase();
  return freshCopy(f, r.newName, f.type || MIME[ext] || 'application/octet-stream');
}

function remember(lastNum) {
  const key = cleanAnlass($('#anlass').value);
  if (!key) return;
  const o = readOpts();
  const prev = trips[key] || {};
  trips[key] = { trip: o.dateMode === 'trip' ? $('#tripDate').value : (prev.trip || ''), next: Math.max(prev.next || 0, lastNum + 1) };
  save('fe_reisen', trips);
  fillTripList();
}

const prepared = new Map(); // Paket → fertige Dateien (Safari verlangt für share() einen frischen Tipp)

async function shareBatch(part, key, btn) {
  let files = prepared.get(key);
  if (!files) {
    btn.disabled = true;
    const t0 = performance.now();
    files = await Promise.all(part.map(renamed));
    btn.disabled = false;
    prepared.set(key, files);
    if (performance.now() - t0 > 800) { // Tipp ist verbraucht → nochmals tippen lassen
      btn.textContent = 'Bereit – nochmals tippen: ' + btn.textContent.replace(/^Bereit – nochmals tippen: /, '');
      return;
    }
  }
  if (navigator.canShare && !navigator.canShare({ files })) {
    alert('Diese Dateien kann der Browser nicht teilen. Bitte „Als ZIP laden“ verwenden.');
    return;
  }
  btn.disabled = true;
  try {
    await navigator.share({ files });
    savedBatches.add(key);
    remember(Math.max(...part.map(r => r.num)));
    btn.classList.remove('primary'); btn.classList.add('done');
    btn.textContent += ' ✓';
  } catch (e) {
    if (e.name === 'NotAllowedError') btn.textContent = 'Bereit – nochmals tippen: ' + btn.textContent.replace(/^Bereit – nochmals tippen: /, '');
    else if (e.name !== 'AbortError') alert('Teilen fehlgeschlagen: ' + e.message + '\nTipp: kleinere Pakete wählen.');
  } finally {
    btn.disabled = false;
  }
}

async function saveToDir() {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: 'fotoedit-ziel', mode: 'readwrite', startIn: 'desktop' });
  } catch (e) {
    if (e.name === 'NotAllowedError') btn.textContent = 'Bereit – nochmals tippen: ' + btn.textContent.replace(/^Bereit – nochmals tippen: /, '');
    else if (e.name !== 'AbortError') alert('Ordner konnte nicht geöffnet werden: ' + e.message);
    return;
  }
  const rows = plan.rows;
  const btn = $('#toDir');
  const st = $('#dirstatus');
  btn.disabled = true;
  let written = 0, skipped = [], failed = [], lastNum = 0;
  try {
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      st.textContent = `Kopiere nach „${dir.name}“ … ${i + 1} / ${rows.length}`;
      let exists = true;
      try { await dir.getFileHandle(r.newName); } catch { exists = false; }
      if (exists) { skipped.push(r.newName); continue; }
      try {
        const fh = await dir.getFileHandle(r.newName, { create: true });
        const w = await fh.createWritable();
        await (await renamed(r)).stream().pipeTo(w); // schliesst w; bei Fehler wird abgebrochen
        written++;
        lastNum = Math.max(lastNum, r.num);
      } catch (e) {
        failed.push(`${r.newName}: ${e.message}`);
        try { await dir.removeEntry(r.newName); } catch {}
      }
    }
  } finally {
    btn.disabled = false;
  }
  if (lastNum) remember(lastNum);
  let msg = `${written} Dateien nach „${dir.name}“ kopiert.`;
  if (skipped.length) msg += ` ${skipped.length} übersprungen, weil schon vorhanden (z. B. ${skipped[0]}).`;
  if (failed.length) msg += ` ${failed.length} fehlgeschlagen – erste: ${failed[0]}`;
  st.innerHTML = `<span class="${failed.length ? 'warn' : 'ok'}">${esc(msg)}</span>`;
  if (!failed.length && !skipped.length) btn.classList.replace('primary', 'done');
}

async function downloadZip() {
  const total = plan.rows.reduce((s, r) => s + items[r.idx].file.size, 0);
  if (total > ZIP_LIMIT || plan.rows.length > 65000) {
    alert('Für ein ZIP ist die Auswahl zu groß (max. 4 GB). Bitte weniger Dateien wählen.');
    return;
  }
  const btn = $('#zip');
  btn.disabled = true;
  try {
    const entries = [];
    for (const r of plan.rows) entries.push({ name: r.newName, file: await renamed(r), date: r.date });
    const blob = await makeZip(entries,
      (d, t) => { $('#zipstatus').textContent = `ZIP wird erstellt … ${Math.round(d / t * 100)} %`; });
    const o = readOpts();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${o.tripDate || 'Fotos'}-${cleanAnlass(o.anlass) || 'FotoEdit'}.zip`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    $('#zipstatus').textContent = 'ZIP erstellt. In „Dateien“ antippen zum Entpacken und dann auf die SSD bewegen.';
    remember(plan.last);
  } catch (e) {
    $('#zipstatus').textContent = 'ZIP fehlgeschlagen: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

function reset() {
  items = []; plan = null; savedBatches = new Set(); prepared.clear();
  $('#pick').value = '';
  $('#status').textContent = '';
  $('#zipstatus').textContent = '';
  $('#dirstatus').textContent = '';
  $('#toDir').classList.replace('done', 'primary');
  for (const id of ['#settings', '#preview', '#save']) $(id).hidden = true;
  window.scrollTo(0, 0);
}

// ---------- Start ----------
$('#ver').textContent = 'v' + APP_VERSION;
applyPrefs();
fillTripList();
$('#pick').addEventListener('change', e => onPick(e.target.files));
$('#anlass').addEventListener('change', onAnlass);
$('#anlass').addEventListener('input', render);
for (const id of ['#start', '#lowerExt']) $(id).addEventListener('input', render);
$('#tripDate').addEventListener('change', () => { tripTouched = !!$('#tripDate').value; render(); });
document.querySelectorAll('input[type=radio]').forEach(el => el.addEventListener('change', render));
$('#batch').addEventListener('change', () => { savedBatches = new Set(); prepared.clear(); render(); });
$('#zip').addEventListener('click', downloadZip);
$('#toDir').addEventListener('click', saveToDir);
$('#reset').addEventListener('click', reset);

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
