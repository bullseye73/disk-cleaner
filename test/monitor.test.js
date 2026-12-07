import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMonitor } from '../src/app/monitor.js';
import { USAGE_ERROR_TEXT } from '../src/app/logic.js';
import { initialAlertState } from '../src/core/alerts.js';
import { GiB } from '../src/core/format.js';

const HOME = '/Users/u';
const NPM = `${HOME}/.npm/_cacache`;
const RULES = { rules: [{ pattern: '~/.npm/_cacache', tier: 'safe', label: 'npm 캐시' }] };
const NOW = 1_800_000_000_000;
const usageAt = (percent) => ({ totalBytes: 100 * GiB, usedBytes: percent * GiB, availBytes: (100 - percent) * GiB, percent });

const mainV = (u) => ({ id: 'main', name: 'Macintosh HD', mount: '/System/Volumes/Data', device: '/dev/disk3s1', bus: 'internal', main: true, ...u });
const usbV = (percent, o = {}) => ({ id: 'U1', name: 'HDD_1T', mount: '/Volumes/HDD_1T', device: '/dev/disk5s1', bus: 'usb', main: false, ...usageAt(percent), ...o });
const asVolumes = (u) => (Array.isArray(u) ? u : [mainV(u)]);

function setup({ trees, measureTree, readUsage, minBytes, measure, rules = RULES, resolveExclusions, exclusionsBroken, saveExclusionsError, usages = [usageAt(94)], history = [], state = initialAlertState(), entries = [{ path: NPM, bytes: 2 * GiB }], trashResult, measureError, clock = { t: NOW } } = {}) {
  const calls = { trees: [], saveTrees: [], notify: [], full: [], live: [], tray: [], badge: [], measure: 0, readUsage: 0, saveState: [], saveExclusions: [], saveSettings: [], append: [], compact: 0, trash: [], scheduled: [], notice: [] };
  const queue = [...usages];
  const scanner = {
    async readVolumes() { calls.readUsage++; if (readUsage) return asVolumes(await readUsage()); const u = queue.length > 1 ? queue.shift() : queue[0]; if (u instanceof Error) throw u; return asVolumes(u); },
    async measureTree(root, opts) {
      calls.trees.push(root);
      if (measureTree) return measureTree(root, opts);
      return { entries: [{ path: `${root}/a`, bytes: GiB }, { path: root, bytes: 2 * GiB }], partial: false };
    },
    async measure() { calls.measure++; if (measureError) throw measureError; return measure ? measure() : { entries }; },
  };
  const store = {
    async loadState() { return state; },
    async loadTrees() { return trees ?? {}; },
    async saveTrees(t) { calls.saveTrees.push(t); },
    async loadHistory() { return history; },
    async appendRecord(r) { calls.append.push(r); },
    async compactHistory() { calls.compact++; },
    async saveState(s) { calls.saveState.push(s); },
    async saveSettings(v) { calls.saveSettings.push(v); },
    async saveExclusions(l, o) { calls.saveExclusions.push(l); calls.saveOpts = [...(calls.saveOpts ?? []), o]; if (saveExclusionsError) throw saveExclusionsError; },
  };
  const m = createMonitor({
    home: HOME, rules, minBytes, exclusions: [], exclusionsBroken, resolveExclusions, store, scanner,
    notify: (b) => calls.notify.push(b),
    setTray: (vm) => calls.tray.push(vm.trayTitle),
    setBadge: (t) => calls.badge.push(t),
    view: { full: (vm, handlers) => calls.full.push({ vm, handlers }), live: (vm) => calls.live.push(vm), busy: () => {}, notice: (t) => calls.notice.push(t) },
    trash: async (cands, opts) => { calls.trash.push({ cands, opts }); return trashResult ?? { moved: [], failed: [] }; },
    reveal: () => {},
    now: () => clock.t,
    schedule: (fn, ms) => calls.scheduled.push({ fn, ms }),
  });
  return { m, calls };
}

const lastFull = (calls) => calls.full[calls.full.length - 1];

test('시작: 실행 알림, 상태 저장, du 측정, 추천 후보 체크, 배지·트레이, 10초 뒤 다음 확인', async () => {
  const { m, calls } = setup();
  await m.start();
  assert.equal(calls.notify.length, 1);
  assert.match(calls.notify[0], /90%를 넘었습니다/);
  assert.deepEqual(calls.saveState, [{ notifiedLevel: 90, spikeActive: false }]);
  assert.equal(calls.measure, 1);
  assert.deepEqual(calls.append.map((r) => r.kind), ['df', 'du']);
  const vm = lastFull(calls).vm;
  assert.equal(vm.recommended[0].path, NPM);
  assert.equal(vm.recommended[0].selected, true);
  assert.equal(calls.badge.at(-1), '94%');
  assert.equal(calls.tray.at(-1), '94%');
  assert.equal(calls.scheduled.at(-1).ms, 10000);
  assert.equal(calls.compact, 1);
});

