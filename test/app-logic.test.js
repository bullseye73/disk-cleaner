import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dfRecord, duRecord, lastDuAt, latestDuEntries, dropPaths, nextSelection, badgeText,
  trayOptions, trayClickAction, popoverSize, permissionPlan, isCompactDue, renderKey, withUsageError, USAGE_ERROR_TEXT, trashCandidates, dedupe,
} from '../src/app/logic.js';

const usage = { totalBytes: 100, usedBytes: 75, availBytes: 25, percent: 75 };

test('dfRecord/duRecord는 저장 형식의 기록을 만든다', () => {
  assert.deepEqual(dfRecord(usage, 5), { t: 5, kind: 'df', percent: 75, usedBytes: 75, availBytes: 25 });
  assert.deepEqual(duRecord([{ path: '/a', bytes: 1 }], 6), { t: 6, kind: 'du', entries: [{ path: '/a', bytes: 1 }] });
});

test('lastDuAt은 가장 늦은 du 기록 시각, 없으면 null', () => {
  assert.equal(lastDuAt([]), null);
  assert.equal(lastDuAt([{ t: 9, kind: 'df' }, { t: 3, kind: 'du', entries: [] }, { t: 7, kind: 'du', entries: [] }]), 7);
});

test('latestDuEntries는 가장 최근 du 스냅샷의 항목, 없으면 빈 배열', () => {
  assert.deepEqual(latestDuEntries([]), []);
  const h = [{ t: 7, kind: 'du', entries: [{ path: '/b', bytes: 2 }] }, { t: 3, kind: 'du', entries: [{ path: '/a', bytes: 1 }] }];
  assert.deepEqual(latestDuEntries(h), [{ path: '/b', bytes: 2 }]);
});

test('dropPaths는 옮긴 경로와 그 하위를 대소문자 무시로 뺀다', () => {
  const list = [{ path: '/h/.npm/_cacache' }, { path: '/h/.npm/_cacache/sub' }, { path: '/h/.npm/_cacachex' }, { path: '/h/other' }];
  assert.deepEqual(dropPaths(list, ['/h/.NPM/_cacache']).map((e) => e.path), ['/h/.npm/_cacachex', '/h/other']);
  assert.equal(dropPaths(list, []).length, 4);
});

const cand = (path, extra = {}) => ({ path, checked: false, locked: false, ...extra });

test('nextSelection: 처음 보이는 후보는 checked 기본값, 이미 있던 후보는 사용자 선택 유지', () => {
  const prevCands = { recommended: [cand('/a', { checked: true })], review: [cand('/b')] };
  const prevSel = new Set(['/b']); // /a 해제, /b 선택
  const next = { recommended: [cand('/a', { checked: true }), cand('/c', { checked: true })], review: [cand('/b'), cand('/d')] };
  assert.deepEqual([...nextSelection(prevSel, prevCands, next)].sort(), ['/b', '/c']);
});

test('nextSelection: 잠긴 후보는 선택하지 않고, 사라진 후보는 선택에서 빠진다', () => {
  const next = { recommended: [], review: [cand('/x', { checked: true, locked: true })] };
  assert.deepEqual([...nextSelection(new Set(['/gone']), null, next)], []);
});

test('badgeText: 90% 이상이면 사용률, 아니면 빈 문자열', () => {
  assert.equal(badgeText(94), '94%');
  assert.equal(badgeText(90), '90%');
  assert.equal(badgeText(89), '');
  assert.equal(badgeText(null), '');
});

test('trayOptions: 메뉴 없이 누르면 onClick(팝오버), 제목은 가장 높은 사용률, 툴팁은 디스크별 사용률', () => {
  let clicked = 0;
  const vm = { trayTitle: '94%', trayTip: 'Macintosh HD 94%, HDD_1T 41%' };
  const o = trayOptions(vm, 'data:icon', { onClick: () => clicked++ });
  assert.equal(o.icon, 'data:icon');
  assert.equal(o.iconIsTemplate, true);
  assert.equal(o.title, '94%');
  assert.equal(o.toolTip, 'Macintosh HD 94%, HDD_1T 41%');
  assert.equal(o.menu, undefined, '메뉴가 있으면 click이 불리지 않는다');
  o.click();
  assert.equal(clicked, 1);
});

test('permissionPlan: prompt가 있으면 요청 대상 목록을 준다', () => {
  const p = permissionPlan({ 'full-access': 'prompt', notifications: 'granted', 'menu-bar': 'prompt' });
  assert.deepEqual(p.toRequest, ['full-access', 'menu-bar']);
  assert.equal(p.canScan, false);
});

