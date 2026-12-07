// 앱 연결에 쓰는 순수 판단 함수. desktop API·DOM 접근 없음(Node 테스트 대상).
import { isUnder } from '../core/paths.js';

const DAY_MS = 86400e3;

export const USAGE_ERROR_TEXT = '디스크 사용량을 읽지 못했습니다';

// 기존 필드는 주 디스크. 다른 디스크가 있으면 vols에 { id, percent, usedBytes } 로 붙인다(없으면 예전 모양).
export function dfRecord(usage, t, others = []) {
  const rec = { t, kind: 'df', percent: usage.percent, usedBytes: usage.usedBytes, availBytes: usage.availBytes };
  if (others.length) rec.vols = others.map((v) => ({ id: v.id, percent: v.percent, usedBytes: v.usedBytes }));
  return rec;
}

export const duRecord = (entries, t) => ({ t, kind: 'du', entries });

const latestDu = (history) =>
  (history ?? []).filter((r) => r?.kind === 'du').reduce((a, r) => (!a || r.t > a.t ? r : a), null);

export const lastDuAt = (history) => latestDu(history)?.t ?? null;

export const latestDuEntries = (history) => latestDu(history)?.entries ?? [];

// 마지막 du 기록과 마지막 du 시도(실패 포함) 중 늦은 시각. 둘 다 없으면 null.
export function lastDuActivity(history, attemptAt) {
  const t = lastDuAt(history);
  if (t == null) return attemptAt ?? null;
  return attemptAt == null ? t : Math.max(t, attemptAt);
}

const OPEN_SCAN_MS = 3600e3;
// 창을 열 때 du: 스캔 중이 아니고 마지막 du 활동이 1시간보다 오래됐으면.
export const shouldScanOnOpen = ({ lastActivity, now, scanning }) =>
  !scanning && (lastActivity == null || now - lastActivity > OPEN_SCAN_MS);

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

const TRAY_ACTIONS = { open: 'onOpen', quit: 'onQuit' };

export function trayOptions(vm, icon, handlers) {
  return {
    icon,
    iconIsTemplate: true,
    title: vm.trayTitle,
    toolTip: 'Disk Cleaner',
    menu: vm.trayMenu.map((m) => {
      const click = handlers[TRAY_ACTIONS[m.action]];
      return click ? { label: m.label, enabled: true, click } : { label: m.label, enabled: false };
    }),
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
    off: FEATURES.filter(([n]) => s[n] !== 'granted').map(([, label]) => label),
    anyDenied: PERMISSIONS.some((n) => s[n] === 'denied'),
  };
}

export const isCompactDue = (lastAt, now) => lastAt == null || now - lastAt >= DAY_MS;

// 전체 다시 그리기가 필요한지 판단하는 키. df 갱신(usage·history)은 포함하지 않는다.
// 디스크 목록(id·이름), 고른 디스크·폴더, 트리 측정 상태도 넣는다. 사용률은 넣지 않는다(updateLive가 맡는다).
export const renderKey = ({ candidates, selection, exclusions, lastResult, minBytes = null, hidden = null,
  volumes = [], selectedId = null, treePath = null, treeBusy = null, trees = {}, treeFailed = {} }) => JSON.stringify([
  volumes.map((v) => [v.id, v.name]),
  selectedId,
  treePath,
  treeBusy,
  Object.entries(trees).map(([id, r]) => [id, r.t, r.partial]).sort(),
  Object.keys(treeFailed).filter((id) => treeFailed[id]).sort(),
  allOf(candidates).map((c) => [c.path, c.bytes, c.growthBytes ?? null, c.locked, c.tier]),
  [...selection].sort(),
  exclusions,
  lastResult,
  minBytes,
  hidden,
]);

export const withUsageError = (vm, failed) =>
  (failed ? { ...vm, usageError: USAGE_ERROR_TEXT, header: { ...vm.header, freeText: USAGE_ERROR_TEXT } } : vm);

export const trashCandidates = (candidates, selection) =>
  allOf(candidates).map((c) => ({ ...c, checked: selection.has(c.path) }));

// 키가 바뀔 때만 fn을 부른다(트레이·배지를 같은 값으로 반복 설정하지 않게).
// fn이 성공한 뒤에만 키를 기록하므로, 실패한 호출은 다음에 다시 시도한다.
export function dedupe(fn, keyOf = JSON.stringify) {
  let last;
  let pending; // 진행 중인 호출의 키: 끝나기 전에 같은 값이 와도 다시 부르지 않는다.
  const call = async (value) => {
    const k = keyOf(value);
    if (k === last || k === pending) return;
    pending = k;
    try {
      await fn(value);
      last = k;
    } finally {
      if (pending === k) pending = undefined;
    }
  };
  // 바깥에서 대상이 지워졌을 때(예: tray.remove) 다음 호출이 다시 그리도록 기억을 지운다.
  call.reset = () => { last = undefined; pending = undefined; };
  return call;
}