test('시작: 최근 du 기록이 있으면 측정하지 않고 그 스냅샷으로 분류한다', async () => {
  const history = [{ t: NOW - 3600e3, kind: 'du', entries: [{ path: NPM, bytes: GiB }] }];
  const { m, calls } = setup({ usages: [usageAt(70)], history });
  await m.start();
  assert.equal(calls.measure, 0);
  assert.equal(lastFull(calls).vm.recommended[0].path, NPM);
  assert.equal(calls.notify.length, 0);
  assert.equal(calls.badge.at(-1), '');
  assert.equal(calls.scheduled.at(-1).ms, 600000);
});

test('tick: df만 바뀌면 전체 다시 그리지 않고 updateLive만', async () => {
  const { m, calls } = setup({ usages: [usageAt(80), usageAt(81)] });
  await m.start();
  const fulls = calls.full.length;
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.full.length, fulls);
  assert.equal(calls.live.at(-1).header.percentText, '81%');
  assert.equal(calls.tray.at(-1), '81%');
});

test('tick: df 읽기 실패면 알림 판단을 건너뛰고 헤더에 안내, 상태 유지, 다음 tick 예약', async () => {
  const { m, calls } = setup({ usages: [usageAt(94), new Error('df 출력에 데이터 줄이 없습니다')] });
  await m.start();
  const saves = calls.saveState.length;
  const notes = calls.notify.length;
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.saveState.length, saves);
  assert.equal(calls.notify.length, notes);
  assert.equal(calls.live.at(-1).header.freeText, USAGE_ERROR_TEXT);
  assert.equal(calls.scheduled.length, 2);
  assert.equal(calls.scheduled.at(-1).ms, 10000, '마지막 사용률 기준 간격');
});

test('tick: 새로 95%를 넘으면 한 번 알리고 상태를 저장한다', async () => {
  const { m, calls } = setup({ usages: [usageAt(94), usageAt(96), usageAt(96)] });
  await m.start();
  await calls.scheduled.at(-1).fn();
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.notify.length, 2);
  assert.match(calls.notify[1], /95%를 넘었습니다/);
  assert.deepEqual(calls.saveState.at(-1), { notifiedLevel: 95, spikeActive: false });
  assert.equal(calls.saveState.length, 2, '바뀌지 않은 상태는 다시 저장하지 않는다');
});

test('예외 추가: 저장하고, 새 du 없이 다시 분류해 목록에서 뺀다', async () => {
  const { m, calls } = setup();
  await m.start();
  await lastFull(calls).handlers.onAddExclusion('~/.npm');
  assert.equal(calls.measure, 1);
  assert.deepEqual(calls.saveExclusions.at(-1), [`${HOME}/.npm`]);
  const vm = lastFull(calls).vm;
  assert.equal(vm.recommended.length, 0);
  assert.equal(vm.exclusions.length, 1);
  await lastFull(calls).handlers.onRemoveExclusion(`${HOME}/.npm`);
  assert.equal(lastFull(calls).vm.recommended.length, 1);
});

test('선택 토글은 전체 다시 그린다', async () => {
  const { m, calls } = setup();
  await m.start();
  const fulls = calls.full.length;
  lastFull(calls).handlers.onToggle(NPM);
  assert.equal(calls.full.length, fulls + 1);
  assert.equal(lastFull(calls).vm.recommended[0].selected, false);
});

test('휴지통: 선택 항목을 넘기고, 결과 표시, 다시 측정, 옮긴 경로를 목록에서 뺀다', async () => {
  const { m, calls } = setup({ usages: [usageAt(94), usageAt(92)], trashResult: { moved: [{ path: NPM, bytes: 2 * GiB }], failed: [] } });
  await m.start();
  const reads = calls.readUsage;
  await lastFull(calls).handlers.onTrash();
  assert.deepEqual(calls.trash[0].cands.map((c) => [c.path, c.checked]), [[NPM, true]]);
  assert.equal(calls.trash[0].opts.home, HOME);
  assert.equal(calls.readUsage, reads + 1);
  const vm = lastFull(calls).vm;
  assert.equal(vm.recommended.length, 0);
  assert.match(vm.resultText, /1개 2.0GB를 휴지통으로 옮겼습니다/);
  assert.equal(vm.header.percentText, '92%');
});

