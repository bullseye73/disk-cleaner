import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findGrowth, detectSpike, pruneHistory } from '../src/core/growth.js';
import { GiB } from '../src/core/format.js';

const DAY = 86400e3;
const now = 100 * DAY;
const du = (t, entries) => ({ t, kind: 'du', entries });

test('findGrowth: 15일 전 대비 증가량', () => {
  const r = findGrowth([
    du(now - 15 * DAY, [{ path: '~/.hermes', bytes: 4 * GiB }]),
    du(now, [{ path: '~/.hermes', bytes: 7.9 * GiB }]),
  ], now);
  assert.equal(r.length, 1);
  assert.equal(r[0].path, '~/.hermes');
  assert.ok(Math.abs(r[0].growthBytes - 3.9 * GiB) < 1);
});

test('findGrowth: 상위 경로는 빼고 가장 깊은 단위만', () => {
  const r = findGrowth([
    du(now - 15 * DAY, [{ path: '~/Library', bytes: 10 * GiB }, { path: '~/Library/Caches/x', bytes: 1 * GiB }]),
    du(now, [{ path: '~/Library', bytes: 13 * GiB }, { path: '~/Library/Caches/x', bytes: 3 * GiB }]),
  ], now);
  assert.deepEqual(r.map((x) => x.path), ['~/Library/Caches/x']);
});

test('findGrowth: 0.5GiB 증가는 제외, 옛 스냅샷 없으면 []', () => {
  assert.deepEqual(findGrowth([
    du(now - 15 * DAY, [{ path: 'a', bytes: GiB }]),
    du(now, [{ path: 'a', bytes: 1.5 * GiB }]),
  ], now), []);
  assert.deepEqual(findGrowth([du(now - 1 * DAY, [{ path: 'a', bytes: GiB }]), du(now, [{ path: 'a', bytes: 9 * GiB }])], now), []);
});

test('findGrowth: 정렬되지 않은 기록, 알 수 없는 kind 무시', () => {
  const r = findGrowth([
    du(now, [{ path: 'a', bytes: 5 * GiB }]),
    { t: now, kind: 'zzz' },
    du(now - 20 * DAY, [{ path: 'a', bytes: 1 * GiB }]),
    du(now - 15 * DAY, [{ path: 'a', bytes: 2 * GiB }]),
  ], now);
  assert.equal(r[0].growthBytes, 3 * GiB);
});

test('detectSpike: 40분 전 100GiB, 지금 106GiB', () => {
  const r = detectSpike([
    { t: now - 40 * 60e3, kind: 'df', usedBytes: 100 * GiB, percent: 50 },
    { t: now, kind: 'df', usedBytes: 106 * GiB, percent: 53 },
  ], now);
  assert.equal(r.spiking, true);
  assert.equal(r.deltaBytes, 6 * GiB);
});

test('detectSpike: 창 밖 기록은 무시, 기록 없음', () => {
  assert.equal(detectSpike([
    { t: now - 2 * 3600e3, kind: 'df', usedBytes: 50 * GiB },
    { t: now, kind: 'df', usedBytes: 106 * GiB },
  ], now).spiking, false);
  assert.deepEqual(detectSpike([], now), { spiking: false, deltaBytes: 0 });
});

test('pruneHistory: 31일 df 삭제, 31일 du 유지', () => {
  const recs = [
    { t: now - 31 * DAY, kind: 'df', usedBytes: 1 },
    { t: now - 31 * DAY, kind: 'du', entries: [] },
    { t: now - 61 * DAY, kind: 'du', entries: [] },
    { t: now - 1 * DAY, kind: 'df', usedBytes: 1 },
  ];
  const r = pruneHistory(recs, now);
  assert.equal(r.length, 2);
  assert.deepEqual(r.map((x) => x.kind).sort(), ['df', 'du']);
});
