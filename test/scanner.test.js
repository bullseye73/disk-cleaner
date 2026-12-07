import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeFs, createFakeExec } from './fakes.js';
import { runCommand, createScanner } from '../src/platform/scanner.js';

const HOME = '/Users/me';
const isDu = (cmd) => cmd === '/usr/bin/du';
const rules = { version: 1, projectRoots: ['~/workspace'], rules: [
  { pattern: '~/.npm/_cacache', tier: 'safe', label: 'npm' },
  { pattern: '~/Library/Caches/*', tier: 'review', label: 'c' },
  { pattern: '**/target', tier: 'safe', label: 't' },
] };

test('runCommand: 출력과 종료 코드', async () => {
  const exec = createFakeExec([{ match: () => true, stdout: 'hi', stderr: 'e', code: 3 }]);
  assert.deepEqual(await runCommand(exec, 'x', ['a'], { timeoutMs: 1000 }), { stdout: 'hi', stderr: 'e', code: 3, timedOut: false });
});

test('runCommand: error 이벤트는 reject 하지 않는다', async () => {
  const r = await runCommand(createFakeExec([]), 'nope', [], { timeoutMs: 1000 });
  assert.equal(r.code, null);
  assert.match(r.stderr, /ENOENT/);
});

test('runCommand: 타임아웃이면 kill 하고 부분 출력을 돌려준다', async () => {
  const exec = createFakeExec([{ match: () => true, stdout: 'partial', hang: true }]);
  const r = await runCommand(exec, 'du', [], { timeoutMs: 20 });
  assert.equal(r.stdout, 'partial');
  assert.equal(r.timedOut, true);
});

const DF_OUT = `Filesystem     1024-blocks      Used Available Capacity  Mounted on
/dev/disk3s3s1   1000 100 900 10%    /
/dev/disk3s1     1000 600 400 60%    /System/Volumes/Data
/dev/disk3s5     1000 100 900 10%    /Volumes/Recovery
/dev/disk5s1     2000 1900 100 95%    /Volumes/HDD 1T
/dev/disk7s1     1000 500 500 50%    /Volumes/Image
`;
const plist = (bus, name, uuid) => `<plist><dict><key>BusProtocol</key><string>${bus}</string>` +
  (name ? `<key>VolumeName</key><string>${name}</string>` : '') + (uuid ? `<key>VolumeUUID</key><string>${uuid}</string>` : '') + '</dict></plist>';
const isDiskutil = (mount) => (c, a) => c === '/usr/sbin/diskutil' && a[2] === mount;
const volExec = (extra = []) => createFakeExec([
  { match: (c) => c === '/bin/df', stdout: DF_OUT },
  { match: isDiskutil('/Volumes/Recovery'), stdout: plist('Apple Fabric', 'Recovery', 'R') },
  { match: isDiskutil('/Volumes/HDD 1T'), stdout: plist('USB', 'HDD_1T', 'U-1') },
  { match: isDiskutil('/Volumes/Image'), stdout: plist('Disk Image', 'Image', 'I') },
  ...extra,
]);

test('readVolumes: df -kPl 한 번, /Volumes 후보만 diskutil, USB만 남긴다', async () => {
  const exec = volExec();
  const vols = await createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME }).readVolumes();
  assert.deepEqual(exec.calls[0], { cmd: '/bin/df', args: ['-kPl'] });
  assert.deepEqual(vols.map((v) => [v.id, v.name, v.bus, v.percent]), [['main', 'Macintosh HD', 'internal', 60], ['U-1', 'HDD_1T', 'usb', 95]]);
  assert.deepEqual(exec.calls.filter((c) => c.cmd !== '/bin/df').map((c) => c.args), [
    ['info', '-plist', '/Volumes/Recovery'], ['info', '-plist', '/Volumes/HDD 1T'], ['info', '-plist', '/Volumes/Image'],
  ]);
});

test('readVolumes: diskutil 결과는 장치 기준으로 캐시하고, 사라진 장치는 캐시에서 지운다', async () => {
  const exec = volExec();
  const sc = createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME });
  await sc.readVolumes();
  await sc.readVolumes();
  assert.equal(exec.calls.filter((c) => c.cmd !== '/bin/df').length, 3, '두 번째는 캐시');
});