test('다시 스캔: du를 다시 측정한다', async () => {
  const { m, calls } = setup();
  await m.start();
  await lastFull(calls).handlers.onRescan();
  assert.equal(calls.measure, 2);
});

test('du 실패 후 다음 tick에서 du를 다시 돌리지 않는다', async () => {
  const { m, calls } = setup({ measureError: new Error('EAGAIN') });
  await m.start();
  assert.equal(calls.measure, 1);
  await calls.scheduled.at(-1).fn();
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.measure, 1);
});

test('첫 df가 실패하면 처음 성공한 측정이 실행 시 알림으로 판단된다', async () => {
  const state = { notifiedLevel: 90, spikeActive: false }; // 지난 실행에서 이미 알림
  const { m, calls } = setup({ usages: [new Error('df'), usageAt(94), usageAt(94)], state });
  await m.start();
  assert.equal(calls.notify.length, 0);
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.notify.length, 1, '실행 시 알림은 다시 알린다');
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.notify.length, 1, '이후 같은 단계는 다시 알리지 않는다');
});

test('창 열기: 마지막 du가 1시간보다 오래됐을 때만 스캔한다', async () => {
  const clock = { t: NOW };
  const { m, calls } = setup({ clock });
  await m.start();
  assert.equal(calls.measure, 1);
  clock.t += 30 * 60e3;
  await m.onWindowOpen();
  assert.equal(calls.measure, 1);
  clock.t += 31 * 60e3;
  await m.onWindowOpen();
  assert.equal(calls.measure, 2);
});

test('예외 파일이 깨졌으면 안내를 보이고 추천도 선택하지 않다가, 저장(백업)에 성공하면 해제한다', async () => {
  const { m, calls } = setup({ exclusionsBroken: true });
  await m.start();
  assert.match(calls.notice.at(-1), /exclusions\.json.*손상/);
  assert.equal(lastFull(calls).vm.recommended[0].selected, false);
  await lastFull(calls).handlers.onAddExclusion('~/x');
  assert.equal(calls.notice.at(-1), null);
});

test('예외 파일이 깨진 상태에서 저장이 실패하면 안내와 fail closed를 유지한다', async () => {
  const orig = console.warn; console.warn = () => {};
  try {
    const { m, calls } = setup({ exclusionsBroken: true, saveExclusionsError: new Error('EACCES') });
    await m.start();
    await lastFull(calls).handlers.onAddExclusion('~/x');
    assert.match(calls.notice.at(-1), /exclusions\.json.*손상/);
    assert.equal(lastFull(calls).vm.recommended[0].selected, false);
  } finally { console.warn = orig; }
});

test('예외 파일이 정상이면 안내는 null', async () => {
  const { m, calls } = setup();
  await m.start();
  assert.equal(calls.notice.at(-1), null);
});

test('예외 추가: 입력한 경로를 저장하고, 분류에는 실제 경로(resolveExclusions)도 쓴다', async () => {
  const real = `${HOME}/work/npm`;
  const entries = [{ path: `${real}/_cacache`, bytes: GiB }];
  const { m, calls } = setup({ entries, rules: { rules: [{ pattern: '~/work/npm/_cacache', tier: 'safe', label: 'x' }] },
    resolveExclusions: async (list) => [...list, ...list.filter((p) => p === `${HOME}/.npm`).map(() => real)] });
  await m.start();
  assert.equal(lastFull(calls).vm.recommended.length, 1);
  await lastFull(calls).handlers.onAddExclusion('~/.npm');
  assert.deepEqual(calls.saveExclusions.at(-1), [`${HOME}/.npm`]);
  assert.deepEqual(lastFull(calls).vm.exclusions.map((e) => e.path), [`${HOME}/.npm`]);
  assert.equal(lastFull(calls).vm.recommended.length, 0);
});

