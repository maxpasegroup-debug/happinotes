import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { accentPalette, fontFamilies, originalAppearance, readAppearance } from '../lib/admin-appearance.ts';

test('saved admin choices round trip and invalid settings fall back independently', () => {
  const custom = { font: 'DM Sans', size: 'large', accent: 'jade-vivid' };
  assert.deepEqual(readAppearance(JSON.stringify(custom)), custom);
  assert.deepEqual(readAppearance(JSON.stringify({ ...custom, size: 'toString' })), { ...custom, size: 'original' });
  for (const raw of [null, 'null', 'broken', '{"font":"absent","accent":false}']) assert.deepEqual(readAppearance(raw), originalAppearance);
});

test('the palette is distinct and every font choice has a local font file', () => {
  assert.ok(new Set(accentPalette.map(color => color.light)).size > 50);
  assert.ok(new Set(accentPalette.map(color => color.dark)).size > 50);
  assert.ok(new Set(fontFamilies).size > 20);
  for (const name of fontFamilies) {
    const file = name.toLowerCase().replaceAll(' ', '') + (name === 'Quicksand' ? '.ttf' : '.woff2');
    const font = readFileSync(new URL('../public/admin/fonts/' + file, import.meta.url));
    if (name !== 'Quicksand') assert.equal(font.subarray(0, 4).toString(), 'wOF2');
  }
});