test('readVolumes: diskutil 실패는 결과로 캐시하지 않고 그 디스크만 이번에 뺀다(잠시 뒤 다시 묻는다)', async () => {
  let fail = true;
  const clock = { t: 0 };
  const exec = createFakeExec([
    { match: (c) => c === '/bin/df', stdout: DF_OUT },
    { match: (c, a) => c === '/usr/sbin/diskutil' && a[2] === '/Volumes/HDD 1T' && fail, code: 1 },
    { match: (c) => c === '/usr/sbin/diskutil', stdout: plist('USB', null, null) },
  ]);
  const sc = createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME, now: () => clock.t });
  assert.deepEqual((await sc.readVolumes()).map((v) => v.id), ['main', '/Volumes/Recovery', '/Volumes/Image']);
  fail = false;
  clock.t += 5 * 60e3;
  const again = await sc.readVolumes();
  assert.ok(again.some((v) => v.id === '/Volumes/HDD 1T' && v.name === 'HDD 1T'));
});

test('readVolumes: 주 디스크 줄이 없으면 throw', async () => {
  const exec = createFakeExec([{ match: (c) => c === '/bin/df', stdout: 'Filesystem x\n/dev/disk1 1 1 0 100% /\n' }]);
  await assert.rejects(createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME }).readVolumes(), /주 디스크/);
});

// macOS du는 -a 와 -d 를 함께 쓸 수 없다: 폴더는 du -d 2, 파일은 find -maxdepth 2 -type f -exec du -k 로 따로 잰다.
const isFind = (c) => c === '/usr/bin/find';
test('measureTree: 폴더(du -k -x -d 2)와 파일(find … -exec du -k)을 합친다', async () => {
  const R = '/Volumes/HDD 1T';
  const exec = createFakeExec([
    { match: isDu, stdout: `5\t${R}/a\n9\t${R}\n`, code: 1 },
    { match: isFind, stdout: `2\t${R}/f.bin\n1\t${R}/a/g\n` },
  ]);
  const sc = createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME });
  assert.deepEqual(await sc.measureTree(R), { partial: false, entries: [
    { path: `${R}/a`, bytes: 5120 }, { path: R, bytes: 9216 }, { path: `${R}/f.bin`, bytes: 2048 }, { path: `${R}/a/g`, bytes: 1024 },
  ] });
  assert.deepEqual(exec.calls.map((c) => [c.cmd, c.args]), [
    ['/usr/bin/du', ['-k', '-x', '-d', '2', R]],
    ['/usr/bin/find', [R, '-xdev', '-maxdepth', '2', '-type', 'f', '-exec', '/usr/bin/du', '-k', '{}', '+']],
  ]);
});

test('measureTree: 시간 제한에 걸리면 완성된 줄만 쓰고 partial, 남은 시간이 없으면 파일 측정은 건너뛴다', async () => {
  const R = '/Volumes/D';
  const slow = createFakeExec([{ match: isDu, stdout: `5\t${R}/a\n9\t${R}/b`, hang: true }, { match: isFind, stdout: `1\t${R}/f\n` }]);
  const r = await createScanner({ childProcess: slow, fs: createFakeFs(), home: HOME, treeTimeoutMs: 20 }).measureTree(R);
  assert.equal(r.partial, true);
  assert.deepEqual(r.entries.slice(0, 1), [{ path: `${R}/a`, bytes: 5120 }]);
  assert.ok(!r.entries.some((e) => e.path === `${R}/b`));
});

test('measureTree: 실행 실패(출력 없음)면 throw', async () => {
  await assert.rejects(createScanner({ childProcess: createFakeExec([]), fs: createFakeFs(), home: HOME }).measureTree('/x'));
});

test('measure: 공백 경로는 인자 하나, code 1 부분 출력도 사용', async () => {
  const fs = createFakeFs({
    [`${HOME}/Library/Application Support/Foo Bar/a`]: 'x',
    [`${HOME}/Library/Caches/pip/a`]: 'x',
  });
  const exec = createFakeExec([{ match: isDu, stdout: `100\t${HOME}/Library/Application Support/Foo Bar\ndu: x: Permission denied\n`, code: 1 }]);
  const { entries } = await createScanner({ childProcess: exec, fs, home: HOME }).measure(rules);
  assert.ok(exec.calls.some((c) => c.args.includes(`${HOME}/Library/Application Support/Foo Bar`)));
  assert.deepEqual(entries.find((e) => e.path.endsWith('Foo Bar')), { path: `${HOME}/Library/Application Support/Foo Bar`, bytes: 102400 });
});