test('휴지통 전에 시작해 뒤에 끝난 스캔은 옮긴 경로를 되살리지 않는다', async () => {
  const clock = { t: NOW };
  const history = [{ t: NOW - 3600e3, kind: 'du', entries: [{ path: NPM, bytes: GiB }] }];
  let release;
  let gated = false;
  const measure = () => (gated ? new Promise((r) => { release = r; }) : { entries: [{ path: NPM, bytes: GiB }] });
  const { m, calls } = setup({ clock, history, measure, trashResult: { moved: [{ path: NPM, bytes: GiB }], failed: [] } });
  await m.start();
  assert.equal(lastFull(calls).vm.recommended.length, 1);
  gated = true;
  const scanning = lastFull(calls).handlers.onRescan(); // 스캔 시작(NOW)
  clock.t += 1000;
  await lastFull(calls).handlers.onTrash(); // 스캔 도중 휴지통 이동(NOW+1s)
  assert.equal(lastFull(calls).vm.recommended.length, 0);
  release({ entries: [{ path: NPM, bytes: GiB }] }); // 휴지통 전에 잰 결과
  await scanning;
  assert.equal(lastFull(calls).vm.recommended.length, 0, '옮긴 경로가 되살아나면 안 된다');
  // 휴지통 뒤에 시작한 스캔은 새 측정이므로 그대로 쓴다.
  gated = false;
  clock.t += 1000;
  await lastFull(calls).handlers.onRescan();
  assert.equal(lastFull(calls).vm.recommended.length, 1);
});

test('예외 파일이 깨졌으면 휴지통 이동을 막고(아무것도 옮기지 않음) 안내한다, 저장 성공 뒤에는 다시 허용', async () => {
  const { m, calls } = setup({ exclusionsBroken: true, trashResult: { moved: [{ path: NPM, bytes: 2 * GiB }], failed: [] } });
  await m.start();
  lastFull(calls).handlers.onToggle(NPM); // 사용자가 직접 선택해도
  await lastFull(calls).handlers.onTrash();
  assert.equal(calls.trash.length, 0);
  assert.match(calls.notice.at(-1), /exclusions\.json.*손상.*휴지통 이동을 멈췄습니다/);
  assert.equal(lastFull(calls).vm.buttonDisabled, true);
  await lastFull(calls).handlers.onAddExclusion('~/x');
  assert.deepEqual(calls.saveOpts.at(-1), { backupBroken: true });
  await lastFull(calls).handlers.onTrash();
  assert.equal(calls.trash.length, 1);
  await lastFull(calls).handlers.onAddExclusion('~/y');
  assert.deepEqual(calls.saveOpts.at(-1), { backupBroken: false });
});

const MiB = 1024 ** 2;
const SMALL = `${HOME}/.npm/_small`;
const TWO_RULES = { rules: [...RULES.rules, { pattern: '~/.npm/_small', tier: 'safe', label: '작은 캐시' }] };
const twoEntries = [{ path: NPM, bytes: 2 * GiB }, { path: SMALL, bytes: 600 * MiB }];

test('최소 크기: 기준 미만은 목록·선택·휴지통 대상에서 빠지고 숨김 안내가 나온다', async () => {
  const { m, calls } = setup({ minBytes: GiB, rules: TWO_RULES, entries: twoEntries });
  await m.start();
  const vm = lastFull(calls).vm;
  assert.deepEqual(vm.recommended.map((c) => c.path), [NPM]);
  assert.equal(vm.minSize.hiddenText, '1GB 미만 1개(600MB) 숨김');
  await lastFull(calls).handlers.onTrash();
  assert.deepEqual(calls.trash[0].cands.map((c) => c.path), [NPM]);
});

test('최소 크기 변경: 저장하고 다시 분류한다', async () => {
  const { m, calls } = setup({ minBytes: GiB, rules: TWO_RULES, entries: twoEntries });
  await m.start();
  await lastFull(calls).handlers.onMinSize(100 * MiB);
  assert.deepEqual(calls.saveSettings, [{ minBytes: 100 * MiB }]);
  const vm = lastFull(calls).vm;
  assert.deepEqual(vm.recommended.map((c) => c.path).sort(), [SMALL, NPM].sort());
  assert.equal(vm.minSize.hiddenText, null);
  await lastFull(calls).handlers.onMinSize(5 * GiB);
  assert.equal(lastFull(calls).vm.recommended.length, 0);
  assert.equal(lastFull(calls).vm.buttonLabel, '선택한 항목 없음');
});

test('stop: 예약된 확인이 아무것도 하지 않고 다시 예약하지 않는다, resume은 다시 확인한다', async () => {
  const { m, calls } = setup({ usages: [usageAt(80)] });
  await m.start();
  const pending = calls.scheduled.at(-1);
  const reads = calls.readUsage, scheduled = calls.scheduled.length, trays = calls.tray.length;
  m.stop();
  await pending.fn();
  assert.equal(calls.readUsage, reads);
  assert.equal(calls.scheduled.length, scheduled);
  await lastFull(calls).handlers.onRescan();
  assert.equal(calls.tray.length, trays);
  await m.resume();
  assert.equal(calls.readUsage, reads + 1);
  assert.equal(calls.scheduled.length, scheduled + 1);
  assert.ok(calls.tray.length > trays);
});

