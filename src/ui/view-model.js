import { formatBytes } from '../core/format.js';
import { lockedExclusions, normalizePath, pathKey, isUnder } from '../core/paths.js';
import { MIN_SIZE_OPTIONS, DEFAULT_MIN_BYTES, minSizeLabel } from '../core/threshold.js';
import { MAIN_ID, MAIN_NAME, maxPercent } from '../core/volumes.js';
import { bandOf, sizeBands, findNode } from '../core/tree.js';

const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_POINTS = 288;
export const TRASH_NOTE = '휴지통을 비워야 공간이 생깁니다.';

export const levelOf = (percent) => (percent >= 95 ? 'danger' : percent >= 90 ? 'warn' : 'ok');

export function displayPath(path, home) {
  const h = normalizePath(home, home);
  if (path === h) return '~';
  return path.startsWith(`${h}/`) ? `~${path.slice(h.length)}` : path;
}

// 균등 샘플링: 마지막 점은 항상 포함한다.
export function sample(list, max) {
  if (list.length <= max) return list;
  const out = [];
  for (let i = 0; i < max; i++) out.push(list[Math.round((i * (list.length - 1)) / (max - 1))]);
  return out;
}

// 그래프 세로 범위: 최저 사용률 - 5% 아래부터 100%까지. 데이터가 없으면 70~100.
export function chartRange(points) {
  if (!points.length) return { lo: 70, hi: 100 };
  const min = Math.min(...points.map((p) => p.percent));
  return { lo: Math.min(95, Math.max(0, Math.floor(min - 5))), hi: 100 };
}

// 고른 디스크의 24시간 사용률. 주 디스크는 기록의 최상위 값, 그 밖은 vols 안의 값(예전 기록에는 없다).
function chartPoints(history, now, id = MAIN_ID) {
  const percentOf = (r) => (id === MAIN_ID ? r.percent : r.vols?.find((v) => v.id === id)?.percent);
  const rows = history
    .filter((r) => r.kind === 'df' && r.t >= now - DAY_MS && Number.isFinite(percentOf(r)))
    .sort((a, b) => a.t - b.t);
  return sample(rows, MAX_POINTS).map((r) => ({ t: r.t, percent: percentOf(r) }));
}

const pad2 = (n) => String(n).padStart(2, '0');
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

// "오늘 14:20 측정" / "어제 14:20 측정" / "12월 5일 14:20 측정" (현지 시각)
export function measuredText(t, now) {
  const d = new Date(t);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const days = Math.round((dayStart(now) - dayStart(t)) / DAY_MS);
  const day = days === 0 ? '오늘' : days === 1 ? '어제' : `${d.getMonth() + 1}월 ${d.getDate()}일`;
  return `${day} ${hm} 측정`;
}

// 도넛 조각: 맨 위 항목(크기 구간 색) + 나머지 사용량(주 디스크는 "홈 밖"). 분모는 사용+남음이라 채운 비율이 사용률과 맞는다.
function donutSegments(v, tree) {
  const cap = v.usedBytes + v.availBytes || v.totalBytes || 1;
  const segs = [];
  if (!tree) return [{ key: 'other', label: '사용 중', bytes: v.usedBytes, fraction: v.usedBytes / cap }];
  const items = tree.children.filter((c) => c.bytes > 0);
  const sum = items.reduce((s, c) => s + c.bytes, 0);
  const fit = sum > v.usedBytes && sum > 0 ? v.usedBytes / sum : 1; // du 합계가 df 사용량보다 크면 줄여 맞춘다.
  for (const c of items) {
    const band = bandOf(c.rest ? c.bytes / c.rest : c.bytes); // 나머지 덩어리는 평균 크기의 구간 색
    segs.push({ key: band.key, label: c.name, bytes: c.bytes, fraction: (c.bytes * fit) / cap });
  }
  // 홈(트리) 몫 = 맞춘 조각 합과 트리 합계(사용량까지) 중 큰 값. 나머지가 홈 밖이라 조각 합은 사용량을 넘지 않는다.
  const fitted = sum * fit;
  const other = Math.max(0, v.usedBytes - Math.max(fitted, Math.min(v.usedBytes, tree.bytes)));
  if (other > 0) segs.push({ key: 'other', label: v.main ? '홈 밖' : '기타', bytes: other, fraction: other / cap });
  return segs;
}

