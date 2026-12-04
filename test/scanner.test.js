import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeFs, createFakeExec } from './fakes.js';
import { runCommand, createScanner } from '../src/platform/scanner.js';

const HOME = '/Users/me';
const isDu = (cmd) => cmd === 'du';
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

test('readUsage: df -k /System/Volumes/Data', async () => {
  const out = 'Filesystem 1024-blocks Used Available Capacity iused ifree %iused Mounted on\n/dev/disk3s5 1000 600 400 60% 1 2 3% /System/Volumes/Data\n';
  const exec = createFakeExec([{ match: (c) => c === 'df', stdout: out }]);
  const u = await createScanner({ childProcess: exec, fs: createFakeFs(), home: HOME }).readUsage();
  assert.equal(u.percent, 60);
  assert.deepEqual(exec.calls[0], { cmd: 'df', args: ['-k', '/System/Volumes/Data'] });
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
  const paths = exec.calls.filter((c) => c.cmd === 'du').flatMap((c) => c.args.slice(1));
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
  const du = exec.calls.filter((c) => c.cmd === 'du');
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
  const all = exec.calls.filter((c) => c.cmd === 'du').flatMap((c) => c.args.slice(1));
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