test('stop: 멈추기 전에 시작한 스캔이 끝나도 다시 그리지 않는다', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const history = [{ t: NOW - 3600e3, kind: 'du', entries: [{ path: NPM, bytes: GiB }] }];
  const { m, calls } = setup({ history, measure: async () => { await gate; return { entries: [{ path: NPM, bytes: 3 * GiB }] }; } });
  await m.start();
  const p = lastFull(calls).handlers.onRescan();
  m.stop();
  const fulls = calls.full.length, trays = calls.tray.length;
  release();
  await p;
  assert.equal(calls.full.length, fulls);
  assert.equal(calls.tray.length, trays);
});

test('stop→resume 뒤에 예전 예약이 와도 확인 루프가 하나만 남는다', async () => {
  const { m, calls } = setup({ usages: [usageAt(80)] });
  await m.start();
  const stale = calls.scheduled.at(-1);
  m.stop();
  await m.resume();
  const reads = calls.readUsage, scheduled = calls.scheduled.length;
  await stale.fn();
  assert.equal(calls.readUsage, reads);
  assert.equal(calls.scheduled.length, scheduled);
});

test('stop: 이미 측정 중인 확인은 멈춘 뒤 알림·기록을 남기지 않는다', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let n = 0;
  const { m, calls } = setup({ readUsage: async () => (++n === 1 ? usageAt(80) : (await gate, usageAt(96))) });
  await m.start();
  const appended = calls.append.length;
  const run = calls.scheduled.at(-1).fn();
  m.stop();
  release();
  await run;
  assert.equal(calls.notify.length, 0);
  assert.equal(calls.append.length, appended);
});

test('최소 크기: 선택지 밖 값은 기본값으로 바꾼다', async () => {
  const { m, calls } = setup({ minBytes: null, rules: TWO_RULES, entries: [{ path: NPM, bytes: 2 * GiB }, { path: SMALL, bytes: 300 * MiB }] });
  await m.start();
  assert.deepEqual(lastFull(calls).vm.recommended.map((c) => c.path), [NPM]);
  await lastFull(calls).handlers.onMinSize(7);
  assert.equal(lastFull(calls).vm.minSize.options.find((o) => o.selected).label, '500MB');
  assert.deepEqual(calls.saveSettings.at(-1), { minBytes: 500 * MiB });
});

// ── 여러 디스크 ──
const USB = '/Volumes/HDD_1T';
const flush = () => new Promise((r) => setTimeout(r, 0));

test('여러 디스크: USB 알림은 이름을 앞에, 상태는 volumes에, 기록은 vols에, 메뉴바·배지·간격은 가장 높은 사용률', async () => {
  const { m, calls } = setup({ usages: [[mainV(usageAt(70)), usbV(92)]] });
  await m.start();
  assert.deepEqual(calls.notify, ['HDD_1T: 디스크 사용률 92% — 90%를 넘었습니다. 여유 8.0GB. 앱에서 정리할 수 있습니다.']);
  assert.deepEqual(calls.saveState.at(-1), { notifiedLevel: 0, spikeActive: false, volumes: { U1: { notifiedLevel: 90, spikeActive: false } } });
  assert.deepEqual(calls.append[0].vols, [{ id: 'U1', percent: 92, usedBytes: 92 * GiB }]);
  assert.equal(calls.tray.at(-1), '92%');
  assert.equal(calls.badge.at(-1), '92%');
  assert.equal(calls.scheduled.at(-1).ms, 10000);
  assert.deepEqual(lastFull(calls).vm.disks.map((d) => d.name), ['Macintosh HD', 'HDD_1T']);
});

test('여러 디스크: 저장된 volumes 상태를 이어 받아 같은 단계는 다시 알리지 않는다(실행 시 알림은 디스크마다 한 번)', async () => {
  const state = { notifiedLevel: 0, spikeActive: false, volumes: { U1: { notifiedLevel: 90, spikeActive: false } } };
  const { m, calls } = setup({ state, usages: [[mainV(usageAt(70)), usbV(92)]] });
  await m.start();
  assert.equal(calls.notify.length, 1, '실행 시 알림');
  await calls.scheduled.at(-1).fn();
  assert.equal(calls.notify.length, 1);
});

