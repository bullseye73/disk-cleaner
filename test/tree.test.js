import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTree, SIZE_BANDS, bandOf, sizeBands, findNode, TREE_TOP } from '../src/core/tree.js';
import { GiB } from '../src/core/format.js';

const MiB = 1024 ** 2;
const R = '/Volumes/D';
const e = (path, bytes) => ({ path, bytes });

test('buildTree: 깊이 2, 큰 순, 이름·경로, 루트 크기는 루트 줄', () => {
  const t = buildTree([
    e(`${R}/a/x`, 3), e(`${R}/a/y`, 5), e(`${R}/a`, 9), e(`${R}/b.bin`, 20), e(`${R}/c`, 1), e(R, 40),
  ], R);
  assert.equal(t.name, 'D');
  assert.equal(t.path, R);
  assert.equal(t.bytes, 40);
  assert.deepEqual(t.children.map((c) => [c.name, c.path, c.bytes]), [['b.bin', `${R}/b.bin`, 20], ['a', `${R}/a`, 9], ['c', `${R}/c`, 1]]);
  assert.deepEqual(t.children[1].children.map((c) => [c.name, c.bytes, c.children.length]), [['y', 5, 0], ['x', 3, 0]]);
});

test('buildTree: 일부만 측정(루트·중간 줄 없음)이면 하위 합계로 채운다', () => {
  const t = buildTree([e(`${R}/a/x`, 3), e(`${R}/a/y`, 5), e(`${R}/b`, 2)], R);
  assert.equal(t.bytes, 10);
  assert.equal(t.children[0].name, 'a');
  assert.equal(t.children[0].bytes, 8);
});

test('buildTree: 루트 밖·깊이 3 이상·루트 끝 슬래시', () => {
  const t = buildTree([e('/Volumes/Dx/a', 7), e(`${R}/a/b/c`, 9), e(`${R}/a`, 1), e(`${R}/`, 1)], `${R}/`);
  assert.equal(t.path, R);
  assert.deepEqual(t.children.map((c) => [c.name, c.bytes, c.children.length]), [['a', 1, 0]]);
});

test('buildTree: 레벨마다 상위 12개 + "나머지 N개"(구간별 개수·합계 포함)', () => {
  const entries = [];
  for (let i = 0; i < 15; i++) entries.push(e(`${R}/f${i}`, (i + 1) * GiB));
  const t = buildTree(entries, R);
  assert.equal(t.children.length, TREE_TOP + 1);
  const rest = t.children.at(-1);
  assert.equal(rest.name, '나머지 3개');
  assert.equal(rest.path, null);
  assert.equal(rest.rest, 3);
  assert.equal(rest.bytes, 6 * GiB);
  assert.deepEqual(rest.bands, [0, 3, 0, 0].map((count, i) => ({ count, bytes: i === 1 ? 6 * GiB : 0 })));
  assert.equal(t.children[0].name, 'f14');
});

test('buildTree: 비어 있으면 루트만', () => {
  assert.deepEqual(buildTree([], '/Users/u'), { name: 'u', path: '/Users/u', bytes: 0, children: [] });
});

test('bandOf: 10GB 이상 / 1–10GB / 100MB–1GB / 100MB 미만', () => {
  assert.deepEqual(SIZE_BANDS.map((b) => b.label), ['10GB 이상', '1–10GB', '100MB–1GB', '100MB 미만']);
  assert.equal(bandOf(10 * GiB).key, 'xl');
  assert.equal(bandOf(10 * GiB - 1).key, 'l');
  assert.equal(bandOf(GiB).key, 'l');
  assert.equal(bandOf(100 * MiB).key, 'm');
  assert.equal(bandOf(100 * MiB - 1).key, 's');
  assert.equal(bandOf(0).key, 's');
});

test('sizeBands: 보이는 하위 + 나머지의 구간 요약', () => {
  const entries = [e(`${R}/big`, 20 * GiB), e(`${R}/s`, MiB)];
  for (let i = 0; i < 12; i++) entries.push(e(`${R}/m${i}`, 200 * MiB + i));
  const t = buildTree(entries, R);
  const b = sizeBands(t);
  assert.deepEqual(b.map((x) => x.count), [1, 0, 12, 1]);
  assert.equal(b[0].bytes, 20 * GiB);
  assert.equal(b[3].bytes, MiB);
  assert.deepEqual(b.map((x) => x.key), ['xl', 'l', 'm', 's']);
  assert.deepEqual(sizeBands(null).map((x) => x.count), [0, 0, 0, 0]);
});

test('findNode: 경로로 하위 노드, 없으면 null', () => {
  const t = buildTree([e(`${R}/a/x`, 3), e(`${R}/a`, 3)], R);
  assert.equal(findNode(t, `${R}/a`).name, 'a');
  assert.equal(findNode(t, R), t);
  assert.equal(findNode(t, `${R}/zz`), null);
  assert.equal(findNode(null, R), null);
});

test('buildTree: NFD 한글 루트도 나누고 이름은 NFC로', () => {
  const R = '/Volumes/백업'.normalize('NFD');
  const photo = '사진'.normalize('NFD');
  const t = buildTree([{ path: `${R}/${photo}/2024`, bytes: 3 }, { path: `${R}/${photo}`, bytes: 5 }, { path: R, bytes: 9 }], R);
  assert.equal(t.name, '백업');
  assert.equal(t.bytes, 9);
  assert.deepEqual(t.children.map((c) => [c.name, c.bytes]), [['사진', 5]]);
  assert.deepEqual(t.children[0].children.map((c) => [c.name, c.bytes]), [['2024', 3]]);
  assert.equal(findNode(t, `${R}/${photo}`).name, '사진');
});

import { pruneTrees } from '../src/core/tree.js';
test('pruneTrees: 지금 있는 디스크는 seen을 갱신하고, 30일 넘게 보이지 않은 디스크의 트리는 뺀다', () => {
  const DAY = 86400e3, now = 100 * DAY;
  const tr = { name: 'x', path: '/x', bytes: 1, children: [] };
  const trees = {
    main: { t: now - 40 * DAY, root: '/h', partial: false, tree: tr },
    old: { t: now - 40 * DAY, root: '/Volumes/o', partial: false, tree: tr },
    seenRecently: { t: now - 40 * DAY, seen: now - 10 * DAY, root: '/Volumes/s', partial: false, tree: tr },
    fresh: { t: now - 5 * DAY, root: '/Volumes/f', partial: false, tree: tr },
  };
  const r = pruneTrees(trees, ['main'], now);
  assert.deepEqual(Object.keys(r.trees).sort(), ['fresh', 'main', 'seenRecently']);
  assert.equal(r.trees.main.seen, now);
  assert.equal(r.changed, true);
  assert.equal(pruneTrees(r.trees, ['main'], now).changed, false);
});

test('buildTree: 폴더 줄 없이 NFD 경로만 있으면 폴더 경로는 du가 준 원래(NFD) 문자열에서 만든다', () => {
  const root = '/Volumes/백업'.normalize('NFD');
  const dir = `${root}/${'사진'.normalize('NFD')}`;
  const t = buildTree([{ path: `${dir}/a.jpg`, bytes: 5 }], root);
  assert.equal(t.children[0].name, '사진');
  assert.equal(t.children[0].path, dir);
});