// 트리맵 타일. 비율은 보이는 타일 합 기준(면적과 같은 기준)이다.
function tilesOf(node) {
  const items = (node?.children ?? []).filter((c) => c.bytes > 0);
  const sum = items.reduce((s, c) => s + c.bytes, 0);
  return items.map((c) => ({
    name: c.name, path: c.path, bytes: c.bytes, sizeText: formatBytes(c.bytes),
    shareText: `${Math.round((c.bytes / sum) * 100)}%`, rest: Boolean(c.rest),
    band: bandOf(c.rest ? c.bytes / c.rest : c.bytes).key, drill: !c.rest && c.children.length > 0,
  }));
}

function diskView(v, { selected, tree }) {
  return {
    id: v.id, name: v.name, selected, main: Boolean(v.main),
    percentText: `${v.percent}%`, level: levelOf(v.percent),
    capacityText: `${formatBytes(v.totalBytes)} 중 ${formatBytes(v.availBytes)} 남음`,
    busText: v.main ? '내장' : 'USB',
    segments: donutSegments(v, tree),
  };
}

// 고른 디스크의 크기 분포(트리맵·구간). treePath가 트리에 없으면 맨 위.
function sizesView(v, rec, { treePath, busy, failed, now, home }) {
  const tree = rec?.tree ?? null;
  const rootLabel = v.main ? '홈' : v.name;
  const node = (treePath && findNode(tree, treePath)) || tree;
  const crumbs = [{ label: rootLabel, path: null }];
  if (node && tree && node !== tree) crumbs.push({ label: node.name, path: node.path });
  const status = busy ? '크기를 재는 중' : rec ? measuredText(rec.t, now) : failed ? '측정 실패' : '크기를 재는 중';
  return {
    title: `${v.name} ${v.main ? '홈 폴더' : '전체'} 크기`,
    crumbs,
    folder: node?.path ?? (v.main ? normalizePath(home, home) : v.mount),
    status,
    partial: Boolean(rec?.partial),
    up: crumbs.length > 1 ? crumbs[crumbs.length - 2] : undefined,
    tiles: tilesOf(node),
    bands: sizeBands(node).map((b) => ({ key: b.key, label: b.label, countText: `${b.count}개`, sumText: formatBytes(b.bytes) })),
  };
}

function resultText(result, home) {
  if (!result) return null;
  const moved = result.moved ?? [];
  const failed = result.failed ?? [];
  const lines = [];
  const sum = moved.reduce((s, m) => s + m.bytes, 0);
  lines.push(`${moved.length}개 ${formatBytes(sum)}를 휴지통으로 옮겼습니다.`);
  for (const f of failed) lines.push(`옮기지 못함: ${displayPath(f.path, home)} (${f.reason})`);
  lines.push(TRASH_NOTE);
  return lines.join('\n');
}

function minSizeView(minBytes, hidden) {
  return {
    options: MIN_SIZE_OPTIONS.map((o) => ({ ...o, selected: o.bytes === minBytes })),
    hiddenText: hidden?.count ? `${minSizeLabel(minBytes)} 미만 ${hidden.count}개(${formatBytes(hidden.bytes)}) 숨김` : null,
  };
}