test('크기 트리: 정리 측정이 끝난 뒤 디스크마다 하나씩(홈, USB 마운트) 재고 저장한다, 다음 확인 때는 다시 재지 않는다', async () => {
  const { m, calls } = setup({ usages: [[mainV(usageAt(70)), usbV(50)]] });
  await m.start();
  assert.deepEqual(calls.trees, [HOME, USB]);
  const saved = calls.saveTrees.at(-1);
  assert.deepEqual(Object.keys(saved).sort(), ['U1', 'main']);
  assert.equal(saved.main.root, HOME);
  assert.equal(saved.U1.tree.bytes, 2 * GiB);
  assert.equal(lastFull(calls).vm.sizes.tiles[0].name, 'a');
  await calls.scheduled.at(-1).fn();
  assert.deepEqual(calls.trees, [HOME, USB]);
});

test('크기 트리: 정리 측정(du)이 도는 동안에는 시작하지 않는다(한 번에 하나)', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const { m, calls } = setup({ measure: async () => { await gate; return { entries: [] }; } });
  const started = m.start();
  await flush(); await flush();
  assert.equal(calls.trees.length, 0);
  release();
  await started;
  assert.deepEqual(calls.trees, [HOME]);
});

test('크기 트리: trees.json이 6시간 안이면 재지 않고, 다시 스캔하면 모두 다시 잰다', async () => {
  const fresh = { main: { t: NOW - 3600e3, root: HOME, partial: false, tree: { name: 'u', path: HOME, bytes: 1, children: [] } } };
  const { m, calls } = setup({ trees: fresh });
  await m.start();
  assert.deepEqual(calls.trees, []);
  assert.equal(lastFull(calls).vm.sizes.status.endsWith('측정'), true);
  await lastFull(calls).handlers.onRescan();
  assert.deepEqual(calls.trees, [HOME]);
});

test('크기 트리: 실패하면 "측정 실패", 다음 확인 때 바로 다시 돌지 않고 루프는 계속된다', async () => {
  const orig = console.warn; console.warn = () => {};
  try {
    const { m, calls } = setup({ measureTree: async () => { throw new Error('du 출력이 없습니다'); } });
    await m.start();
    assert.equal(lastFull(calls).vm.sizes.status, '측정 실패');
    await calls.scheduled.at(-1).fn();
    assert.equal(calls.trees.length, 1);
    assert.equal(calls.scheduled.length, 2);
  } finally { console.warn = orig; }
});

test('크기 트리: 시간 제한에 걸린 측정은 일부만 측정으로 표시', async () => {
  const { m, calls } = setup({ measureTree: async (root) => ({ entries: [{ path: `${root}/a`, bytes: GiB }], partial: true }) });
  await m.start();
  assert.equal(lastFull(calls).vm.sizes.partial, true);
  assert.equal(calls.saveTrees.at(-1).main.partial, true);
});

test('USB 디스크: 나중에 꽂으면 그때 트리를 재고, 빼면 목록에서 사라지며 고른 디스크는 주 디스크로', async () => {
  const { m, calls } = setup({ usages: [usageAt(70), [mainV(usageAt(70)), usbV(40)], usageAt(70)] });
  await m.start();
  assert.deepEqual(calls.trees, [HOME]);
  await calls.scheduled.at(-1).fn();
  await flush();
  assert.deepEqual(calls.trees, [HOME, USB]);
  lastFull(calls).handlers.onSelectVolume('U1');
  assert.equal(lastFull(calls).vm.sizes.title, 'HDD_1T 전체 크기');
  await calls.scheduled.at(-1).fn();
  const vm = lastFull(calls).vm;
  assert.deepEqual(vm.disks.map((d) => d.id), ['main']);
  assert.equal(vm.sizes.title, 'Macintosh HD 홈 폴더 크기');
});

test('USB 디스크를 고르면 정리 목록이 사라지고 휴지통 이동도 하지 않는다', async () => {
  const { m, calls } = setup({ usages: [[mainV(usageAt(94)), usbV(50)]] });
  await m.start();
  const h = lastFull(calls).handlers;
  h.onSelectVolume('U1');
  assert.equal(lastFull(calls).vm.showCleanup, false);
  await h.onTrash();
  assert.equal(calls.trash.length, 0);
  h.onSelectVolume('main');
  assert.equal(lastFull(calls).vm.showCleanup, true);
  await lastFull(calls).handlers.onTrash();
  assert.equal(calls.trash.length, 1);
  assert.deepEqual(calls.trash[0].cands.map((c) => c.path), [NPM]);
});

