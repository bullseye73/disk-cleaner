import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeExec } from './fakes.js';

const run = (child) => new Promise((resolve) => {
  const r = { out: '', events: [] };
  child.stdout.on('data', (d) => { r.out += d; });
  child.on('error', (e) => { r.events.push(['error', e.message]); resolve(r); });
  child.on('exit', (code, sig) => { r.events.push(['exit', code, sig]); resolve(r); });
});

test('createFakeExec: 응답 없는 호출은 error 이벤트를 내고 기록된다', async () => {
  const exec = createFakeExec([]);
  const r = await run(exec.spawn('du', ['-k']));
  assert.deepEqual(r.events, [['error', 'ENOENT: no fake response for du']]);
  assert.deepEqual(exec.calls, [{ cmd: 'du', args: ['-k'] }]);
});

test('createFakeExec: 매치된 응답은 stdout과 종료 코드를 낸다', async () => {
  const exec = createFakeExec([{ match: (c) => c === 'df', stdout: 'x', code: 1 }]);
  const r = await run(exec.spawn('df', []));
  assert.equal(r.out, 'x');
  assert.deepEqual(r.events, [['exit', 1, null]]);
});

test('createFakeExec: hang은 kill 전까지 끝나지 않고 SIGTERM으로 끝난다', async () => {
  const exec = createFakeExec([{ match: () => true, hang: true }]);
  const child = exec.spawn('du', []);
  const p = run(child);
  await new Promise((r) => setTimeout(r, 10));
  child.kill();
  assert.deepEqual((await p).events, [['exit', null, 'SIGTERM']]);
});
