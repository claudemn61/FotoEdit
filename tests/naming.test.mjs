import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, cleanAnlass, yymmdd } from '../naming.js';

const D = (s, src = 'meta') => {
  const [a, b] = s.split(' ');
  const [y, mo, d] = a.split('-').map(Number);
  const [h, mi, se] = (b || '00:00:00').split(':').map(Number);
  return { y, mo, d, h, mi, s: se, src };
};
const names = p => p.rows.map(r => r.newName);

test('Reisebeginn-Datum, fortlaufend ab Startnummer, sortiert nach Aufnahmezeit', () => {
  const items = [
    { name: 'DSC_0003.JPG', date: D('2025-12-04 12:00:00') },
    { name: 'DSC_0001.JPG', date: D('2025-12-04 10:00:00') },
    { name: 'DSC_0002.JPG', date: D('2025-12-04 11:00:00') },
  ];
  const p = buildPlan(items, { anlass: 'Oman', start: 501, dateMode: 'trip', tripDate: '251121', order: 'time' });
  assert.deepEqual(names(p), ['251121-Oman-501.JPG', '251121-Oman-502.JPG', '251121-Oman-503.JPG']);
  assert.deepEqual(p.rows.map(r => r.oldName), ['DSC_0001.JPG', 'DSC_0002.JPG', 'DSC_0003.JPG']);
  assert.equal(p.last, 503);
});

test('RAW+JPEG und Live Photos erhalten dieselbe Nummer', () => {
  const items = [
    { name: 'IMG_1234.HEIC', date: D('2026-04-02 14:00:00') },
    { name: 'IMG_1234.MOV', date: D('2026-04-02 14:00:01') },
    { name: 'P100.RW2', date: D('2026-04-02 15:00:00') },
    { name: 'P100.JPG', date: D('2026-04-02 15:00:00') },
  ];
  const p = buildPlan(items, { anlass: 'Ostern Sizilien', start: 1, dateMode: 'photo', order: 'time', lowerExt: true });
  assert.deepEqual(names(p), ['260402-Ostern Sizilien-1.heic', '260402-Ostern Sizilien-1.mov',
                              '260402-Ostern Sizilien-2.jpg', '260402-Ostern Sizilien-2.rw2']);
  assert.equal(p.groups, 2);
});

test('Datum pro Foto, Nummern mit führenden Nullen, Sortierung nach Name', () => {
  const items = [
    { name: 'b10.jpg', date: D('2026-07-03 08:00:00') },
    { name: 'b9.jpg', date: D('2026-07-02 08:00:00') },
  ];
  const p = buildPlan(items, { anlass: 'Bellwald', start: 1, dateMode: 'photo', order: 'name', pad: 3 });
  assert.deepEqual(names(p), ['260702-Bellwald-001.jpg', '260703-Bellwald-002.jpg']);
});

test('Dateidatum zählt nur, wenn kein Aufnahmedatum vorhanden ist', () => {
  const items = [
    { name: 'X.MOV', date: D('2027-01-01 00:00:00', 'file') },
    { name: 'X.JPG', date: D('2026-01-01 09:00:00') },
  ];
  const p = buildPlan(items, { anlass: 'A', start: 1, dateMode: 'photo', order: 'time' });
  assert.deepEqual(names(p), ['260101-A-1.JPG', '260101-A-1.MOV']);
});

test('gleicher Name mit anderer Schreibweise der Endung wird nicht doppelt vergeben', () => {
  const items = [{ name: 'a.jpg', date: D('2026-01-01 09:00:00') }, { name: 'A.JPG', date: D('2026-01-01 09:00:00') }];
  const p = buildPlan(items, { anlass: 'T', start: 1, dateMode: 'photo', order: 'time' });
  assert.equal(new Set(names(p).map(n => n.toLowerCase())).size, 2);
});

test('Anlass bereinigen, ohne Anlass kein doppelter Bindestrich', () => {
  assert.equal(cleanAnlass('  Oman / Wüste: 2025 '), 'Oman Wüste 2025');
  const p = buildPlan([{ name: 'a.jpg', date: D('2026-01-01 09:00:00') }], { anlass: '', start: 7, dateMode: 'photo' });
  assert.deepEqual(names(p), ['260101-7.jpg']);
  assert.equal(yymmdd(D('2009-07-04 16:09:33')), '090704');
});