test('폴더 열기: 트리맵에서 들어가고 경로 줄로 나온다', async () => {
  const { m, calls } = setup({ measureTree: async (root) => ({ entries: [{ path: `${root}/a/b`, bytes: GiB }, { path: `${root}/a`, bytes: GiB }, { path: root, bytes: GiB }], partial: false }) });
  await m.start();
  const h = lastFull(calls).handlers;
  assert.equal(lastFull(calls).vm.sizes.tiles[0].drill, true);
  h.onOpenFolder(`${HOME}/a`);
  assert.equal(lastFull(calls).vm.sizes.folder, `${HOME}/a`);
  assert.deepEqual(lastFull(calls).vm.sizes.tiles.map((t) => t.name), ['b']);
  h.onOpenFolder(null);
  assert.equal(lastFull(calls).vm.sizes.folder, HOME);
});

test('stop: 멈추기 전에 시작한 트리 측정은 다시 시작한 뒤 끝나도 반영하지 않는다', async () => {
  let release;
  let gated = false;
  const measureTree = (root) => (gated ? new Promise((r) => { release = () => r({ entries: [{ path: root, bytes: 9 * GiB }], partial: false }); })
    : { entries: [{ path: root, bytes: GiB }], partial: false });
  const { m, calls } = setup({ measureTree });
  await m.start();
  gated = true;
  const p = lastFull(calls).handlers.onRescan();
  await flush(); await flush();
  m.stop();
  await m.resume();
  const saves = calls.saveTrees.length;
  release();
  await p;
  await flush();
  assert.equal(calls.saveTrees.length, saves);
  assert.equal(lastFull(calls).vm.disks[0].segments.at(-1).bytes, (94 - 1) * GiB, "예전 트리(1GB) 그대로");
});

test('stop: 버린 트리 측정은 시도로 치지 않아 다시 시작한 뒤 다음 확인 때 다시 잰다', async () => {
  let release;
  let gated = true;
  const measureTree = (root) => (gated ? new Promise((r) => { release = () => r({ entries: [{ path: root, bytes: GiB }], partial: false }); })
    : { entries: [{ path: root, bytes: GiB }], partial: false });
  const history = [{ t: NOW - 3600e3, kind: 'du', entries: [] }];
  const { m, calls } = setup({ measureTree, history });
  const started = m.start();
  await flush(); await flush();
  assert.equal(calls.trees.length, 1);
  m.stop();
  await m.resume();
  release();
  await started;
  await flush();
  assert.equal(calls.saveTrees.length, 0);
  gated = false;
  await calls.scheduled.at(-1).fn();
  await flush();
  assert.equal(calls.trees.length, 2);
  assert.equal(calls.saveTrees.length, 1);
});

test('USB 디스크: 측정 중에 빼면 결과를 버리고, 다시 꽂으면 다시 잰다', async () => {
  let release;
  const measureTree = (root) => (root === USB
    ? new Promise((r) => { release = () => r({ entries: [{ path: root, bytes: GiB }], partial: false }); })
    : { entries: [{ path: root, bytes: GiB }], partial: false });
  const { m, calls } = setup({ measureTree, usages: [[mainV(usageAt(70)), usbV(40)], usageAt(70), [mainV(usageAt(70)), usbV(40)]] });
  const started = m.start();
  await flush(); await flush(); await flush();
  assert.deepEqual(calls.trees, [HOME, USB]);
  await calls.scheduled.at(-1).fn(); // USB가 빠진 확인
  release();
  await started;
  assert.ok(!calls.saveTrees.some((t) => t.U1), '빠진 디스크의 측정은 저장하지 않는다');
  await calls.scheduled.at(-1).fn(); // 다시 꽂음
  await flush(); await flush();
  assert.deepEqual(calls.trees, [HOME, USB, USB]);
});

test('USB 디스크: 일부만 측정된 트리는 다시 꽂았을 때 다시 잰다, 외장 디스크는 external 옵션으로 잰다', async () => {
  const opts = [];
  const measureTree = (root, o) => { opts.push([root, o?.external ?? false]); return { entries: [{ path: root, bytes: GiB }], partial: root === USB }; };
  const { m, calls } = setup({ measureTree, usages: [[mainV(usageAt(70)), usbV(40)], usageAt(70), [mainV(usageAt(70)), usbV(40)]] });
  await m.start();
  assert.deepEqual(opts, [[HOME, false], [USB, true]]);
  await calls.scheduled.at(-1).fn();
  await calls.scheduled.at(-1).fn();
  await flush(); await flush();
  assert.deepEqual(calls.trees, [HOME, USB, USB]);
});