test('permissionPlan: 전체 접근이 없으면 스캔 불가, 꺼진 기능 목록', () => {
  const p = permissionPlan({ 'full-access': 'denied', notifications: 'granted', 'menu-bar': 'unavailable' });
  assert.deepEqual(p.toRequest, []);
  assert.equal(p.canScan, false);
  assert.deepEqual(p.off, ['디스크 검사와 정리', '메뉴바 표시']);
  assert.equal(p.anyDenied, true);
});

test('permissionPlan: 알림만 거부되면 스캔은 가능하고 알림만 꺼진다', () => {
  const p = permissionPlan({ 'full-access': 'granted', notifications: 'denied', 'menu-bar': 'granted' });
  assert.equal(p.canScan, true);
  assert.equal(p.notifications, false);
  assert.equal(p.menuBar, true);
  assert.deepEqual(p.off, ['알림']);
});

test('permissionPlan: 상태를 모르면(빈 값) 모두 꺼진 것으로 본다', () => {
  const p = permissionPlan(null);
  assert.equal(p.canScan, false);
  assert.deepEqual(p.toRequest, []);
});

test('isCompactDue: 한 번도 안 했거나 24시간이 지나면 true', () => {
  const DAY = 86400e3;
  assert.equal(isCompactDue(null, 0), true);
  assert.equal(isCompactDue(0, DAY - 1), false);
  assert.equal(isCompactDue(0, DAY), true);
});

test('renderKey: 후보·선택·예외·결과가 바뀔 때만 달라진다', () => {
  const s = { candidates: { recommended: [{ path: '/a', bytes: 1 }], review: [] }, selection: new Set(['/a']), exclusions: ['/x'], lastResult: null };
  const k = renderKey(s);
  assert.equal(renderKey({ ...s, usage, history: [1, 2] }), k);
  assert.equal(renderKey({ ...s, selection: new Set(['/a']) }), k, '같은 내용의 새 Set은 같은 키');
  assert.notEqual(renderKey({ ...s, selection: new Set() }), k);
  assert.notEqual(renderKey({ ...s, exclusions: [] }), k);
  assert.notEqual(renderKey({ ...s, lastResult: { moved: [], failed: [] } }), k);
  assert.notEqual(renderKey({ ...s, candidates: { recommended: [{ path: '/a', bytes: 2 }], review: [] } }), k);
});

test('withUsageError: 읽기 실패면 헤더 문구를 바꾸고, 아니면 그대로', () => {
  const vm = { header: { percentText: '75%', freeText: '여유 1GB', level: 'ok' }, trayTitle: '75%' };
  assert.equal(withUsageError(vm, false), vm);
  const out = withUsageError(vm, true);
  assert.equal(out.header.freeText, USAGE_ERROR_TEXT);
  assert.equal(USAGE_ERROR_TEXT, '디스크 사용량을 읽지 못했습니다');
  assert.equal(vm.header.freeText, '여유 1GB', '원본은 바꾸지 않는다');
});

test('trashCandidates: 선택 여부를 checked로 옮긴다', () => {
  const c = { recommended: [cand('/a', { checked: true })], review: [cand('/b'), cand('/c', { locked: true })] };
  const out = trashCandidates(c, new Set(['/b', '/c']));
  assert.deepEqual(out.map((x) => [x.path, x.checked]), [['/a', false], ['/b', true], ['/c', true]]);
});

test('dedupe: 같은 값이면 다시 호출하지 않는다', async () => {
  const { dedupe } = await import('../src/app/logic.js');
  const seen = [];
  const f = dedupe((v) => seen.push(v), (v) => v.k);
  f({ k: 1 }); f({ k: 1 }); f({ k: 2 }); f({ k: 1 });
  assert.deepEqual(seen.map((v) => v.k), [1, 2, 1]);
});

test('dedupe: 호출이 실패하면 키를 기록하지 않아 다음에 다시 시도한다', async () => {
  const { dedupe } = await import('../src/app/logic.js');
  let n = 0;
  let fail = true;
  const f = dedupe(async () => { n++; if (fail) throw new Error('EAGAIN'); }, (v) => v);
  await assert.rejects(f('94%'));
  fail = false;
  await f('94%');
  await f('94%');
  assert.equal(n, 2);
});

test('permissionPlan: 전체 접근만 허용되면 알림이 prompt여도 스캔 가능, 꺼진 기능과 요청 대상에 알림', () => {
  const p = permissionPlan({ 'full-access': 'granted', notifications: 'prompt', 'menu-bar': 'granted' });
  assert.equal(p.canScan, true);
  assert.deepEqual(p.toRequest, ['notifications']);
  assert.deepEqual(p.off, ['알림']);
  assert.equal(p.anyDenied, false);
});

