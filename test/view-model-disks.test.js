import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildViewModel, measuredText } from '../src/ui/view-model.js';
import { buildTree } from '../src/core/tree.js';
import { GiB } from '../src/core/format.js';

const home = '/Users/me';
const MiB = 1024 ** 2;
const NOW = new Date(2026, 11, 7, 15, 0).getTime();
const mainVol = { id: 'main', name: 'Macintosh HD', mount: '/System/Volumes/Data', bus: 'internal', main: true, totalBytes: 228 * GiB, usedBytes: 150 * GiB, availBytes: 50 * GiB, percent: 75 };
const usbVol = { id: 'U1', name: 'HDD_1T', mount: '/Volumes/HDD_1T', bus: 'usb', main: false, totalBytes: 1000 * GiB, usedBytes: 920 * GiB, availBytes: 80 * GiB, percent: 92 };
const homeTree = buildTree([
  { path: `${home}/Library/Caches`, bytes: 3 * GiB }, { path: `${home}/Library`, bytes: 20 * GiB },
  { path: `${home}/Downloads`, bytes: 2 * GiB }, { path: `${home}/.zshrc`, bytes: 10 * 1024 }, { path: home, bytes: 30 * GiB },
], home);
const trees = { main: { t: new Date(2026, 11, 7, 14, 20).getTime(), root: home, partial: false, tree: homeTree } };
const base = (o = {}) => ({
  usage: mainVol, volumes: [mainVol, usbVol], history: [], candidates: { recommended: [], review: [] }, selection: new Set(),
  exclusions: [], lastResult: null, home, now: NOW, trees, ...o,
});

test('디스크 줄: 이름, 사용률, 수준, 용량 문구, 연결 방식, 고른 디스크', () => {
  const vm = buildViewModel(base({ selectedId: 'U1' }));
  assert.deepEqual(vm.disks.map((d) => [d.id, d.name, d.percentText, d.level, d.capacityText, d.busText, d.selected]), [
    ['main', 'Macintosh HD', '75%', 'ok', '228.0GB 중 50.0GB 남음', '내장', false],
    ['U1', 'HDD_1T', '92%', 'warn', '1000.0GB 중 80.0GB 남음', 'USB', true],
  ]);
});

test('도넛 조각: 홈 항목(크기 구간 색) + 홈 밖(사용량 − 홈 합계), 분모는 사용+남음', () => {
  const [d] = buildViewModel(base()).disks;
  assert.deepEqual(d.segments.map((s) => [s.key, s.label]), [['xl', 'Library'], ['l', 'Downloads'], ['s', '.zshrc'], ['other', '홈 밖']]);
  assert.equal(d.segments[0].fraction, 20 / 200);
  assert.equal(d.segments.at(-1).fraction, (150 - 30) / 200);
});

test('도넛 조각: 트리가 없으면 사용 중 한 조각, 홈 합계가 사용량보다 크면 홈 밖은 0', () => {
  const vm = buildViewModel(base());
  assert.deepEqual(vm.disks[1].segments.map((s) => [s.key, s.label, s.fraction]), [['other', '사용 중', 0.92]]);
  const small = { ...mainVol, usedBytes: 10 * GiB, availBytes: 190 * GiB };
  const [d] = buildViewModel(base({ volumes: [small], usage: small })).disks;
  assert.ok(!d.segments.some((s) => s.key === 'other'));
  assert.ok(Math.abs(d.segments.reduce((s, x) => s + x.fraction, 0) - 10 / 200) < 1e-9, '홈 합계를 사용량에 맞춘다');
});

test('메뉴바: 제목은 가장 높은 사용률, 툴팁은 디스크마다 사용률과 남은 용량', () => {
  const vm = buildViewModel(base());
  assert.equal(vm.trayTitle, '92%');
  assert.equal(vm.trayTip, 'Macintosh HD 75% (50.0GB 남음), HDD_1T 92% (80.0GB 남음)');
});

test('그래프: 고른 디스크의 기록(vols), 예전 기록(vols 없음)은 USB에서 건너뛴다', () => {
  const history = [
    { t: NOW - 2000, kind: 'df', percent: 70, usedBytes: 1 },
    { t: NOW - 1000, kind: 'df', percent: 71, usedBytes: 1, vols: [{ id: 'U1', percent: 91, usedBytes: 1 }] },
  ];
  assert.deepEqual(buildViewModel(base({ history })).chart.points.map((p) => p.percent), [70, 71]);
  assert.deepEqual(buildViewModel(base({ history, selectedId: 'U1' })).chart.points.map((p) => p.percent), [91]);
  assert.equal(buildViewModel(base({ history, selectedId: 'U1' })).chart.level, 'warn');
});

