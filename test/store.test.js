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

test('dirName을 주면 그 폴더에 저장한다(검증용 사본이 본 앱 데이터와 섞이지 않게)', async () => {
  const fs = createFakeFs({});
  const store = createStore({ fs, home, defaultRules, dirName: '.disk-cleaner-test' });
  await store.loadRules();
  assert.ok(fs.files[`${home}/.disk-cleaner-test/rules.json`]);
  assert.equal(fs.files[`${dir}/rules.json`], undefined);
});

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
  assert.deepEqual(await store.loadExclusions(), { paths: [...locked, '/Users/u/x'], broken: false });
});

test('exclusions.json이 없으면 잠긴 예외만, broken=false', async () => {
  assert.deepEqual(await mk().store.loadExclusions(), { paths: lockedExclusions(home), broken: false });
});

test('exclusions.json이 깨졌거나 형식이 다르면 잠긴 예외만, broken=true', quiet(async () => {
  for (const text of ['nope', '[]', '{}', '{"paths":5}', 'null']) {
    const { store } = mk({ [`${dir}/exclusions.json`]: text });
    assert.deepEqual(await store.loadExclusions(), { paths: lockedExclusions(home), broken: true }, text);
  }
}));

test('backupBroken이면 저장 전에 exclusions.json.broken-<ms> 로 옮기고, 백업끼리 덮어쓰지 않는다', quiet(async () => {
  const clock = { t: 1000 };
  const fs = createFakeFs({ [`${dir}/exclusions.json`]: '{"paths":["/Users/u/중요"' });
  const store = createStore({ fs, home, defaultRules, now: () => clock.t });
  await store.saveExclusions(['~/y'], { backupBroken: true });
  assert.equal(fs.files[`${dir}/exclusions.json.broken-1000`], '{"paths":["/Users/u/중요"');
  assert.deepEqual(JSON.parse(fs.files[`${dir}/exclusions.json`]), { version: 1, paths: ['/Users/u/y'] });
  fs.files[`${dir}/exclusions.json`] = 'again broken';
  clock.t = 2000;
  await store.saveExclusions(['~/z'], { backupBroken: true });
  assert.equal(fs.files[`${dir}/exclusions.json.broken-1000`], '{"paths":["/Users/u/중요"');
  assert.equal(fs.files[`${dir}/exclusions.json.broken-2000`], 'again broken');
}));

test('저장은 파일을 다시 읽어 판단하지 않는다: 일시적 읽기 오류 뒤 정상 읽기여도 backupBroken이면 백업한다', quiet(async () => {
  const fs = createFakeFs({ [`${dir}/exclusions.json`]: JSON.stringify({ version: 1, paths: ['/Users/u/real'] }) });
  const orig = fs.readFile;
  let fail = true;
  fs.readFile = async (p, enc) => { if (fail && p.endsWith('exclusions.json')) { fail = false; throw Object.assign(new Error('EIO'), { code: 'EIO' }); } return orig(p, enc); };
  const store = createStore({ fs, home, defaultRules, now: () => 5 });
  const { broken } = await store.loadExclusions();
  assert.equal(broken, true);
  await store.saveExclusions(['~/new'], { backupBroken: true });
  assert.deepEqual(JSON.parse(fs.files[`${dir}/exclusions.json.broken-5`]), { version: 1, paths: ['/Users/u/real'] });
}));

test('backupBroken인데 파일이 없으면 백업 없이 저장한다', async () => {
  const { fs, store } = mk();
  await store.saveExclusions(['~/y'], { backupBroken: true });
  assert.deepEqual(JSON.parse(fs.files[`${dir}/exclusions.json`]), { version: 1, paths: ['/Users/u/y'] });
});

test('백업 rename이 실패하면 덮어쓰지 않고 오류를 낸다', quiet(async () => {
  const { fs, store } = mk({ [`${dir}/exclusions.json`]: 'nope' });
  fs.rename = async () => { throw new Error('EACCES'); };
  await assert.rejects(store.saveExclusions(['~/y'], { backupBroken: true }));
  assert.equal(fs.files[`${dir}/exclusions.json`], 'nope');
}));

