import { test } from 'node:test'; import assert from 'node:assert/strict';
import { buildViewModel } from '../src/ui/view-model.js';
import { GiB } from '../src/core/format.js';

const home = '/Users/me';
const cand = (path, bytes, o = {}) => ({ path, bytes, tier: 'safe', label: path, checked: true, locked: false, reason: '', ...o });
const base = (o = {}) => ({
  usage: { totalBytes: 100 * GiB, usedBytes: 94 * GiB, availBytes: 13 * GiB, percent: 94 },
  history: [], candidates: { recommended: [], review: [] }, selection: new Set(), exclusions: [], lastResult: null, home, ...o,
});

test('선택 3개, 합계 4.1GiB → 버튼 문구', () => {
  const rec = [cand('/Users/me/a', 2.2 * GiB), cand('/Users/me/b', 1 * GiB), cand('/Users/me/c', 0.9 * GiB)];
  const vm = buildViewModel(base({ candidates: { recommended: rec, review: [] }, selection: new Set(rec.map((c) => c.path)) }));
  assert.equal(vm.buttonLabel, '3개 4.1GB 휴지통으로 옮기기');
  assert.equal(vm.buttonDisabled, false);
});
test('선택 0개 → 비활성', () => {
  const vm = buildViewModel(base());
  assert.equal(vm.buttonLabel, '선택한 항목 없음'); assert.equal(vm.buttonDisabled, true);
});
test('잠긴 후보는 합계에서 제외', () => {
  const l = cand('/Users/me/l', GiB, { locked: true });
  const vm = buildViewModel(base({ candidates: { recommended: [], review: [l] }, selection: new Set([l.path]) }));
  assert.equal(vm.buttonLabel, '선택한 항목 없음');
});
test('percent 95 → danger, 90 → warn, 50 → ok, null → — / ok', () => {
  const lv = (p) => buildViewModel(base({ usage: { totalBytes: 1, usedBytes: 1, availBytes: 0, percent: p } })).header.level;
  assert.equal(lv(95), 'danger'); assert.equal(lv(90), 'warn'); assert.equal(lv(89), 'ok');
  const vm = buildViewModel(base({ usage: null }));
  assert.equal(vm.header.percentText, '—'); assert.equal(vm.header.level, 'ok');
});
test('헤더와 트레이 제목', () => {
  const vm = buildViewModel(base());
  assert.equal(vm.header.percentText, '94%'); assert.equal(vm.header.freeText, '여유 13.0GB'); assert.equal(vm.trayTitle, '94%');
});
test('기록 500개 → points ≤ 288, 24시간 밖 df/du 제외', () => {
  const now = 1_000_000_000_000;
  const history = [{ t: now - 90_000_000, kind: 'df', usedBytes: 1, percent: 10 }, { t: now - 1000, kind: 'du', entries: [] }];
  for (let i = 0; i < 500; i++) history.push({ t: now - (500 - i) * 60_000, kind: 'df', usedBytes: 1, percent: 50 });
  const vm = buildViewModel(base({ history, now }));
  assert.ok(vm.chart.points.length <= 288 && vm.chart.points.length > 100);
  assert.ok(vm.chart.points.every((p) => p.t >= now - 86_400_000));
  assert.deepEqual(Object.keys(vm.chart.points[0]), ['t', 'percent']);
});
test('트레이 메뉴', () => {
  const rec = [cand('/Users/me/a', 2 * GiB)];
  const rev = [cand('/Users/me/.hermes', 8 * GiB, { tier: 'growth', growthBytes: 3.9 * GiB }), cand('/Users/me/x', GiB, { tier: 'growth', growthBytes: 1.2 * GiB })];
  const vm = buildViewModel(base({ candidates: { recommended: rec, review: rev } }));
  const labels = vm.trayMenu.map((m) => m.label);
  assert.equal(labels[0], 'Macintosh HD 94% (13.0GB 남음)');
  assert.equal(labels[1], '정리 가능 2.0GB');
  assert.equal(labels[2], '~/.hermes +3.9GB');
  assert.deepEqual(vm.trayMenu.slice(-2), [{ label: '앱 열기', action: 'open' }, { label: '종료', action: 'quit' }]);
  const none = buildViewModel(base());
  assert.equal(none.trayMenu.length, 4);
});
test('결과 문구', () => {
  assert.equal(buildViewModel(base()).resultText, null);
  const vm = buildViewModel(base({ lastResult: { moved: [{ path: '/Users/me/a', bytes: 2 * GiB }], failed: [{ path: '/Users/me/b', reason: '예외 폴더' }] } }));
  assert.match(vm.resultText, /^1개 2\.0GB를 휴지통으로 옮겼습니다\.$/m); assert.doesNotMatch(vm.resultText, /·/); assert.match(vm.resultText, /~\/b/); assert.match(vm.resultText, /예외 폴더/);
  assert.match(vm.resultText, /휴지통을 비워야 공간이 생깁니다\./);
});
test('예외 목록: 홈은 ~, 잠금 표시', () => {
  const vm = buildViewModel(base({ exclusions: ['/Users/me/.disk-cleaner', '/Users/me/keep'] }));
  assert.deepEqual(vm.exclusions.map((e) => [e.display, e.locked]), [['~/.disk-cleaner', true], ['~/keep', false]]);
});

import { chartRange } from '../src/ui/view-model.js';
test('chartRange: 75%대 기록은 낮은 범위로, 높은 기록은 상한 95로 제한', () => {
  assert.deepEqual(chartRange([{ t: 1, percent: 75 }, { t: 2, percent: 78 }]), { lo: 70, hi: 100 });
  assert.deepEqual(chartRange([{ t: 1, percent: 40 }, { t: 2, percent: 52 }]), { lo: 35, hi: 100 });
  assert.deepEqual(chartRange([{ t: 1, percent: 97 }]), { lo: 92, hi: 100 });
  assert.deepEqual(chartRange([{ t: 1, percent: 99 }]), { lo: 94, hi: 100 });
  assert.deepEqual(chartRange([{ t: 1, percent: 2 }]), { lo: 0, hi: 100 });
  assert.deepEqual(chartRange([]), { lo: 70, hi: 100 });
});

test('선택 합계: 다른 선택 항목 안에 있는 경로는 두 번 세지 않는다', () => {
  const rec = [cand('/Users/me/Library/Caches/pip', 1 * GiB), cand('/Users/me/x', 0.5 * GiB)];
  const rev = [cand('/Users/me/Library/Caches', 3 * GiB, { tier: 'review' }), cand('/Users/me/Library/Caches2', 0.5 * GiB, { tier: 'review' })];
  const vm = buildViewModel(base({ candidates: { recommended: rec, review: rev }, selection: new Set([...rec, ...rev].map((c) => c.path)) }));
  assert.equal(vm.buttonLabel, '4개 4.0GB 휴지통으로 옮기기');
});

test('최소 크기: 선택지와 선택 상태, 숨긴 항목 안내', () => {
  const MiB = 1024 ** 2;
  const vm = buildViewModel(base({ minBytes: GiB, hidden: { count: 12, bytes: 1.3 * GiB } }));
  assert.deepEqual(vm.minSize.options.map((o) => [o.label, o.selected]), [['100MB', false], ['500MB', false], ['1GB', true], ['5GB', false]]);
  assert.equal(vm.minSize.options[2].bytes, GiB);
  assert.equal(vm.minSize.hiddenText, '1GB 미만 12개(1.3GB) 숨김');
  const none = buildViewModel(base());
  assert.equal(none.minSize.hiddenText, null);
  assert.equal(none.minSize.options.find((o) => o.selected).bytes, 500 * MiB);
});
