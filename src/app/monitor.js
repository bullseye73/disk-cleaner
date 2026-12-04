// 감시 루프와 화면 상태. desktop API는 콜백으로 주입받아 Node에서 가짜로 테스트한다.
import { evaluateAlerts, nextIntervalMs, isDuScanDue } from '../core/alerts.js';
import { findGrowth, detectSpike, pruneHistory } from '../core/growth.js';
import { classify } from '../core/rules.js';
import { applyMinSize, normalizeMinBytes } from '../core/threshold.js';
import { addExclusion, removeExclusion } from '../core/paths.js';
import { buildViewModel } from '../ui/view-model.js';
import {
  dfRecord, duRecord, lastDuActivity, latestDuEntries, dropPaths, nextSelection, badgeText,
  isCompactDue, renderKey, withUsageError, trashCandidates, shouldScanOnOpen,
} from './logic.js';

export const EXCLUSIONS_BROKEN_TEXT =
  '예외 폴더 목록 파일(exclusions.json)이 손상되어 휴지통 이동을 멈췄습니다 — 예외 폴더를 다시 추가하거나 저장하면 기존 파일을 백업한 뒤 다시 사용할 수 있습니다.';

const warn = (what) => (e) => console.warn(`[disk-cleaner] ${what}: ${e?.message ?? e}`);