// ---- fix round 1 ----
test('rules.json이 null/[]/5/rules 없는 객체면 기본값 + 경고', quiet(async (warns) => {
  for (const bad of ['null', '[]', '5', '{"version":1}']) {
    const { store } = mk({ [`${dir}/rules.json`]: bad });
    assert.deepEqual(await store.loadRules(), defaultRules, bad);
  }
  assert.equal(warns.length, 4);
}));

test('state.json이 배열/null/숫자면 initialAlertState, 객체면 병합', quiet(async () => {
  for (const bad of ['[1,2]', 'null', '5']) {
    const { store } = mk({ [`${dir}/state.json`]: bad });
    assert.deepEqual(await store.loadState(), initialAlertState(), bad);
  }
  const { store } = mk({ [`${dir}/state.json`]: '{"notifiedLevel":90}' });
  assert.deepEqual(await store.loadState(), { notifiedLevel: 90, spikeActive: false });
}));

test('history의 null/5/잘못된 모양 줄은 건너뛴다', quiet(async () => {
  const good = { t: 1, kind: 'df', usedBytes: 5, percent: 10 };
  const lines = ['null', '5', '{"t":"x","kind":"df"}', '{"t":1,"kind":"zz"}', JSON.stringify(good)];
  const { store } = mk({ [`${dir}/history.jsonl`]: lines.join('\n') + '\n' });
  assert.deepEqual(await store.loadHistory(), [good]);
  await store.compactHistory(10);
}));

test('읽기 오류(EACCES)면 compactHistory는 다시 쓰지 않는다', quiet(async () => {
  const good = JSON.stringify({ t: 1, kind: 'df', usedBytes: 5, percent: 10 }) + '\n';
  const real = createFakeFs({ [`${dir}/history.jsonl`]: good });
  const fs = { ...real, readFile: async () => { throw Object.assign(new Error('EACCES: denied'), { code: 'EACCES' }); } };
  await createStore({ fs, home, defaultRules }).compactHistory(5);
  assert.equal(real.files[`${dir}/history.jsonl`], good);
}));

test('history가 없으면 compactHistory는 파일을 만들지 않는다', async () => {
  const { fs, store } = mk();
  await store.compactHistory(5);
  assert.equal(`${dir}/history.jsonl` in fs.files, false);
});

test('code === ENOENT 오류도 없는 파일로 취급한다', async () => {
  const real = createFakeFs();
  const fs = { ...real, readFile: async () => { throw Object.assign(new Error('no'), { code: 'ENOENT' }); } };
  assert.deepEqual(await createStore({ fs, home, defaultRules }).loadHistory(), []);
});

test('compactHistory와 동시에 appendRecord해도 추가 기록이 남는다', async () => {
  const now = 100 * 86400e3;
  const { store } = mk();
  await store.appendRecord({ t: now - 1000, kind: 'df', usedBytes: 1, percent: 1 });
  const added = { t: now, kind: 'df', usedBytes: 2, percent: 2 };
  await Promise.all([store.compactHistory(now), store.appendRecord(added)]);
  const h = await store.loadHistory();
  assert.equal(h.length, 2);
  assert.deepEqual(h[1], added);
});

test('쓰기는 임시 파일 후 rename으로 한다', async () => {
  const real = createFakeFs();
  const renames = [];
  const fs = { ...real, rename: async (a, b) => { renames.push([a, b]); return real.rename(a, b); } };
  const store = createStore({ fs, home, defaultRules });
  await store.saveState({ notifiedLevel: 0, spikeActive: false });
  await store.appendRecord({ t: 1, kind: 'df', usedBytes: 1, percent: 1 });
  await store.compactHistory(2);
  assert.deepEqual(renames.map((r) => r[1]), [`${dir}/state.json`, `${dir}/history.jsonl`]);
  assert.ok(renames.every(([a, b]) => a === `${b}.tmp`));
  assert.equal(Object.keys(real.files).some((k) => k.endsWith('.tmp')), false);
});

test('첫 실행 rules.json 쓰기가 실패해도 기본 규칙을 돌려준다', quiet(async (warns) => {
  const real = createFakeFs();
  const fs = { ...real, writeFile: async () => { throw new Error('EROFS'); } };
  assert.deepEqual(await createStore({ fs, home, defaultRules }).loadRules(), defaultRules);
  assert.equal(warns.length, 1);
}));

