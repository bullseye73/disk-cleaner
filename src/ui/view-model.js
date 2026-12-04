import { formatBytes } from '../core/format.js';
import { lockedExclusions, normalizePath, pathKey, isUnder } from '../core/paths.js';
import { MIN_SIZE_OPTIONS, DEFAULT_MIN_BYTES, minSizeLabel } from '../core/threshold.js';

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

function chartPoints(history, now) {
  const rows = history.filter((r) => r.kind === 'df' && r.t >= now - DAY_MS).sort((a, b) => a.t - b.t);
  return sample(rows, MAX_POINTS).map((r) => ({ t: r.t, percent: r.percent }));
}

function resultText(result, home) {
  if (!result) return null;
  const moved = result.moved ?? [];
  const failed = result.failed ?? [];
  const lines = [];
  const sum = moved.reduce((s, m) => s + m.bytes, 0);
  lines.push(`${moved.length}개 · ${formatBytes(sum)}를 휴지통으로 옮겼습니다.`);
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

export function buildViewModel({ exclusionsBroken = false, minBytes = DEFAULT_MIN_BYTES, hidden = null, usage, history = [], candidates, selection, exclusions = [], lastResult = null, home, now = Date.now() }) {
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

  const trayMenu = [{ label: usage ? `${header.percentText} · ${header.freeText}` : '사용률 측정 중', action: 'none' }];
  trayMenu.push({ label: `정리 가능 ${formatBytes(safeSum)}`, action: 'none' });
  if (grown) trayMenu.push({ label: `${displayPath(grown.path, home)} +${formatBytes(grown.growthBytes)}`, action: 'none' });
  trayMenu.push({ label: '앱 열기', action: 'open' });
  trayMenu.push({ label: '종료', action: 'quit' });

  const locked = new Set(lockedExclusions(home).map((p) => pathKey(normalizePath(p, home))));
  return {
    header,
    chart: { points: chartPoints(history, now) },
    recommended: candidates.recommended.map((c) => ({ ...c, display: displayPath(c.path, home), selected: selection.has(c.path), sizeText: formatBytes(c.bytes), growthText: c.growthBytes ? formatBytes(c.growthBytes) : '' })),
    review: candidates.review.map((c) => ({ ...c, display: displayPath(c.path, home), selected: selection.has(c.path), sizeText: formatBytes(c.bytes), growthText: c.growthBytes ? formatBytes(c.growthBytes) : '' })),
    buttonLabel: picked.length ? `${picked.length}개 · ${formatBytes(sum)} 휴지통으로` : '선택한 항목 없음',
    buttonDisabled: picked.length === 0 || exclusionsBroken, // 예외 목록이 깨졌으면 휴지통 이동을 막는다.
    trayTitle: usage ? `${percent}%` : '—',
    trayMenu,
    resultText: resultText(lastResult, home),
    minSize: minSizeView(minBytes, hidden),
    exclusions: exclusions.map((p) => ({ path: p, display: displayPath(p, home), locked: locked.has(pathKey(normalizePath(p, home))) })),
  };
}