test('measure: target은 깊이 4까지, 5는 제외, siblings 첨부, node_modules 안쪽 제외', async () => {
  const W = `${HOME}/workspace`;
  const fs = createFakeFs({
    [`${W}/a/target/x`]: '1', [`${W}/a/Cargo.toml`]: '1',
    [`${W}/a/b/c/target/x`]: '1',          // depth 4
    [`${W}/a/b/c/d/target/x`]: '1',        // depth 5
    [`${W}/p/node_modules/x/node_modules/y`]: '1',
  });
  const exec = createFakeExec([{ match: isDu, stdout: '' }]);
  await createScanner({ childProcess: exec, fs, home: HOME }).measure(rules);
  const paths = exec.calls.filter((c) => c.cmd === '/usr/bin/du').flatMap((c) => c.args.slice(1));
  assert.ok(paths.includes(`${W}/a/target`));
  assert.ok(paths.includes(`${W}/a/b/c/target`));
  assert.ok(!paths.includes(`${W}/a/b/c/d/target`));
  assert.ok(paths.includes(`${W}/p/node_modules`));
  assert.ok(!paths.includes(`${W}/p/node_modules/x/node_modules`));
});

test('measure: target 항목에 siblings', async () => {
  const W = `${HOME}/workspace`;
  const fs = createFakeFs({ [`${W}/a/target/x`]: '1', [`${W}/a/Cargo.toml`]: '1' });
  const exec = createFakeExec([{ match: isDu, stdout: `5\t${W}/a/target\n` }]);
  const { entries } = await createScanner({ childProcess: exec, fs, home: HOME }).measure(rules);
  const t = entries.find((e) => e.path === `${W}/a/target`);
  assert.deepEqual([...t.siblings].sort(), ['Cargo.toml', 'target']);
});

test('measure: 20개씩 묶고, 심볼릭 링크 제외, 고정 경로는 존재할 때만', async () => {
  const files = { [`${HOME}/.npm/_cacache/x`]: '1', __links: { [`${HOME}/linkdir`]: '/elsewhere' } };
  for (let i = 0; i < 25; i++) files[`${HOME}/d${i}/x`] = '1';
  files[`${HOME}/linkdir`] = undefined; delete files[`${HOME}/linkdir`];
  const fs = createFakeFs(files);
  const origReaddir = fs.readdir;
  fs.readdir = async (p) => { const r = await origReaddir(p); return p === HOME ? [...r, { name: 'linkdir', isFile: false, isDirectory: false, isSymbolicLink: true }] : r; };
  const exec = createFakeExec([{ match: isDu, stdout: '' }]);
  await createScanner({ childProcess: exec, fs, home: HOME }).measure(rules);
  const du = exec.calls.filter((c) => c.cmd === '/usr/bin/du');
  assert.ok(du.length >= 2);
  assert.ok(du.every((c) => c.args[0] === '-sk' && c.args.length - 1 <= 20));
  const all = du.flatMap((c) => c.args.slice(1));
  assert.ok(!all.includes(`${HOME}/linkdir`));
  assert.ok(all.includes(`${HOME}/.npm/_cacache`));
  assert.ok(!all.includes(`${HOME}/.gradle/caches`));
});

test('measure: 한 세그먼트 전체가 *인 규칙(~/.gemini/*/browser_recordings)을 펼쳐 측정한다', async () => {
  const fs = createFakeFs({
    [`${HOME}/.gemini/antigravity/browser_recordings/a.webm`]: 'x',
    [`${HOME}/.gemini/other/notes.txt`]: 'x',
    [`${HOME}/.gemini/file.json`]: 'x',
    [`${HOME}/real/browser_recordings/b`]: 'x',
    __links: { [`${HOME}/.gemini/linked`]: `${HOME}/real` },
  });
  const origReaddir = fs.readdir;
  fs.readdir = async (p) => { const r = await origReaddir(p); return p === `${HOME}/.gemini` ? [...r, { name: 'linked', isFile: false, isDirectory: false, isSymbolicLink: true }] : r; };
  const rec = `${HOME}/.gemini/antigravity/browser_recordings`;
  const exec = createFakeExec([{ match: isDu, stdout: `7\t${rec}\n` }]);
  const gem = { version: 1, rules: [
    { pattern: '~/.gemini/*/browser_recordings', tier: 'review', label: 'Gemini 브라우저 녹화' },
    { pattern: '~/**/x/*', tier: 'review', label: 'no' },
  ] };
  const { entries } = await createScanner({ childProcess: exec, fs, home: HOME }).measure(gem);
  const all = exec.calls.filter((c) => c.cmd === '/usr/bin/du').flatMap((c) => c.args.slice(1));
  assert.ok(all.includes(rec));
  assert.ok(!all.includes(`${HOME}/.gemini/other/browser_recordings`));
  assert.ok(!all.includes(`${HOME}/.gemini/linked/browser_recordings`));
  assert.ok(!all.some((a) => a.includes('*')));
  assert.deepEqual(entries.find((e) => e.path === rec), { path: rec, bytes: 7 * 1024 });
});

