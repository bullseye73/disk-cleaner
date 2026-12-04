// 앱 연결에 쓰는 순수 판단 함수. desktop API·DOM 접근 없음(Node 테스트 대상).
import { isUnder } from '../core/paths.js';

const DAY_MS = 86400e3;

export const USAGE_ERROR_TEXT = '디스크 사용량을 읽지 못했습니다';

export const dfRecord = (usage, t) =>
  ({ t, kind: 'df', percent: usage.percent, usedBytes: usage.usedBytes, availBytes: usage.availBytes });

export const duRecord = (entries, t) => ({ t, kind: 'du', entries });

const latestDu = (history) =>
  (history ?? []).filter((r) => r?.kind === 'du').reduce((a, r) => (!a || r.t > a.t ? r : a), null);

export const lastDuAt = (history) => latestDu(history)?.t ?? null;

export const latestDuEntries = (history) => latestDu(history)?.entries ?? [];

// 옮긴 경로(와 그 하위)를 목록에서 뺀다. 경로 비교는 대소문자를 무시한다.
export const dropPaths = (list, paths) =>
  paths.length === 0 ? list : list.filter((e) => !paths.some((p) => isUnder(e.path, p)));

const allOf = (c) => (c ? [...c.recommended, ...c.review] : []);

// 다시 분류한 뒤의 선택: 이전에도 있던 후보는 사용자 선택을 유지하고, 새 후보는 checked 기본값을 쓴다.
export function nextSelection(prevSelection, prevCandidates, nextCandidates) {
  const known = new Set(allOf(prevCandidates).map((c) => c.path));
  const out = new Set();
  for (const c of allOf(nextCandidates)) {
    if (c.locked) continue;
    if (known.has(c.path) ? prevSelection.has(c.path) : c.checked) out.add(c.path);
  }
  return out;
}

export const badgeText = (percent) => (Number.isFinite(percent) && percent >= 90 ? `${percent}%` : '');

export function trayOptions(vm, icon, { onOpen }) {
  return {
    icon,
    iconIsTemplate: true,
    title: vm.trayTitle,
    toolTip: 'Disk Cleaner',
    menu: vm.trayMenu.map((m) => (m.action === 'open'
      ? { label: m.label, enabled: true, click: onOpen }
      : { label: m.label, enabled: false })),
  };
}

const FEATURES = [
  ['full-access', '디스크 검사와 정리'],
  ['notifications', '알림'],
  ['menu-bar', '메뉴바 표시'],
];
export const PERMISSIONS = FEATURES.map(([name]) => name);

// permissions.state() 결과 → 무엇을 요청하고, 무엇이 꺼지는지.
export function permissionPlan(states) {
  const s = states ?? {};
  const granted = (n) => s[n] === 'granted';
  return {
    toRequest: PERMISSIONS.filter((n) => s[n] === 'prompt'),
    canScan: granted('full-access'),
    notifications: granted('notifications'),
    menuBar: granted('menu-bar'),
    off: FEATURES.filter(([n]) => s[n] !== 'granted' && s[n] !== 'prompt').map(([, label]) => label),
    anyDenied: PERMISSIONS.some((n) => s[n] === 'denied'),
  };
}

export const isCompactDue = (lastAt, now) => lastAt == null || now - lastAt >= DAY_MS;

// 전체 다시 그리기가 필요한지 판단하는 키. df 갱신(usage·history)은 포함하지 않는다.
export const renderKey = ({ candidates, selection, exclusions, lastResult }) => JSON.stringify([
  allOf(candidates).map((c) => [c.path, c.bytes, c.growthBytes ?? null, c.locked, c.tier]),
  [...selection].sort(),
  exclusions,
  lastResult,
]);

export const withUsageError = (vm, failed) =>
  (failed ? { ...vm, header: { ...vm.header, freeText: USAGE_ERROR_TEXT } } : vm);

export const trashCandidates = (candidates, selection) =>
  allOf(candidates).map((c) => ({ ...c, checked: selection.has(c.path) }));

// 키가 바뀔 때만 fn을 부른다(트레이·배지를 같은 값으로 반복 설정하지 않게).
export function dedupe(fn, keyOf = JSON.stringify) {
  let last;
  return (value) => {
    const k = keyOf(value);
    if (k === last) return;
    last = k;
    return fn(value);
  };
}
