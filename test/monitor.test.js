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

function setup({ readUsage, minBytes, measure, rules = RULES, resolveExclusions, exclusionsBroken, saveExclusionsError, usages = [usageAt(94)], history = [], state = initialAlertState(), entries = [{ path: NPM, bytes: 2 * GiB }], trashResult, measureError, clock = { t: NOW } } = {}) {
  const calls = { notify: [], full: [], live: [], tray: [], badge: [], measure: 0, readUsage: 0, saveState: [], saveExclusions: [], saveSettings: [], append: [], compact: 0, trash: [], scheduled: [], notice: [] };
  const queue = [...usages];
  const scanner = {
    async readUsage() { calls.readUsage++; if (readUsage) return readUsage(); const u = queue.length > 1 ? queue.shift() : queue[0]; if (u instanceof Error) throw u; return u; },
    async measure() { calls.measure++; if (measureError) throw measureError; return measure ? measure() : { entries }; },
  };
  const store = {
    async loadState() { return state; },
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
  assert.match(vm.resultText, /1개 · 2.0GB를 휴지통으로/);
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
