import { test } from 'node:test';
import assert from 'node:assert/strict';
import { squarify } from '../src/ui/treemap.js';
import { arcPath, donutArcs } from '../src/ui/donut.js';

const RECT = { x: 0, y: 0, w: 488, h: 200 };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

test('squarify: 빈 입력·0바이트·크기 없는 영역은 빈 배열', () => {
  assert.deepEqual(squarify([], RECT), []);
  assert.deepEqual(squarify([{ bytes: 0 }], RECT), []);
  assert.deepEqual(squarify([{ bytes: 5 }], { x: 0, y: 0, w: 0, h: 10 }), []);
});

test('squarify: 하나면 영역 전체', () => {
  const [t] = squarify([{ bytes: 5, id: 'a' }], { x: 10, y: 20, w: 100, h: 50 });
  assert.deepEqual([t.item.id, t.x, t.y, t.w, t.h], ['a', 10, 20, 100, 50]);
});

test('squarify: 면적은 크기에 비례하고, 합은 영역과 같고, 겹치지 않고 영역 안에 있다', () => {
  const items = [500, 300, 120, 80, 60, 40, 30, 20, 10, 5, 3, 2, 0].map((bytes, i) => ({ bytes, i }));
  const tiles = squarify(items, RECT);
  assert.equal(tiles.length, 12, '0바이트는 뺀다');
  const total = 1170;
  for (const t of tiles) {
    assert.ok(near(t.w * t.h, (t.item.bytes / total) * RECT.w * RECT.h, 1e-6 * RECT.w * RECT.h), `면적 ${t.item.i}`);
    assert.ok(t.x >= -1e-9 && t.y >= -1e-9 && t.x + t.w <= RECT.w + 1e-6 && t.y + t.h <= RECT.h + 1e-6, `영역 안 ${t.item.i}`);
  }
  assert.ok(near(tiles.reduce((s, t) => s + t.w * t.h, 0), RECT.w * RECT.h, 1e-6));
  for (let a = 0; a < tiles.length; a++) {
    for (let b = a + 1; b < tiles.length; b++) {
      const A = tiles[a], B = tiles[b];
      const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x);
      const oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y);
      assert.ok(ox <= 1e-6 || oy <= 1e-6, `겹침 ${a}-${b}`);
    }
  }
  assert.deepEqual(tiles.map((t) => t.item.i), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], '큰 순서');
});

test('squarify: 같은 크기 4개를 정사각형에 놓으면 2x2(가로세로비 1)', () => {
  const tiles = squarify([1, 1, 1, 1].map((bytes) => ({ bytes })), { x: 0, y: 0, w: 100, h: 100 });
  for (const t of tiles) {
    assert.ok(near(t.w, 50) && near(t.h, 50));
  }
});

test('squarify: 가로로 긴 영역에서 타일 가로세로비가 너무 길지 않다(정렬된 크기)', () => {
  const tiles = squarify([40, 30, 20, 10].map((bytes) => ({ bytes })), RECT);
  const worst = Math.max(...tiles.map((t) => Math.max(t.w / t.h, t.h / t.w)));
  assert.ok(worst < 3, `worst ${worst}`);
});

test('arcPath: 사분원 고리 경로(12시에서 3시)', () => {
  const d = arcPath(50, 50, 40, 30, -Math.PI / 2, 0);
  assert.equal(d, 'M50.00,10.00A40,40 0 0 1 90.00,50.00L80.00,50.00A30,30 0 0 0 50.00,20.00Z');
});

test('arcPath: 반 바퀴를 넘으면 large-arc 플래그 1, 한 바퀴는 반원 둘씩으로 그린 고리', () => {
  assert.match(arcPath(0, 0, 10, 5, 0, Math.PI * 1.5), /A10,10 0 1 1/);
  const full = arcPath(0, 0, 10, 5, 0, Math.PI * 2);
  assert.equal(full, 'M10.00,0.00A10,10 0 0 1 -10.00,0.00A10,10 0 0 1 10.00,0.00ZM5.00,0.00A5,5 0 0 0 -5.00,0.00A5,5 0 0 0 5.00,0.00Z');
});

test('donutArcs: 12시부터 시계 방향으로 이어지고, 합이 1을 넘으면 잘라내고, 0은 뺀다', () => {
  const arcs = donutArcs([{ key: 'a', fraction: 0.25 }, { key: 'z', fraction: 0 }, { key: 'b', fraction: 0.5 }, { key: 'c', fraction: 0.5 }], { cx: 0, cy: 0, r: 10, thickness: 4 });
  assert.deepEqual(arcs.map((a) => a.key), ['a', 'b', 'c']);
  assert.ok(near(arcs[0].a0, -Math.PI / 2));
  assert.ok(near(arcs[0].a1, 0));
  assert.ok(near(arcs[1].a0, arcs[0].a1));
  assert.ok(near(arcs[2].a1, Math.PI * 1.5), '합 1.25는 한 바퀴에서 자른다');
  assert.ok(arcs.every((a) => typeof a.d === 'string' && a.d.startsWith('M')));
});

import { DONUT } from '../src/ui/donut.js';
// 경로를 [명령, 끝점] 목록으로: 호마다 시작점(직전 끝점)과 끝점이 달라야 그려진다.
const segments = (d) => [...d.matchAll(/([MLA])([^MLAZ]*)/g)].map(([, cmd, args]) => {
  const nums = args.trim().split(/[ ,]+/).map(Number);
  return { cmd, end: nums.slice(-2).map((n) => n.toFixed(2)).join(','), r: cmd === 'A' ? nums[0] : null };
});
test('donutArcs: 한 바퀴(1, 0.99999)는 실제 반지름에서 두 반원 고리로 그린다(원판이 되지 않는다)', () => {
  const c = DONUT.size / 2;
  for (const fraction of [1, 0.99999]) {
    const [a] = donutArcs([{ key: 'x', fraction }], { cx: c, cy: c, r: DONUT.r, thickness: DONUT.thickness });
    const segs = segments(a.d);
    for (let i = 1; i < segs.length; i++) {
      if (segs[i].cmd === 'A') assert.notEqual(segs[i].end, segs[i - 1].end, `호의 시작과 끝이 같다: ${a.d}`);
    }
    assert.equal(segs.filter((x) => x.cmd === 'A' && x.r === DONUT.r).length, 2, '바깥 반원 두 개');
    assert.equal(segs.filter((x) => x.cmd === 'A' && x.r === DONUT.r - DONUT.thickness).length, 2, '안쪽 반원 두 개');
  }
});

import { treemapHeight, tileKey } from '../src/ui/treemap.js';
test('treemapHeight: 폭의 0.42배, 200~340px', () => {
  assert.equal(treemapHeight(300), 200);
  assert.equal(treemapHeight(600), 252);
  assert.equal(treemapHeight(1200), 340);
});
test('tileKey: 경로, 나머지 묶음은 이름', () => {
  assert.equal(tileKey({ path: '/a', name: 'a' }), '/a');
  assert.equal(tileKey({ path: null, name: '나머지 3개' }), 'rest:나머지 3개');
});
