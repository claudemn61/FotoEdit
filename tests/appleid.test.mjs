import { test } from 'node:test';
import assert from 'node:assert/strict';
import { locatePhotoId, freshCopy } from '../appleid.js';

// Kleine Apple-MakerNote nachbauen: "Apple iOS\0" + Version + "MM" + IFD mit Tag 0x0011 und 0x002B
function sample(le = false) {
  const idA = 'E185ED6F-F8DB-468A-89B2-A338C4D384AC'; // ContentIdentifier, muss bleiben
  const idB = '0C891E24-D6AB-4D43-9B3E-327C94BCF828'; // PhotoIdentifier
  const pre = 20, mnLen = 14 + 2 + 2 * 12 + 4 + 37 + 37;
  const u8 = new Uint8Array(pre + mnLen + 30);
  const dv = new DataView(u8.buffer);
  u8.set([...'Apple iOS\0'].map(c => c.charCodeAt(0)), pre);
  u8.set([0, 1], pre + 10);
  u8.set([...(le ? 'II' : 'MM')].map(c => c.charCodeAt(0)), pre + 12);
  let p = pre + 14;
  dv.setUint16(p, 2, le); p += 2;
  const dataA = 14 + 2 + 24 + 4, dataB = dataA + 37;
  for (const [tag, off] of [[0x11, dataA], [0x2b, dataB]]) {
    dv.setUint16(p, tag, le); dv.setUint16(p + 2, 2, le); dv.setUint32(p + 4, 37, le); dv.setUint32(p + 8, off, le); p += 12;
  }
  u8.set(new TextEncoder().encode(idA), pre + dataA);
  u8.set(new TextEncoder().encode(idB), pre + dataB);
  return { u8, idA, idB, pos: pre + dataB };
}

for (const le of [false, true]) {
  test(`PhotoIdentifier wird gefunden und ersetzt (${le ? 'II' : 'MM'})`, async () => {
    const { u8, idA, idB, pos } = sample(le);
    assert.equal(locatePhotoId(u8), pos);
    const out = new Uint8Array(await (await freshCopy(new File([u8], 'IMG_1.jpeg'), '261208-X-1.jpeg', 'image/jpeg')).arrayBuffer());
    const txt = new TextDecoder('latin1').decode(out);
    assert.equal(out.length, u8.length);
    assert.ok(txt.includes(idA), 'ContentIdentifier bleibt');
    assert.ok(!txt.includes(idB), 'PhotoIdentifier ist neu');
    for (let i = 0; i < u8.length; i++) if (i < pos || i >= pos + 36) assert.equal(out[i], u8[i]);
  });
}

test('Dateien ohne Apple-MakerNote bleiben unverändert', async () => {
  const u8 = new Uint8Array(1000).map((_, i) => i % 251);
  const f = await freshCopy(new File([u8], 'a.jpg'), 'b.jpg', 'image/jpeg');
  assert.equal(f.name, 'b.jpg');
  assert.deepEqual(new Uint8Array(await f.arrayBuffer()), u8);
});