test('rules.json의 잘못된 규칙은 한 번 경고하고 빼고, 나머지는 쓴다', quiet(async (warns) => {
  const good = { pattern: '~/.npm/_cacache', tier: 'safe', label: 'npm' };
  const rules = { version: 1, projectRoots: ['~/w'], rules: [
    good, null, 5, { pattern: 3, tier: 'safe', label: 'a' }, { pattern: '~/a', tier: 'maybe', label: 'a' },
    { pattern: '~/a', tier: 'review' }, { pattern: '~/b', tier: 'review', label: 'b', exclude: [1] },
    { pattern: '~/c', tier: 'review', label: 'c', exclude: ['x*'] },
  ] };
  const { store } = mk({ [`${dir}/rules.json`]: JSON.stringify(rules) });
  const r = await store.loadRules();
  assert.deepEqual(r, { ...rules, rules: [good, { pattern: '~/c', tier: 'review', label: 'c', exclude: ['x*'] }] });
  assert.equal(warns.length, 1);
  await store.loadRules();
  assert.equal(warns.length, 1);
}));

test('설정: 없거나 깨졌거나 선택지 밖이면 기본 최소 크기, 저장 후 다시 읽는다', quiet(async () => {
  const { DEFAULT_MIN_BYTES } = await import('../src/core/threshold.js');
  const GB = 1024 ** 3;
  assert.deepEqual(await mk().store.loadSettings(), { minBytes: DEFAULT_MIN_BYTES });
  assert.deepEqual(await mk({ [`${dir}/settings.json`]: '{bad' }).store.loadSettings(), { minBytes: DEFAULT_MIN_BYTES });
  assert.deepEqual(await mk({ [`${dir}/settings.json`]: '{"minBytes":7}' }).store.loadSettings(), { minBytes: DEFAULT_MIN_BYTES });
  const { fs, store } = mk();
  await store.saveSettings({ minBytes: GB });
  assert.deepEqual(JSON.parse(await fs.readFile(`${dir}/settings.json`, 'utf8')), { minBytes: GB });
  assert.deepEqual(await store.loadSettings(), { minBytes: GB });
}));

test('trees.json: 없으면 빈 객체, 저장 후 읽기, 깨졌거나 형식이 틀린 항목은 버린다', quiet(async () => {
  const { fs, store } = mk();
  assert.deepEqual(await store.loadTrees(), {});
  const tree = { name: 'u', path: home, bytes: 5, children: [] };
  await store.saveTrees({ main: { v: 2, t: 1, root: home, partial: false, tree } });
  assert.deepEqual(await store.loadTrees(), { main: { v: 2, t: 1, root: home, partial: false, tree } });
  fs.files[`${dir}/trees.json`] = JSON.stringify({ a: { v: 2, t: 1, root: '/x', partial: true, tree }, b: { t: 'x' }, c: 5 });
  assert.deepEqual(Object.keys(await store.loadTrees()), ['a']);
  fs.files[`${dir}/trees.json`] = '{bad';
  assert.deepEqual(await store.loadTrees(), {});
}));

test('예전 state.json(volumes 없음)도 그대로 읽고, volumes가 있으면 함께 돌려준다', async () => {
  const { store } = mk({ [`${dir}/state.json`]: JSON.stringify({ notifiedLevel: 90, spikeActive: false }) });
  assert.deepEqual(await store.loadState(), { notifiedLevel: 90, spikeActive: false });
  const vols = { u: { notifiedLevel: 95, spikeActive: false } };
  await store.saveState({ notifiedLevel: 0, spikeActive: false, volumes: vols });
  assert.deepEqual((await store.loadState()).volumes, vols);
});

test('trees.json: 예전 형식(v 없음, 한글이 ?로 깨졌을 수 있음)은 버려 다시 재게 한다', quiet(async () => {
  const { fs, store } = mk();
  const tree = { name: 'u', path: home, bytes: 5, children: [{ name: '????', path: `${home}/????`, bytes: 5, children: [] }] };
  fs.files[`${dir}/trees.json`] = JSON.stringify({ main: { t: 1, root: home, partial: false, tree } });
  assert.deepEqual(await store.loadTrees(), {});
}));