test('lastDuActivity: 마지막 du 기록과 시도 중 늦은 쪽', async () => {
  const { lastDuActivity } = await import('../src/app/logic.js');
  assert.equal(lastDuActivity([], null), null);
  assert.equal(lastDuActivity([{ t: 5, kind: 'du', entries: [] }], null), 5);
  assert.equal(lastDuActivity([{ t: 5, kind: 'du', entries: [] }], 9), 9);
  assert.equal(lastDuActivity([], 3), 3);
});

test('shouldScanOnOpen: 스캔 중이 아니고 마지막 du 활동이 1시간보다 오래됐으면 true', async () => {
  const { shouldScanOnOpen } = await import('../src/app/logic.js');
  const H = 3600e3;
  assert.equal(shouldScanOnOpen({ lastActivity: null, now: 0, scanning: false }), true);
  assert.equal(shouldScanOnOpen({ lastActivity: 0, now: H, scanning: false }), false);
  assert.equal(shouldScanOnOpen({ lastActivity: 0, now: H + 1, scanning: false }), true);
  assert.equal(shouldScanOnOpen({ lastActivity: null, now: 0, scanning: true }), false);
});

test('trayClickAction: 보이는 팝오버면 닫고, 아니면 팝오버를 연다. 트레이를 눌러 창이 포커스를 잃고 막 닫혔으면 다시 열지 않는다', () => {
  assert.equal(trayClickAction({ mode: 'popover', visible: true, now: 1000 }), 'hide');
  assert.equal(trayClickAction({ mode: 'popover', visible: false, now: 1000 }), 'popover');
  assert.equal(trayClickAction({ mode: 'full', visible: true, now: 1000 }), 'popover');
  assert.equal(trayClickAction({ mode: 'popover', visible: false, blurHiddenAt: 800, now: 1000 }), 'none');
  assert.equal(trayClickAction({ mode: 'popover', visible: false, blurHiddenAt: 100, now: 1000 }), 'popover');
});

test('popoverSize: 디스크 3개까지 한 줄(칸 150px), 넘으면 줄을 늘린다', () => {
  assert.deepEqual(popoverSize(1), { width: 340, height: 412 });
  assert.deepEqual(popoverSize(2), { width: 340, height: 412 });
  assert.deepEqual(popoverSize(3), { width: 490, height: 412 });
  assert.deepEqual(popoverSize(4), { width: 490, height: 612 });
  assert.deepEqual(popoverSize(0), { width: 340, height: 412 });
});

test('dedupe.reset: 같은 값도 다시 부른다', async () => {
  const seen = [];
  const f = dedupe(async (v) => seen.push(v));
  await f(1); await f(1);
  f.reset();
  await f(1);
  assert.deepEqual(seen, [1, 1]);
});

test('dfRecord: 주 디스크 외 디스크가 있으면 vols를 붙인다(없으면 예전 모양)', () => {
  const others = [{ id: 'U1', percent: 92, usedBytes: 9, availBytes: 1, name: 'x' }];
  assert.deepEqual(dfRecord(usage, 5, others), { t: 5, kind: 'df', percent: 75, usedBytes: 75, availBytes: 25, vols: [{ id: 'U1', percent: 92, usedBytes: 9 }] });
  assert.deepEqual(dfRecord(usage, 5, []), { t: 5, kind: 'df', percent: 75, usedBytes: 75, availBytes: 25 });
});

test('renderKey: 디스크 목록·고른 디스크·폴더·트리 상태가 바뀌면 달라지고, 사용률만 바뀌면 그대로', () => {
  const b = { candidates: { recommended: [], review: [] }, selection: new Set(), exclusions: [], lastResult: null };
  const v = (percent) => [{ id: 'main', name: 'Macintosh HD', percent }, { id: 'U1', name: 'A', percent }];
  const k = renderKey({ ...b, volumes: v(50) });
  assert.equal(renderKey({ ...b, volumes: v(51) }), k);
  assert.notEqual(renderKey({ ...b, volumes: v(50).slice(0, 1) }), k);
  assert.notEqual(renderKey({ ...b, volumes: v(50), selectedId: 'U1' }), k);
  assert.notEqual(renderKey({ ...b, volumes: v(50), treePath: '/x' }), k);
  assert.notEqual(renderKey({ ...b, volumes: v(50), treeBusy: 'main' }), k);
  assert.notEqual(renderKey({ ...b, volumes: v(50), trees: { main: { t: 1, partial: false } } }), k);
  assert.notEqual(renderKey({ ...b, volumes: v(50), treeFailed: { U1: true } }), k);
});

test('withUsageError: usageError 문구도 담는다', () => {
  const vm = withUsageError({ header: { freeText: 'x' } }, true);
  assert.equal(vm.usageError, USAGE_ERROR_TEXT);
  assert.equal(withUsageError({ header: {} }, false).usageError, undefined);
});
