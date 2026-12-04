import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../src/platform/store.js';
import { createFakeFs } from './fakes.js';
import { initialAlertState } from '../src/core/alerts.js';
import { lockedExclusions } from '../src/core/paths.js';

const home = '/Users/u';
const dir = `${home}/.disk-cleaner`;
const defaultRules = { version: 1, rules: [{ id: 'a' }] };
const mk = (initial = {}) => {
  const fs = createFakeFs(initial);
  return { fs, store: createStore({ fs, home, defaultRules }) };
};
const quiet = (fn) => async () => {
  const orig = console.warn;
  const warns = [];
  console.warn = (...a) => warns.push(a);
  try { await fn(warns); } finally { console.warn = orig; }
};

test('빈 fs에서 loadRules는 기본 규칙을 돌려주고 파일을 만든다', async () => {
  const { fs, store } = mk();
  assert.deepEqual(await store.loadRules(), defaultRules);
  assert.deepEqual(JSON.parse(fs.files[`${dir}/rules.json`]), defaultRules);
});

test('깨진 rules.json은 기본값을 쓰되 덮어쓰지 않고 한 번만 경고한다', quiet(async (warns) => {
  const { fs, store } = mk({ [`${dir}/rules.json`]: '{bad' });
  assert.deepEqual(await store.loadRules(), defaultRules);
  await store.loadRules();
  assert.equal(fs.files[`${dir}/rules.json`], '{bad');
  assert.equal(warns.length, 1);
}));

test('깨진 state.json이면 initialAlertState', quiet(async () => {
  const { store } = mk({ [`${dir}/state.json`]: '{bad' });
  assert.deepEqual(await store.loadState(), initialAlertState());
}));

test('state 저장 후 읽기, 없으면 기본값', async () => {
  const { store } = mk();
  assert.deepEqual(await store.loadState(), initialAlertState());
  await store.saveState({ notifiedLevel: 90, spikeActive: true });
  assert.deepEqual(await store.loadState(), { notifiedLevel: 90, spikeActive: true });
});

test('history의 깨진 줄은 건너뛴다', quiet(async () => {
  const good = { t: 1, kind: 'df', usedBytes: 5, percent: 10 };
  const { store } = mk({ [`${dir}/history.jsonl`]: `${JSON.stringify(good)}\n{bad\n` });
  assert.deepEqual(await store.loadHistory(), [good]);
}));

test('history 없으면 빈 배열, appendRecord는 줄을 덧붙인다', async () => {
  const { fs, store } = mk();
  assert.deepEqual(await store.loadHistory(), []);
  await store.appendRecord({ t: 1, kind: 'df', usedBytes: 1, percent: 1 });
  await store.appendRecord({ t: 2, kind: 'df', usedBytes: 2, percent: 2 });
  assert.equal(fs.files[`${dir}/history.jsonl`].split('\n').filter(Boolean).length, 2);
  assert.equal((await store.loadHistory()).length, 2);
});

test('compactHistory는 오래된 기록을 제거해 다시 쓴다', async () => {
  const now = 100 * 86400e3;
  const old = { t: now - 40 * 86400e3, kind: 'df', usedBytes: 1, percent: 1 };
  const fresh = { t: now - 1000, kind: 'df', usedBytes: 2, percent: 2 };
  const { store } = mk();
  await store.appendRecord(old);
  await store.appendRecord(fresh);
  await store.compactHistory(now);
  assert.deepEqual(await store.loadHistory(), [fresh]);
});

test('saveExclusions는 잠긴 예외를 빼고 정규화해 저장한다', async () => {
  const { fs, store } = mk();
  await store.saveExclusions([...lockedExclusions(home), '~/x']);
  assert.deepEqual(JSON.parse(fs.files[`${dir}/exclusions.json`]), { version: 1, paths: ['/Users/u/x'] });
});

test('loadExclusions는 잠긴 예외를 먼저, 중복 없이 합친다', async () => {
  const locked = lockedExclusions(home);
  const { store } = mk({
    [`${dir}/exclusions.json`]: JSON.stringify({ version: 1, paths: ['/Users/u/x', '/users/u/X', locked[1].toUpperCase()] }),
  });
  assert.deepEqual(await store.loadExclusions(), [...locked, '/Users/u/x']);
});

test('exclusions.json이 없거나 깨져도 잠긴 예외만 돌려준다', quiet(async () => {
  assert.deepEqual(await mk().store.loadExclusions(), lockedExclusions(home));
  const { store } = mk({ [`${dir}/exclusions.json`]: 'nope' });
  assert.deepEqual(await store.loadExclusions(), lockedExclusions(home));
}));
