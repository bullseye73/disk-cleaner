// 감시 루프와 화면 상태. desktop API는 콜백으로 주입받아 Node에서 가짜로 테스트한다.
import { nextIntervalMs, isDuScanDue } from '../core/alerts.js';
import { MAIN_ID, evaluateVolumeAlerts, splitAlertState, joinAlertState, maxPercent } from '../core/volumes.js';
import { buildTree, pruneTrees, TREE_FORMAT } from '../core/tree.js';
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
    volumes: [], // 감시 중인 디스크(주 디스크 + USB). usage는 그중 주 디스크.
    launched: new Set(), // 이번 실행에서 알림 판단을 한 디스크 id(처음이면 실행 시 알림)
    trees: {}, treeBusy: null, treeFailed: {}, treeAttemptAt: {}, // 크기 트리와 측정 상태(디스크 id별)
    selectedId: MAIN_ID, treePath: null, // 고른 디스크와 트리맵에서 연 폴더
    entries: [], candidates: { recommended: [], review: [] }, selection: new Set(),
    trashed: [], // [{ path, t }] 휴지통으로 옮긴 경로와 시각
    exclusions: initialExclusions, checkExclusions: initialExclusions, exclusionsBroken: Boolean(exclusionsBroken), lastResult: null, lastCompactAt: null, scanning: false, trashing: false,
    lastDuAttemptAt: null, // 실패한 du도 포함: 실패해도 매 tick 다시 돌지 않게 한다.
    minBytes: normalizeMinBytes(minBytes), hidden: { count: 0, bytes: 0 }, // 최소 크기 기준과 그 때문에 숨긴 후보
    stopped: false, // 종료를 눌러 감시를 멈췄다: 확인·스캔 결과를 반영하지 않는다.
  };
  const duActivity = () => lastDuActivity(s.history, s.lastDuAttemptAt);
  // 확인 루프 세대: stop/resume 때 올린다. 예전 세대의 예약은 실행되어도 아무것도 하지 않는다.
  let gen = 0;
  let settingsSave = Promise.resolve(); // 설정 저장은 순서대로(마지막 값이 남게)
  let renderedKey = null;
  let scanRun = null; // 진행 중인 정리 측정(du). 크기 트리는 이것이 끝난 뒤에 돈다.
  const treeQueue = []; // 잴 디스크 id(순서대로 하나씩)
  let treeRun = null;
  let treeMeasure = null; // 지금 도는 트리 측정(du). 정리 측정은 이것이 끝난 뒤에 시작한다.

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
    setBadge(badgeText(maxPercent(s.volumes)));
  }

  const record = (rec) => {
    s.history.push(rec);
    store.appendRecord(rec).catch(warn('기록 저장'));
  };

  // df 측정(디스크 목록) → 기록 → 디스크별 알림 판단. 읽기 실패면 알림 판단을 건너뛰고 상태를 그대로 둔다.
  async function sampleUsage() {
    let volumes;
    try {
      volumes = await scanner.readVolumes();
    } catch (e) {
      if (s.stopped) return;
      s.usageFailed = true;
      s.appeared = []; // 이번 확인에서 새로 나타난 디스크는 없다(지난 값을 다시 쓰지 않게).
      warn('df')(e);
      return;
    }
    if (s.stopped) return; // 측정 중에 종료했으면 기록·알림을 남기지 않는다.
    const main = volumes.find((v) => v.main);
    const before = new Set(s.volumes.map((v) => v.id));
    const after = new Set(volumes.map((v) => v.id));
    s.appeared = volumes.filter((v) => !before.has(v.id)).map((v) => v.id);
    markGone([...before].filter((id) => !after.has(id)), now());
    s.volumes = volumes;
    s.usage = { totalBytes: main.totalBytes, usedBytes: main.usedBytes, availBytes: main.availBytes, percent: main.percent };
    s.usageFailed = false;
    // 고른 디스크를 뺐으면 주 디스크로 돌아간다.
    if (!volumes.some((v) => v.id === s.selectedId)) { s.selectedId = main.id; s.treePath = null; }
    const t = now();
    record(dfRecord(s.usage, t, volumes.filter((v) => !v.main)));
    const spike = detectSpike(s.history, t);
    const { state, messages, launched } = evaluateVolumeAlerts(s.alertState, volumes, { spike, launched: s.launched });
    s.launched = launched;
    if (JSON.stringify(state) !== JSON.stringify(s.alertState)) {
      s.alertState = state;
      store.saveState(joinAlertState(state)).catch(warn('알림 상태 저장'));
    }
    for (const m of messages) notify(m);
  }

  // 뺀 디스크: 트리에 마지막으로 본 시각을 남긴다(30일 정리를 뺀 시각부터 센다).
  function markGone(ids, t) {
    const gone = ids.filter((id) => s.trees[id]);
    if (!gone.length) return;
    s.trees = { ...s.trees, ...Object.fromEntries(gone.map((id) => [id, { ...s.trees[id], seen: t }])) };
    store.saveTrees(s.trees).catch(warn('크기 트리 저장'));
  }

  // ── 크기 트리: 디스크마다 du -a -d 2. 한 번에 하나씩, 정리 측정이 끝난 뒤에. ──
  const treeActivity = (id) => {
    const ts = [s.trees[id]?.t, s.treeAttemptAt[id]].filter(Number.isFinite);
    return ts.length ? Math.max(...ts) : null;
  };

  // force: 다시 스캔(기한과 관계없이). 그 밖에는 기한(6시간)이 지났거나 아직 없는 디스크만.
  // again: 이번 확인에서 새로 나타난 디스크 id. 그 트리가 일부만 측정이면 기한과 관계없이 다시 잰다.
  function enqueueTrees({ force = false, again = [] } = {}) {
    if (s.stopped) return treeRun;
    for (const v of s.volumes) {
      if (treeQueue.includes(v.id) || s.treeBusy === v.id) continue;
      const retry = again.includes(v.id) && s.trees[v.id]?.partial;
      if (force || retry || isDuScanDue(treeActivity(v.id), now())) treeQueue.push(v.id);
    }
    if (!treeRun && treeQueue.length) treeRun = runTrees().finally(() => { treeRun = null; });
    return treeRun;
  }

  const forgetAttempt = (id) => {
    const { [id]: _, ...rest } = s.treeAttemptAt;
    s.treeAttemptAt = rest;
  };

  async function runTrees() {
    while (treeQueue.length && !s.stopped) {
      while (scanRun) await scanRun.catch(() => {}); // 그사이 새로 시작한 정리 측정도 기다린다.
      const id = treeQueue.shift();
      const vol = s.volumes.find((v) => v.id === id);
      if (!vol || s.stopped) continue; // 그사이 뺀 디스크
      const g = gen;
      const root = vol.main ? home : vol.mount;
      s.treeBusy = id;
      s.treeAttemptAt = { ...s.treeAttemptAt, [id]: now() }; // 실패해도 다음 확인 때 바로 다시 돌지 않게
      refresh();
      try {
        treeMeasure = Promise.resolve(scanner.measureTree(root, { external: !vol.main }));
        const { entries, partial } = await treeMeasure.finally(() => { treeMeasure = null; });
        // 멈추기 전에 시작한 측정, 측정 중에 뺀 디스크의 측정은 버리고 시도로도 치지 않는다(다음에 다시 잰다).
        if (g !== gen || s.stopped || !s.volumes.some((v) => v.id === id)) { forgetAttempt(id); continue; }
        s.trees = { ...s.trees, [id]: { v: TREE_FORMAT, t: now(), root, partial: Boolean(partial), tree: buildTree(entries, root) } };
        const { [id]: _, ...rest } = s.treeFailed;
        s.treeFailed = rest;
        store.saveTrees(s.trees).catch(warn('크기 트리 저장'));
      } catch (e) {
        warn('크기 트리')(e);
        if (g === gen) s.treeFailed = { ...s.treeFailed, [id]: true };
      } finally {
        if (s.treeBusy === id) s.treeBusy = null;
      }
      refresh();
    }
  }

  // 정리 측정(du -sk). 진행 중이면 그 측정을 기다린다.
  function scan() {
    if (s.stopped) return Promise.resolve();
    if (!scanRun) scanRun = runScan().finally(() => { scanRun = null; });
    return scanRun;
  }

  async function runScan() {
    if (s.scanning || s.stopped) return;
    view.busy?.(true);
    // 트리 측정과 du를 겹쳐 돌리지 않는다. 기다리는 동안은 "스캔 중"으로 치지 않는다(다른 판단을 막지 않게).
    while (treeMeasure) await treeMeasure.catch(() => {});
    if (s.stopped) { view.busy?.(false); return; }
    s.scanning = true;
    const startedAt = now();
    s.lastDuAttemptAt = startedAt;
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
    // 지금 보이는 디스크는 마지막으로 본 시각을 남기고, 30일 넘게 보이지 않은 디스크의 트리는 지운다.
    const { trees, changed } = pruneTrees(s.trees, s.volumes.map((v) => v.id), t);
    if (changed) {
      s.trees = trees;
      store.saveTrees(trees).catch(warn('크기 트리 저장'));
    }
  }

  const scheduleTick = () => {
    const g = gen;
    schedule(() => tick(g), nextIntervalMs(maxPercent(s.volumes) ?? 0)); // 감시 중인 디스크 중 가장 높은 사용률 기준
  };

  async function tick(g = gen) {
    if (s.stopped || g !== gen) return; // 멈췄거나 예전 세대의 예약이면 아무것도 하지 않는다.
    try {
      await sampleUsage();
      maybeCompact();
      refresh();
      // du는 오래 걸리므로 기다리지 않는다. 끝나면 scan()이 다시 그린다.
      if (!s.scanning && isDuScanDue(duActivity(), now())) scan().catch(warn('du'));
      enqueueTrees({ again: s.appeared ?? [] })?.catch(warn('크기 트리')); // 새로 꽂은 디스크·기한이 지난 트리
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
    async onRescan() {
      const scanning = scan();
      const trees = enqueueTrees({ force: true });
      await scanning;
      await trees;
    },
    onSelectVolume(id) {
      if (!s.volumes.some((v) => v.id === id) || id === s.selectedId) return;
      s.selectedId = id;
      s.treePath = null;
      refresh();
    },
    // 트리맵에서 폴더로 들어가기(null = 맨 위).
    onOpenFolder(path) {
      s.treePath = path ?? null;
      refresh();
    },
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
      // 휴지통 이동은 주 디스크 정리 목록에서만. USB 디스크를 고른 동안에는 아무것도 하지 않는다.
      if (s.selectedId !== MAIN_ID) return;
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
    s.alertState = splitAlertState(await store.loadState());
    try { s.trees = await store.loadTrees(); } catch (e) { warn('크기 트리 읽기')(e); }
    s.history = await store.loadHistory();
    s.entries = latestDuEntries(s.history);
    await resolveCheckExclusions();
    await sampleUsage();
    maybeCompact(); // 첫 확인 뒤에: 지금 보이는 디스크를 알아야 트리 정리가 맞다.
    recompute();
    refresh();
    // du는 몇 분 걸릴 수 있으므로 df 감시를 먼저 예약한다.
    const scanning = isDuScanDue(duActivity(), now()) ? scan() : null;
    const trees = enqueueTrees({ again: s.volumes.map((v) => v.id) }); // 일부만 측정된 트리는 기한과 관계없이 다시 잰다.
    scheduleTick();
    await scanning;
    await trees;
  }

  // 창을 열 때(트레이 "앱 열기"): 마지막 du 활동이 1시간보다 오래됐으면 스캔한다.
  async function onWindowOpen() {
    if (shouldScanOnOpen({ lastActivity: duActivity(), now: now(), scanning: s.scanning })) await scan();
  }

  // 종료: 감시를 멈춘다(돌고 있는 du는 끝나도 반영하지 않는다).
  function stop() { s.stopped = true; gen += 1; treeQueue.length = 0; }

  // 다시 시작: 화면을 처음부터 그리고 바로 한 번 확인한 뒤 예약을 이어 간다.
  async function resume() {
    if (!s.stopped) return;
    s.stopped = false;
    gen += 1;
    renderedKey = null;
    await tick(gen);
  }

  // 화면 모드(팝오버·전체)를 바꿀 때: 내용이 같아도 전체를 다시 그린다.
  function redraw() { renderedKey = null; refresh(); }

  return { start, handlers, onWindowOpen, refresh, redraw, stop, resume };
}