test('measure: du 타임아웃이면 줄바꿈 없이 잘린 마지막 줄은 버린다', async () => {
  const fs = createFakeFs({ [`${HOME}/aa/x`]: '1', [`${HOME}/ab/x`]: '1' });
  const exec = createFakeExec([{ match: isDu, stdout: `5\t${HOME}/aa\n9\t${HOME}/ab`, hang: true }]);
  const { entries } = await createScanner({ childProcess: exec, fs, home: HOME, duTimeoutMs: 20 }).measure({ rules: [] });
  // "9\t~/ab" 는 "~/abc…" 가 잘린 것일 수 있으므로 믿지 않는다.
  assert.deepEqual(entries, [{ path: `${HOME}/aa`, bytes: 5 * 1024 }]);
});

test('measure: 타임아웃이 아니면 줄바꿈 없는 마지막 줄도 쓴다', async () => {
  const fs = createFakeFs({ [`${HOME}/aa/x`]: '1' });
  const exec = createFakeExec([{ match: isDu, stdout: `5\t${HOME}/aa` }]);
  const { entries } = await createScanner({ childProcess: exec, fs, home: HOME }).measure({ rules: [] });
  assert.deepEqual(entries, [{ path: `${HOME}/aa`, bytes: 5 * 1024 }]);
});

test('measureTree: 외장 디스크에서 du가 권한 오류 밖의 오류로 끝나면 일부만 측정, 홈은 그대로', async () => {
  const R = '/Volumes/D';
  const run = (stderr, opts) => createScanner({ childProcess: createFakeExec([
    { match: isDu, stdout: `5\t${R}/a\n9\t${R}\n`, stderr, code: 1 }, { match: isFind, stdout: '' },
  ]), fs: createFakeFs(), home: HOME }).measureTree(R, opts);
  assert.equal((await run(`du: ${R}/a/x: Input/output error\n`, { external: true })).partial, true);
  assert.equal((await run(`du: ${R}/.Spotlight-V100: Operation not permitted\n`, { external: true })).partial, false, '권한 오류만이면 완전한 측정');
  assert.equal((await run(`du: ${R}/a/x: Input/output error\n`)).partial, false, '홈(외장 아님)은 종료 코드로 판단하지 않는다');
});

test('readVolumes: 실패한 diskutil은 5분 동안 다시 묻지 않는다', async () => {
  const clock = { t: 0 };
  const exec = createFakeExec([
    { match: (c) => c === '/bin/df', stdout: DF_OUT },
    { match: isDiskutil('/Volumes/HDD 1T'), code: 1 },
    { match: (c) => c === '/usr/sbin/diskutil', stdout: plist('Apple Fabric', 'x', 'y') },
  ]);
  const sc = createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME, now: () => clock.t });
  const hdd = () => exec.calls.filter((c) => c.args[2] === '/Volumes/HDD 1T').length;
  await sc.readVolumes();
  clock.t += 60e3;
  await sc.readVolumes();
  assert.equal(hdd(), 1);
  clock.t += 5 * 60e3;
  await sc.readVolumes();
  assert.equal(hdd(), 2);
});

test('runCommand: 바이트 조각 사이에서 잘린 한글도 깨지지 않는다(문자열 조각은 그대로)', async () => {
  const bytes = new TextEncoder().encode('5\t/Volumes/백업/사진\n');
  const cut = 12; // "백"(11~13바이트) 가운데
  const exec = createFakeExec([{ match: () => true, chunks: [bytes.slice(0, cut), bytes.slice(cut)] }]);
  assert.equal((await runCommand(exec, 'du', [], { timeoutMs: 1000 })).stdout, '5\t/Volumes/백업/사진\n');
  const strs = createFakeExec([{ match: () => true, chunks: ['가', '나'] }]);
  assert.equal((await runCommand(strs, 'x', [], { timeoutMs: 1000 })).stdout, '가나');
});

test('runCommand: 명령은 UTF-8 로케일로 실행한다(없으면 macOS du·find가 한글 이름을 ?로 바꾼다)', async () => {
  const exec = createFakeExec([{ match: () => true, stdout: '' }]);
  await runCommand(exec, '/usr/bin/du', ['-k'], { timeoutMs: 1000 });
  const env = exec.spawnOpts[0]?.env ?? {};
  assert.match(env.LC_ALL ?? '', /UTF-8$/);
  assert.match(env.LANG ?? '', /UTF-8$/);
  assert.ok(env.PATH, '환경을 통째로 바꾸는 경우에도 PATH는 남긴다');
});