export function buildViewModel({ volumes: vols, selectedId = MAIN_ID, trees = {}, treePath = null, treeBusy = null, treeFailed = {},
  exclusionsBroken = false, minBytes = DEFAULT_MIN_BYTES, hidden = null, usage, history = [], candidates, selection, exclusions = [], lastResult = null, home, now = Date.now() }) {
  const percent = usage ? usage.percent : null;
  const header = {
    percentText: usage ? `${percent}%` : '—',
    freeText: usage ? `여유 ${formatBytes(usage.availBytes)}` : '—',
    level: usage ? levelOf(percent) : 'ok',
  };
  const all = [...candidates.recommended, ...candidates.review];
  const picked = all.filter((c) => selection.has(c.path) && !c.locked);
  // 합계는 다른 선택 항목 안에 있는 경로를 빼고 센다(상위 폴더 크기에 이미 포함).
  const sum = picked
    .filter((c) => !picked.some((o) => o !== c && pathKey(o.path) !== pathKey(c.path) && isUnder(c.path, o.path)))
    .reduce((s, c) => s + c.bytes, 0);
  const safeSum = candidates.recommended.reduce((s, c) => s + c.bytes, 0);
  const grown = candidates.review.filter((c) => c.growthBytes > 0).sort((a, b) => b.growthBytes - a.growthBytes)[0];

  // 예전 호출(usage만)도 주 디스크 한 개로 다룬다.
  const volumes = vols ?? (usage ? [{ id: MAIN_ID, name: MAIN_NAME, main: true, ...usage }] : []);
  const selected = volumes.find((v) => v.id === selectedId) ?? volumes.find((v) => v.main) ?? null;
  const top = maxPercent(volumes);

  const trayMenu = volumes.length
    ? volumes.map((v) => ({ label: `${v.name} ${v.percent}% (${formatBytes(v.availBytes)} 남음)`, action: 'none' }))
    : [{ label: '사용률 측정 중', action: 'none' }];
  trayMenu.push({ label: `정리 가능 ${formatBytes(safeSum)}`, action: 'none' });
  if (grown) trayMenu.push({ label: `${displayPath(grown.path, home)} +${formatBytes(grown.growthBytes)}`, action: 'none' });
  trayMenu.push({ label: '앱 열기', action: 'open' });
  trayMenu.push({ label: '종료', action: 'quit' });

  const locked = new Set(lockedExclusions(home).map((p) => pathKey(normalizePath(p, home))));
  return {
    header,
    chart: { points: chartPoints(history, now, selected?.id ?? MAIN_ID), level: selected ? levelOf(selected.percent) : header.level },
    disks: volumes.map((v) => diskView(v, { selected: v === selected, tree: trees[v.id]?.tree ?? null })),
    sizes: selected ? sizesView(selected, trees[selected.id], { treePath, busy: treeBusy === selected.id, failed: Boolean(treeFailed[selected.id]), now, home }) : null,
    showCleanup: !selected || Boolean(selected.main),
    recommended: candidates.recommended.map((c) => ({ ...c, display: displayPath(c.path, home), selected: selection.has(c.path), sizeText: formatBytes(c.bytes), growthText: c.growthBytes ? formatBytes(c.growthBytes) : '' })),
    review: candidates.review.map((c) => ({ ...c, display: displayPath(c.path, home), selected: selection.has(c.path), sizeText: formatBytes(c.bytes), growthText: c.growthBytes ? formatBytes(c.growthBytes) : '' })),
    buttonLabel: picked.length ? `${picked.length}개 ${formatBytes(sum)} 휴지통으로 옮기기` : '선택한 항목 없음',
    buttonDisabled: picked.length === 0 || exclusionsBroken, // 예외 목록이 깨졌으면 휴지통 이동을 막는다.
    trayTitle: top == null ? '—' : `${top}%`,
    trayMenu,
    resultText: resultText(lastResult, home),
    minSize: minSizeView(minBytes, hidden),
    exclusions: exclusions.map((p) => ({ path: p, display: displayPath(p, home), locked: locked.has(pathKey(normalizePath(p, home))) })),
  };
}
