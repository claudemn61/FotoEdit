// Prüft das Aufnahmedatum gegen exiftool. Beispieldateien liegen NICHT im Repo:
// FOTOEDIT_FIXTURES=<Ordner mit Dateien und ../expected.json aus exiftool -j>
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readCaptureDate } from '../exif.js';

const dir = process.env.FOTOEDIT_FIXTURES;
const p2 = n => String(n).padStart(2, '0');
const fmt = d => `${d.y}-${p2(d.mo)}-${p2(d.d)} ${p2(d.h)}:${p2(d.mi)}:${p2(d.s)}`;

test('Aufnahmedatum wie exiftool', { skip: !dir && 'FOTOEDIT_FIXTURES nicht gesetzt' }, async (t) => {
  const exp = JSON.parse(fs.readFileSync(path.join(dir, '..', 'expected.json'), 'utf8'));
  for (const e of exp) {
    const file = new File([await fs.openAsBlob(path.join(dir, e.FileName))], e.FileName);
    const r = await readCaptureDate(file);
    const ext = path.extname(e.FileName).toLowerCase();
    await t.test(e.FileName, () => {
      if (ext === '.png') return assert.equal(r.src, 'file');
      const ok = [e.DateTimeOriginal, e.CreationDate, e.CreateDate].filter(Boolean);
      const want = ['.mov', '.mp4'].includes(ext) ? (e.CreationDate || e.CreateDate) : e.DateTimeOriginal;
      assert.equal(r.src, 'meta');
      assert.equal(fmt(r), want, `gefunden ${fmt(r)}, möglich: ${ok.join(' / ')}`);
    });
  }
});
