import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchPattern, classify } from '../src/core/rules.js';

const home = '/Users/u';
const rules = JSON.parse(readFileSync(new URL('../data/default-rules.json', import.meta.url), 'utf8'));
const run = (o) => classify({ entries: [], growth: [], rules, exclusions: [], home, ...o });
const all = (r) => [...r.recommended, ...r.review];
const find = (r, p) => all(r).find((c) => c.path === p);

test('matchPattern: 부분 일치 와일드카드', () => {
  assert.equal(matchPattern('~/Library/Caches/*.ShipIt', '/Users/u/Library/Caches/com.google.antigravity-ide.ShipIt', home), true);
  assert.equal(matchPattern('~/Library/Caches/*.ShipIt', '/Users/u/Library/Caches/a/b.ShipIt', home), false);
});
test('matchPattern: **/name', () => {
  assert.equal(matchPattern('**/target', '/Users/u/workspace/a/b/target', home), true);
  assert.equal(matchPattern('**/target', '/Users/u/workspace/a/targets', home), false);
  assert.equal(matchPattern('~/.npm/_cacache', '/users/U/.NPM/_cacache', home), true);
});
test('npm 캐시는 추천, 체크됨', () => {
  const r = run({ entries: [{ path: '/Users/u/.npm/_cacache', bytes: 100 }] });
  const c = r.recommended[0];
  assert.equal(c.tier, 'safe'); assert.equal(c.checked, true); assert.equal(c.locked, false);
  assert.equal(c.label, 'npm 캐시');
});
test('target은 Cargo.toml 형제가 있을 때만', () => {
  const p = '/Users/u/workspace/x/target';
  assert.equal(all(run({ entries: [{ path: p, bytes: 5, siblings: ['src'] }] })).length, 0);
  assert.equal(all(run({ entries: [{ path: p, bytes: 5 }] })).length, 0);
  assert.equal(run({ entries: [{ path: p, bytes: 5, siblings: ['Cargo.toml'] }] }).recommended.length, 1);
});
test('growth ~/.hermes는 review/growth/미체크', () => {
  const c = run({ growth: [{ path: '/Users/u/.hermes', bytes: 9, growthBytes: 4 }] }).review[0];
  assert.equal(c.tier, 'growth'); assert.equal(c.checked, false); assert.equal(c.growthBytes, 4);
  assert.equal(c.label, '최근 크게 늘어난 폴더'); assert.equal(c.bytes, 9);
});
test('예외를 품은 폴더는 잠김', () => {
  const c = run({ growth: [{ path: '/Users/u/Library/Application Support/Claude', bytes: 9, growthBytes: 4 }] }).review[0];
  assert.equal(c.locked, true); assert.equal(c.checked, false); assert.equal(c.reason, '예외 폴더 포함');
});
test('사용자 폴더는 info', () => {
  const c = run({ growth: [{ path: '/Users/u/Documents', bytes: 9, growthBytes: 4 }] }).review[0];
  assert.equal(c.tier, 'info'); assert.equal(c.locked, true); assert.equal(c.checked, false); assert.equal(c.reason, '사용자 폴더');
});
test('사용자 예외는 제외', () => {
  const r = run({ growth: [{ path: '/Users/u/.hermes', bytes: 9, growthBytes: 4 }], exclusions: ['~/.hermes'] });
  assert.equal(all(r).length, 0);
});
test('com.apple.* 캐시는 제외, 다른 서드파티 캐시는 review', () => {
  const r = run({ entries: [
    { path: '/Users/u/Library/Caches/com.apple.helpd', bytes: 9 },
    { path: '/Users/u/Library/Caches/com.foo.bar', bytes: 9 },
  ] });
  assert.equal(all(r).length, 1);
  assert.equal(r.review[0].tier, 'review'); assert.equal(r.review[0].checked, false);
});
test('명시된 캐시가 일반 캐시 규칙보다 우선', () => {
  const r = run({ entries: [{ path: '/Users/u/Library/Caches/Homebrew', bytes: 9 }] });
  assert.equal(r.recommended.length, 1);
});
test('규칙+growth 병합, 0바이트 제외, 내림차순, 홈 밖 제외', () => {
  const r = run({
    entries: [
      { path: '/Users/u/.npm/_cacache', bytes: 10 },
      { path: '/Users/u/.npm/_npx', bytes: 30 },
      { path: '/Users/u/.gradle/caches', bytes: 0 },
      { path: '/opt/x/node_modules', bytes: 99 },
    ],
    growth: [{ path: '/Users/u/.npm/_cacache', bytes: 10, growthBytes: 7 }],
  });
  assert.deepEqual(r.recommended.map((c) => c.path), ['/Users/u/.npm/_npx', '/Users/u/.npm/_cacache']);
  assert.equal(r.recommended[1].growthBytes, 7);
  assert.equal(r.review.length, 0);
});

test('classify: NFC로 제외한 한글 폴더 안의 NFD 후보는 나타나지 않는다 (양방향)', () => {
  const base = '/Users/u/workspace/프로젝트';
  for (const [entryForm, exclForm] of [['NFD', 'NFC'], ['NFC', 'NFD']]) {
    const p = `${base.normalize(entryForm)}/target`;
    const r = run({ entries: [{ path: p, bytes: 100, siblings: ['Cargo.toml', 'target'] }], exclusions: [base.normalize(exclForm)] });
    assert.equal(all(r).length, 0, `${entryForm} 후보 / ${exclForm} 예외`);
  }
  // 예외가 없으면 추천에 나타난다(대조군).
  const r = run({ entries: [{ path: `${base.normalize('NFD')}/target`, bytes: 100, siblings: ['Cargo.toml'] }] });
  assert.equal(r.recommended.length, 1);
});

test('classify: 같은 경로의 NFC·NFD 항목은 하나로 합친다', () => {
  const p = '/Users/u/workspace/프로젝트/target';
  const r = run({
    entries: [{ path: p.normalize('NFD'), bytes: 100, siblings: ['Cargo.toml'] }],
    growth: [{ path: p.normalize('NFC'), bytes: 100, growthBytes: 50 }],
  });
  assert.equal(all(r).length, 1);
  assert.equal(all(r)[0].growthBytes, 50);
});

test('classify: exclusionsBroken이면 safe 후보도 기본 선택하지 않는다(fail closed)', () => {
  const entries = [{ path: '/Users/u/.npm/_cacache', bytes: 100 }];
  assert.equal(run({ entries }).recommended[0].checked, true);
  const r = run({ entries, exclusionsBroken: true });
  assert.equal(r.recommended.length, 1);
  assert.equal(r.recommended[0].checked, false);
});
