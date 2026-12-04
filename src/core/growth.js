import { isUnder } from './paths.js';
import { GiB } from './format.js';

const DAY = 86400e3;

const byTime = (a, b) => a.t - b.t;
const ofKind = (records, kind) => (records ?? []).filter((r) => r && r.kind === kind).sort(byTime);

// 가장 최근 du 스냅샷과, now-windowMs 이전 중 가장 늦은 스냅샷을 비교한다.
export function findGrowth(records, now, { windowMs = 14 * DAY, minBytes = GiB } = {}) {
  const snaps = ofKind(records, 'du');
  if (snaps.length === 0) return [];
  const latest = snaps[snaps.length - 1];
  const cutoff = now - windowMs;
  const older = snaps.filter((s) => s.t <= cutoff).pop();
  if (!older) return [];
  const before = new Map(older.entries.map((e) => [e.path, e.bytes]));
  const grown = [];
  for (const { path, bytes } of latest.entries) {
    const growthBytes = bytes - (before.get(path) ?? 0);
    if (growthBytes >= minBytes) grown.push({ path, bytes, growthBytes });
  }
  return grown.filter((a) => !grown.some((b) => b.path !== a.path && isUnder(b.path, a.path)));
}

// 창 안 df 기록의 최솟값 대비 최신 값이 minBytes 이상 늘었는지.
export function detectSpike(records, now, { windowMs = 3600e3, minBytes = 5 * GiB } = {}) {
  const inWindow = ofKind(records, 'df').filter((r) => r.t >= now - windowMs && r.t <= now);
  if (inWindow.length === 0) return { spiking: false, deltaBytes: 0 };
  const latest = inWindow[inWindow.length - 1].usedBytes;
  const min = Math.min(...inWindow.map((r) => r.usedBytes));
  const deltaBytes = latest - min;
  return { spiking: deltaBytes >= minBytes, deltaBytes };
}

const RETENTION = { df: 30 * DAY, du: 60 * DAY };

export function pruneHistory(records, now) {
  return (records ?? []).filter((r) => r && RETENTION[r.kind] !== undefined && now - r.t <= RETENTION[r.kind]);
}
