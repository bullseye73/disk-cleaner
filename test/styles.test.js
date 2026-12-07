import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STYLES } from '../src/ui/styles.css.js';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lum = (c) => { const l = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
const contrast = (a, b) => { const x = lum(hex(a)), y = lum(hex(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const vars = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
const light = vars(STYLES.slice(0, STYLES.indexOf('@media (prefers-color-scheme: dark)')));
const dark = { ...light, ...vars(STYLES.slice(STYLES.indexOf('@media (prefers-color-scheme: dark)'), STYLES.indexOf('* {'))) };

test('대비: 흰 글자를 얹는 버튼색, 경고·위험 글자, 파스텔 위 글자 모두 4.5:1 이상', () => {
  for (const pal of [light, dark]) {
    assert.ok(contrast(pal['accent-strong'], pal['accent-ink']) >= 4.5, 'accent-strong');
    assert.ok(contrast(pal['accent-text'], pal.surface) >= 4.5, 'accent-text');
    for (const b of ['band-xl', 'band-l', 'band-m', 'band-s']) assert.ok(contrast(pal[b], pal['tile-ink']) >= 4.5, b);
  }
  assert.ok(contrast(light['warn-ink'], light.surface) >= 4.5);
  assert.ok(contrast(light['danger-ink'], light.surface) >= 4.5);
  assert.equal(light.accent, '#3E8E7E');
  assert.equal(light['band-xl'], '#A7C7E7');
});

test('트리맵 타일은 목록 항목(li) 안에 버튼을 두고, 버튼에 role=listitem을 붙이지 않는다', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/ui/components.js', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export function buildTreemap'), src.indexOf('// 크기 구간 네 칸'));
  assert.match(fn, /h\('ul', \{ class: 'treemap'/);
  assert.match(fn, /h\('li', \{ class: `tile band-/);
  assert.doesNotMatch(fn, /role: 'listitem'/);
});