test('크기: 제목, 경로, 타일(하위 있는 것만 들어감), 측정 시각, 구간', () => {
  const vm = buildViewModel(base());
  assert.equal(vm.sizes.title, 'Macintosh HD 홈 폴더 크기');
  assert.deepEqual(vm.sizes.crumbs, [{ label: '홈', path: null }]);
  assert.equal(vm.sizes.folder, home);
  assert.equal(vm.sizes.status, '오늘 14:20 측정');
  assert.equal(vm.sizes.partial, false);
  assert.deepEqual(vm.sizes.tiles.map((t) => [t.name, t.sizeText, t.band, t.drill]), [
    ['Library', '20.0GB', 'xl', true], ['Downloads', '2.0GB', 'l', false], ['.zshrc', '0MB', 's', false],
  ]);
  assert.deepEqual(vm.sizes.bands.map((b) => [b.label, b.countText, b.sumText]), [
    ['10GB 이상', '1개', '20.0GB'], ['1–10GB', '1개', '2.0GB'], ['100MB–1GB', '0개', '0MB'], ['100MB 미만', '1개', '0MB'],
  ]);
});

test('크기: 폴더로 들어가면 경로 줄과 그 폴더의 타일', () => {
  const vm = buildViewModel(base({ treePath: `${home}/Library` }));
  assert.deepEqual(vm.sizes.crumbs, [{ label: '홈', path: null }, { label: 'Library', path: `${home}/Library` }]);
  assert.equal(vm.sizes.folder, `${home}/Library`);
  assert.deepEqual(vm.sizes.tiles.map((t) => [t.name, t.drill]), [['Caches', false]]);
  // 트리에 없는 경로면 맨 위로
  assert.equal(buildViewModel(base({ treePath: `${home}/zz` })).sizes.folder, home);
});

test('크기: 재는 중·측정 실패·일부만 측정, USB는 "전체"', () => {
  assert.equal(buildViewModel(base({ selectedId: 'U1', treeBusy: 'U1' })).sizes.status, '크기를 재는 중');
  assert.equal(buildViewModel(base({ selectedId: 'U1' })).sizes.status, '크기를 재는 중', '측정 전');
  assert.equal(buildViewModel(base({ selectedId: 'U1', treeFailed: { U1: true } })).sizes.status, '측정 실패');
  const vm = buildViewModel(base({ selectedId: 'U1', trees: { U1: { t: NOW - 86400e3, root: '/Volumes/HDD_1T', partial: true, tree: buildTree([], '/Volumes/HDD_1T') } } }));
  assert.equal(vm.sizes.title, 'HDD_1T 전체 크기');
  assert.deepEqual(vm.sizes.crumbs, [{ label: 'HDD_1T', path: null }]);
  assert.equal(vm.sizes.partial, true);
  assert.equal(vm.sizes.status, '어제 15:00 측정');
});

test('정리 목록은 주 디스크를 골랐을 때만', () => {
  assert.equal(buildViewModel(base()).showCleanup, true);
  assert.equal(buildViewModel(base({ selectedId: 'U1' })).showCleanup, false);
  assert.equal(buildViewModel(base({ selectedId: 'gone' })).showCleanup, true, '없는 디스크면 주 디스크');
});

test('measuredText: 오늘·어제·그 전', () => {
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(measuredText(at(7, 9, 5), NOW), '오늘 09:05 측정');
  assert.equal(measuredText(at(6, 23, 59), NOW), '어제 23:59 측정');
  assert.equal(measuredText(at(1, 8, 0), NOW), '12월 1일 08:00 측정');
});

test('volumes가 없으면 usage로 주 디스크 한 개를 만든다(예전 호출 호환)', () => {
  const vm = buildViewModel(base({ volumes: undefined }));
  assert.deepEqual(vm.disks.map((d) => d.name), ['Macintosh HD']);
  assert.deepEqual(buildViewModel(base({ volumes: undefined, usage: null })).disks, []);
});

test('도넛 조각: 홈 밖 = 사용량 − 맞춘 조각 합계라 조각 합이 사용량을 넘지 않는다', () => {
  const odd = { name: 'u', path: home, bytes: 5 * GiB, children: [{ name: 'a', path: `${home}/a`, bytes: 20 * GiB, children: [] }] };
  const [d] = buildViewModel(base({ trees: { main: { t: NOW, root: home, partial: true, tree: odd } } })).disks;
  const other = d.segments.find((s) => s.key === 'other');
  assert.equal(other.bytes, 130 * GiB);
  assert.ok(Math.abs(d.segments.reduce((s, x) => s + x.fraction, 0) - 150 / 200) < 1e-9);
});

test('크기: 타일마다 이 폴더 안 비율, 나머지 묶음 표시, 들어가 있으면 위로 갈 곳', () => {
  const top = buildViewModel(base()).sizes;
  assert.equal(top.up, undefined);
  assert.deepEqual(top.tiles.map((t) => [t.name, t.shareText, t.rest]), [['Library', '91%', false], ['Downloads', '9%', false], ['.zshrc', '0%', false]]);
  const inLib = buildViewModel(base({ treePath: `${home}/Library` })).sizes;
  assert.deepEqual(inLib.up, { label: '홈', path: null });
});

test('디스크: 팝오버용 짧은 남은 용량 문구', () => {
  assert.deepEqual(buildViewModel(base()).disks.map((d) => d.freeText), ['50.0GB 남음', '80.0GB 남음']);
});
