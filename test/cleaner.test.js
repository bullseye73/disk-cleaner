import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeFs, createFakeShell } from './fakes.js';
import { trashSelected, expandExclusions } from '../src/platform/cleaner.js';

const HOME = '/Users/me';
const VM = `${HOME}/Library/Application Support/Claude/vm_bundles`;
const cand = (path, o = {}) => ({ path, bytes: 100, tier: 'safe', label: 'x', checked: true, locked: false, reason: '', ...o });
const run = (candidates, { links = {}, shell = createFakeShell(), exclusions = [] } = {}) =>
  trashSelected(candidates, { shell, fs: createFakeFs({ __links: links }), exclusions, home: HOME }).then((r) => ({ ...r, shell }));

test('체크된 안전 항목 2개를 휴지통으로 옮긴다', async () => {
  const r = await run([cand(`${HOME}/.npm/_cacache`, { bytes: 5 }), cand(`${HOME}/Library/Caches/a`, { bytes: 7 })]);
  assert.deepEqual(r.shell.trashed, [`${HOME}/.npm/_cacache`, `${HOME}/Library/Caches/a`]);
  assert.deepEqual(r.moved, [{ path: `${HOME}/.npm/_cacache`, bytes: 5 }, { path: `${HOME}/Library/Caches/a`, bytes: 7 }]);
  assert.deepEqual(r.failed, []);
});

test('checked:false 는 건너뛴다 (failed에도 없음)', async () => {
  const r = await run([cand(`${HOME}/a`, { checked: false })]);
  assert.deepEqual(r.shell.trashed, []);
  assert.deepEqual(r.failed, []);
});

test('locked 는 checked 로 조작돼도 건너뛴다', async () => {
  const r = await run([cand(`${HOME}/a`, { locked: true, checked: true })]);
  assert.deepEqual(r.shell.trashed, []);
  assert.deepEqual(r.failed, []);
});

test('예외 폴더를 가리키는 심볼릭 링크는 막는다', async () => {
  const r = await run([cand(`${HOME}/link`)], { links: { [`${HOME}/link`]: VM } });
  assert.deepEqual(r.shell.trashed, []);
  assert.deepEqual(r.failed, [{ path: `${HOME}/link`, reason: '예외 폴더' }]);
});

test('홈 밖을 가리키는 링크는 막는다', async () => {
  const r = await run([cand(`${HOME}/link`)], { links: { [`${HOME}/link`]: '/etc' } });
  assert.deepEqual(r.failed, [{ path: `${HOME}/link`, reason: '홈 폴더 밖' }]);
});

test('원래 경로가 막히면 사유 매핑대로 failed', async () => {
  const r = await run([cand(`${HOME}/Documents`), cand(HOME), cand(`${HOME}/Library/Application Support/Claude`), cand('/etc/x'), cand(`${HOME}/keep/x`)],
    { exclusions: [`${HOME}/keep`] });
  assert.deepEqual(r.failed.map((f) => f.reason), ['사용자 폴더', '사용자 폴더', '예외 폴더 포함', '홈 폴더 밖', '예외 폴더']);
  assert.deepEqual(r.shell.trashed, []);
});

test('둘 다 막히면 원래 경로의 사유를 쓴다', async () => {
  const r = await run([cand(`${HOME}/Documents`)], { links: { [`${HOME}/Documents`]: '/etc' } });
  assert.deepEqual(r.failed, [{ path: `${HOME}/Documents`, reason: '사용자 폴더' }]);
});

test('realpath 가 reject 되면 trash 하지 않고 오류 메시지를 사유로', async () => {
  const fs = { ...createFakeFs(), realpath: async (p) => { throw new Error(`ENOENT: no such file or directory, '${p}'`); } };
  const shell = createFakeShell();
  const r = await trashSelected([cand(`${HOME}/gone`)], { shell, fs, exclusions: [], home: HOME });
  assert.deepEqual(shell.trashed, []);
  assert.equal(r.failed.length, 1);
  assert.match(r.failed[0].reason, /^ENOENT:/);
});

test('첫 trashItem 이 실패해도 두 번째는 처리한다', async () => {
  const shell = createFakeShell({ failOn: [`${HOME}/a`] });
  const r = await run([cand(`${HOME}/a`), cand(`${HOME}/b`)], { shell });
  assert.deepEqual(r.shell.trashed, [`${HOME}/b`]);
  assert.deepEqual(r.moved, [{ path: `${HOME}/b`, bytes: 100 }]);
  assert.equal(r.failed[0].path, `${HOME}/a`);
  assert.match(r.failed[0].reason, /trash failed/);
});

test('cleaner.js 소스에 fs.rm / rmdir 이 없다', () => {
  const src = readFileSync(new URL('../src/platform/cleaner.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('fs.rm'));
  assert.ok(!src.includes('rmdir'));
});

test('심볼릭 링크 예외(~/proj → ~/work/proj)의 실제 경로 안쪽도 막는다', async () => {
  const links = { [`${HOME}/proj`]: `${HOME}/work/proj` };
  const r = await run([cand(`${HOME}/work/proj/target`)], { links, exclusions: [`${HOME}/proj`] });
  assert.deepEqual(r.shell.trashed, []);
  assert.deepEqual(r.failed, [{ path: `${HOME}/work/proj/target`, reason: '예외 폴더' }]);
});

test('예외의 realpath가 실패해도 원래 예외는 그대로 적용한다', async () => {
  const shell = createFakeShell();
  const fs = createFakeFs();
  fs.realpath = async (p) => { if (p === `${HOME}/proj`) throw new Error('ENOENT'); return p; };
  const r = await trashSelected([cand(`${HOME}/proj/target`), cand(`${HOME}/other`)], { shell, fs, exclusions: [`${HOME}/proj`], home: HOME });
  assert.deepEqual(shell.trashed, [`${HOME}/other`]);
  assert.deepEqual(r.failed, [{ path: `${HOME}/proj/target`, reason: '예외 폴더' }]);
});

test('expandExclusions: 원래 경로와 실제 경로를 합친다(중복 없음)', async () => {
  const fs = createFakeFs({ __links: { [`${HOME}/proj`]: `${HOME}/work/proj` } });
  assert.deepEqual(await expandExclusions([`${HOME}/proj`, '~/a'], { fs, home: HOME }),
    [`${HOME}/proj`, `${HOME}/a`, `${HOME}/work/proj`]);
});