export function createMonitor({
  home, rules, minBytes, exclusions: initialExclusions, exclusionsBroken = false, store, scanner,
  resolveExclusions = async (list) => list, // 예외 + realpath 결과. 저장은 입력한 경로로 한다.
  notify, setTray, setBadge, view, trash, reveal, onQuit = () => {},
  now = () => Date.now(), schedule = (fn, ms) => setTimeout(fn, ms),
}) {
  const s = {
    usage: null, usageFailed: false, history: [], alertState: null,
    entries: [], candidates: { recommended: [], review: [] }, selection: new Set(),
    trashed: [], // [{ path, t }] 휴지통으로 옮긴 경로와 시각
    exclusions: initialExclusions, checkExclusions: initialExclusions, exclusionsBroken: Boolean(exclusionsBroken), lastResult: null, lastCompactAt: null, scanning: false, trashing: false,
    lastDuAttemptAt: null, // 실패한 du도 포함: 실패해도 매 tick 다시 돌지 않게 한다.
    launchPending: true, // 이번 실행에서 처음 성공한 df가 "실행 시 알림"으로 판단된다.
    minBytes: normalizeMinBytes(minBytes), hidden: { count: 0, bytes: 0 }, // 최소 크기 기준과 그 때문에 숨긴 후보
    stopped: false, // 종료를 눌러 감시를 멈췄다: 확인·스캔 결과를 반영하지 않는다.
  };
  const duActivity = () => lastDuActivity(s.history, s.lastDuAttemptAt);
  // 확인 루프 세대: stop/resume 때 올린다. 예전 세대의 예약은 실행되어도 아무것도 하지 않는다.
  let gen = 0;
  let settingsSave = Promise.resolve(); // 설정 저장은 순서대로(마지막 값이 남게)
  let renderedKey = null;

  function recompute() {
    const trashed = s.trashed.map((x) => x.path);
    const growth = dropPaths(findGrowth(s.history, now()), trashed);
    const classified = classify({ entries: dropPaths(s.entries, trashed), growth, rules, exclusions: s.checkExclusions, home, exclusionsBroken: s.exclusionsBroken });
    // 기준 미만은 여기서 빼므로 선택·합계·휴지통 이동 대상에도 들어가지 않는다.
    const { candidates: next, hidden } = applyMinSize(classified, s.minBytes);
    s.hidden = hidden;
    s.selection = nextSelection(s.selection, s.candidates, next);
    s.candidates = next;
  }

  function refresh() {
    if (s.stopped) return;
    const vm = withUsageError(buildViewModel({ ...s, home, now: now() }), s.usageFailed);
    const key = renderKey(s);
    if (key !== renderedKey) {
      renderedKey = key;
      view.full(vm, handlers);
    } else {
      view.live(vm);
    }
    view.notice?.(s.exclusionsBroken ? EXCLUSIONS_BROKEN_TEXT : null);
    setTray(vm);
    setBadge(badgeText(s.usage?.percent));
  }

  const record = (rec) => {
    s.history.push(rec);
    store.appendRecord(rec).catch(warn('기록 저장'));
  };

  // df 측정 → 기록 → 알림 판단. 읽기 실패면 알림 판단을 건너뛰고 상태를 그대로 둔다.
  async function sampleUsage() {
    let usage;
    try {
      usage = await scanner.readUsage();
    } catch (e) {
      if (s.stopped) return;
      s.usageFailed = true;
      warn('df')(e);
      return;
    }
    if (s.stopped) return; // 측정 중에 종료했으면 기록·알림을 남기지 않는다.
    s.usage = usage;
    s.usageFailed = false;
    const t = now();
    record(dfRecord(s.usage, t));
    const spike = detectSpike(s.history, t);
    const { state, messages } = evaluateAlerts(s.alertState, { ...s.usage, spike }, { isLaunch: s.launchPending });
    s.launchPending = false;
    if (JSON.stringify(state) !== JSON.stringify(s.alertState)) {
      s.alertState = state;
      store.saveState(state).catch(warn('알림 상태 저장'));
    }
    for (const m of messages) notify(m);
  }

  async function scan() {
    if (s.scanning || s.stopped) return;
    s.scanning = true;
    const startedAt = now();
    s.lastDuAttemptAt = startedAt;
    view.busy?.(true);
    try {
      const { entries } = await scanner.measure(rules);
      s.entries = entries;
      // 스캔 시작 뒤(또는 같은 시각)에 옮긴 경로는 이번 측정에 남아 있을 수 있으므로 계속 뺀다.
      s.trashed = s.trashed.filter((x) => x.t >= startedAt);
      record(duRecord(entries, now()));
    } catch (e) {
      warn('du')(e);
    } finally {
      s.scanning = false;
      view.busy?.(false);
    }
    recompute();
    refresh();
  }

  function maybeCompact() {
    const t = now();
    if (!isCompactDue(s.lastCompactAt, t)) return;
    s.lastCompactAt = t;
    s.history = pruneHistory(s.history, t);
    store.compactHistory(t).catch(warn('기록 정리'));
  }

  const scheduleTick = () => {
    const g = gen;
    schedule(() => tick(g), nextIntervalMs(s.usage?.percent ?? 0));
  };

  async function tick(g = gen) {
    if (s.stopped || g !== gen) return; // 멈췄거나 예전 세대의 예약이면 아무것도 하지 않는다.
    try {
      await sampleUsage();
      maybeCompact();
      refresh();
      // du는 오래 걸리므로 기다리지 않는다. 끝나면 scan()이 다시 그린다.
      if (!s.scanning && isDuScanDue(duActivity(), now())) scan().catch(warn('du'));
    } catch (e) {
      warn('tick')(e);
    } finally {
      if (!s.stopped && g === gen) scheduleTick();
    }
  }

  // 분류에 쓸 예외: 입력한 경로와 그 실제 경로. 실패하면 입력한 경로만 쓴다.
  async function resolveCheckExclusions() {
    const list = s.exclusions;
    let resolved = list;
    try { resolved = await resolveExclusions(list); } catch (e) { warn('예외 경로 해석')(e); }
    if (s.exclusions === list) s.checkExclusions = resolved;
  }

  async function updateExclusions(list) {
    s.exclusions = list;
    s.checkExclusions = list;
    await resolveCheckExclusions();
    try {
      await store.saveExclusions(list, { backupBroken: s.exclusionsBroken }); // 깨진 파일은 store가 백업한 뒤 새로 쓴다.
      s.exclusionsBroken = false;
    } catch (e) {
      warn('예외 저장')(e);
    }
    recompute();
    refresh();
  }

  const handlers = {
    onToggle(path) {
      if (s.selection.has(path)) s.selection.delete(path);
      else s.selection.add(path);
      s.selection = new Set(s.selection);
      refresh();
    },
    onReveal: (path) => reveal(path),
    onAddExclusion: (path) => updateExclusions(addExclusion(s.exclusions, path, home)),
    onRemoveExclusion: (path) => updateExclusions(removeExclusion(s.exclusions, path, home)),
    onRescan: () => scan(),
    onQuit: () => onQuit(),
    async onMinSize(bytes) {
      const minBytes = normalizeMinBytes(bytes);
      s.minBytes = minBytes;
      recompute();
      refresh();
      settingsSave = settingsSave.then(() => store.saveSettings({ minBytes })).catch(warn('설정 저장'));
      await settingsSave;
    },
    async onTrash() {
      if (s.trashing) return;
      // 예외 목록을 읽지 못했으면 무엇이 보호 대상인지 모르므로 아무것도 옮기지 않는다(fail closed).
      if (s.exclusionsBroken) { refresh(); return; }
      s.trashing = true;
      try {
        const result = await trash(trashCandidates(s.candidates, s.selection), { exclusions: s.exclusions, home });
        s.lastResult = result;
        const t = now();
        s.trashed = [...s.trashed, ...result.moved.map((m) => ({ path: m.path, t }))];
        await sampleUsage();
        recompute();
        refresh();
      } catch (e) {
        warn('휴지통 이동')(e);
      } finally {
        s.trashing = false;
      }
    },
  };

  async function start() {
    s.alertState = await store.loadState();
    s.history = await store.loadHistory();
    s.entries = latestDuEntries(s.history);
    await resolveCheckExclusions();
    maybeCompact();
    await sampleUsage();
    recompute();
    refresh();
    // du는 몇 분 걸릴 수 있으므로 df 감시를 먼저 예약한다.
    const scanning = isDuScanDue(duActivity(), now()) ? scan() : null;
    scheduleTick();
    await scanning;
  }

  // 창을 열 때(트레이 "앱 열기"): 마지막 du 활동이 1시간보다 오래됐으면 스캔한다.
  async function onWindowOpen() {
    if (shouldScanOnOpen({ lastActivity: duActivity(), now: now(), scanning: s.scanning })) await scan();
  }

  // 종료: 감시를 멈춘다(돌고 있는 du는 끝나도 반영하지 않는다).
  function stop() { s.stopped = true; gen += 1; }

  // 다시 시작: 화면을 처음부터 그리고 바로 한 번 확인한 뒤 예약을 이어 간다.
  async function resume() {
    if (!s.stopped) return;
    s.stopped = false;
    gen += 1;
    renderedKey = null;
    await tick(gen);
  }

  return { start, handlers, onWindowOpen, refresh, stop, resume };
}