test('크기 트리: 30일 넘게 보이지 않은 디스크의 트리는 정리해 저장한다', async () => {
  const tree = { name: 'x', path: '/x', bytes: 1, children: [] };
  const trees = {
    main: { t: NOW - 3600e3, root: HOME, partial: false, tree },
    gone: { t: NOW - 31 * 86400e3, root: '/Volumes/G', partial: false, tree },
  };
  const { m, calls } = setup({ trees });
  await m.start();
  assert.deepEqual(Object.keys(calls.saveTrees.at(-1)), ['main']);
  assert.equal(calls.saveTrees.at(-1).main.seen, NOW);
});

test('df 실패: 앞서 새로 꽂힌 디스크를 다시 "새로 나타남"으로 보지 않는다(일부 측정 트리를 매번 다시 재지 않음)', async () => {
  const orig = console.warn; console.warn = () => {};
  try {
    const measureTree = (root) => ({ entries: [{ path: root, bytes: GiB }], partial: root === USB });
    const { m, calls } = setup({ measureTree, usages: [usageAt(70), [mainV(usageAt(70)), usbV(40)], new Error('df'), new Error('df')] });
    await m.start();
    await calls.scheduled.at(-1).fn(); await flush(); await flush();
    assert.deepEqual(calls.trees, [HOME, USB]);
    await calls.scheduled.at(-1).fn(); await flush(); await flush();
    assert.deepEqual(calls.trees, [HOME, USB]);
  } finally { console.warn = orig; }
});

test('시작: 저장된 트리가 일부만 측정이면 기한과 관계없이 다시 잰다', async () => {
  const trees = { main: { t: NOW - 3600e3, root: HOME, partial: true, tree: { name: 'u', path: HOME, bytes: 1, children: [] } } };
  const { m, calls } = setup({ trees });
  await m.start();
  assert.deepEqual(calls.trees, [HOME]);
});

test('정리 측정: 크기 트리를 재는 중이면 그 측정이 끝난 뒤에 시작한다(du 겹침 없음)', async () => {
  let release;
  const history = [{ t: NOW - 3600e3, kind: 'du', entries: [{ path: NPM, bytes: GiB }] }];
  const measureTree = (root) => new Promise((r) => { release = () => r({ entries: [{ path: root, bytes: GiB }], partial: false }); });
  const { m, calls } = setup({ history, measureTree, usages: [usageAt(70)] });
  const started = m.start();
  await flush(); await flush();
  assert.deepEqual(calls.trees, [HOME]);
  const rescan = lastFull(calls).handlers.onRescan();
  await flush(); await flush();
  assert.equal(calls.measure, 0, '트리 측정 중에는 정리 측정을 시작하지 않는다');
  release();
  await flush(); await flush();
  assert.equal(calls.measure, 1);
  release?.();
  await rescan; await started;
});

test('크기 트리 정리: 디스크를 뺀 시각을 마지막으로 본 시각으로 남겨 30일을 정확히 센다', async () => {
  const clock = { t: NOW };
  const tree = { name: 'x', path: USB, bytes: 1, children: [] };
  const trees = { main: { t: NOW - 3600e3, root: HOME, partial: false, tree: { ...tree, path: HOME } }, U1: { t: NOW - 3600e3, root: USB, partial: false, tree } };
  const { m, calls } = setup({ clock, trees, usages: [[mainV(usageAt(70)), usbV(40)], usageAt(70)] });
  await m.start();
  clock.t = NOW + 20 * 3600e3; // 20시간 뒤 뺌
  await calls.scheduled.at(-1).fn(); await flush();
  clock.t = NOW + 30 * 86400e3 + 2 * 3600e3; // 처음 본 뒤 30일+2시간, 뺀 뒤로는 30일이 안 됨
  await calls.scheduled.at(-1).fn(); await flush();
  assert.ok(calls.saveTrees.at(-1).U1, '뺀 지 30일이 안 된 디스크 트리는 남긴다');
  assert.equal(calls.saveTrees.at(-1).U1.seen, NOW + 20 * 3600e3);
});

test('크기 트리: 저장하는 트리에는 형식 버전(v: 2)을 붙인다', async () => {
  const { m, calls } = setup();
  await m.start();
  assert.equal(calls.saveTrees.at(-1).main.v, 2);
});

test('redraw: 화면 모드를 바꿀 때 내용이 같아도 전체를 다시 그린다', async () => {
  const { m, calls } = setup({ usages: [usageAt(70)] });
  await m.start();
  const n = calls.full.length;
  m.refresh();
  assert.equal(calls.full.length, n, '같은 내용이면 refresh는 전체를 다시 그리지 않는다');
  m.redraw();
  assert.equal(calls.full.length, n + 1);
});
