import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePath, isUnder, lockedExclusions, userContentDirs,
  checkProtection, addExclusion, removeExclusion,
} from '../src/core/paths.js';

const home = '/Users/u';
const opts = { exclusions: [], home };

test('normalizePath expands ~ and strips trailing slashes, keeps case', () => {
  assert.equal(normalizePath('~/Foo/', home), '/Users/u/Foo');
  assert.equal(normalizePath('~', home), '/Users/u');
  assert.equal(normalizePath('/', home), '/');
});

test('isUnder: same or child, case-insensitive, slash boundary', () => {
  assert.equal(isUnder('/Users/u/A', '/users/U/a'), true);
  assert.equal(isUnder('/Users/u/a/b', '/Users/u/a'), true);
  assert.equal(isUnder('/Users/u/ab', '/Users/u/a'), false);
});

test('checkProtection basics', () => {
  assert.equal(checkProtection('/Users/u/.npm/_cacache', opts).blocked, false);
  assert.deepEqual(checkProtection('/opt/x', opts), { blocked: true, reason: 'outside-home' });
  assert.deepEqual(checkProtection('', opts), { blocked: true, reason: 'outside-home' });
  assert.deepEqual(checkProtection('relative/p', opts), { blocked: true, reason: 'outside-home' });
  assert.deepEqual(checkProtection('/Users/u', opts), { blocked: true, reason: 'user-content' });
});

test('mixed case + trailing slash + ~ is excluded', () => {
  assert.deepEqual(
    checkProtection('~/library/application support/claude/vm_bundles/', opts),
    { blocked: true, reason: 'excluded' });
  assert.equal(checkProtection('/Users/u/Library/Application Support/Claude/vm_bundles/x', opts).reason, 'excluded');
});

test('contains-excluded', () => {
  assert.equal(checkProtection('/Users/u/Library/Application Support/Claude', opts).reason, 'contains-excluded');
});

test('user-content only when exactly equal', () => {
  assert.equal(checkProtection('/Users/u/Documents', opts).reason, 'user-content');
  assert.equal(checkProtection('/Users/u/Documents/', opts).reason, 'user-content');
  assert.equal(checkProtection('/Users/u/Documents/old.zip', opts).blocked, false);
});

test('custom exclusion respects boundary', () => {
  const o = { exclusions: ['~/a/b'], home };
  assert.equal(checkProtection('/Users/u/a/bc', o).blocked, false);
  assert.equal(checkProtection('/Users/u/a/b/c', o).reason, 'excluded');
  assert.equal(checkProtection('/Users/u/a', o).reason, 'contains-excluded');
});

test('lockedExclusions and userContentDirs values', () => {
  assert.deepEqual(lockedExclusions(home),
    ['/Users/u/Library/Application Support/Claude/vm_bundles', '/Users/u/.disk-cleaner']);
  assert.ok(userContentDirs(home).includes('/Users/u'));
  assert.ok(userContentDirs(home).includes('/Users/u/Library'));
});

test('add/removeExclusion', () => {
  const l = addExclusion(['/Users/u/x'], '~/X/', home);
  assert.deepEqual(l, ['/Users/u/x']);
  assert.deepEqual(addExclusion(l, '~/y', home), ['/Users/u/x', '/Users/u/y']);
  assert.deepEqual(removeExclusion(['/Users/u/x', '/Users/u/y'], '~/Y/', home), ['/Users/u/x']);
  const locked = lockedExclusions(home);
  assert.deepEqual(removeExclusion(locked, '~/.disk-cleaner', home), locked);
});

test('dot segments are resolved lexically', () => {
  assert.equal(normalizePath('/a/./b/../c/', home), '/a/c');
  assert.equal(normalizePath('/../..', home), '/');
  assert.deepEqual(checkProtection('/Users/u/../../etc', opts), { blocked: true, reason: 'outside-home' });
  assert.deepEqual(checkProtection('/Users/u/foo/../.disk-cleaner', opts), { blocked: true, reason: 'excluded' });
  assert.deepEqual(
    checkProtection('/Users/u/foo/../Library/Application Support/Claude/vm_bundles', opts),
    { blocked: true, reason: 'excluded' });
  assert.deepEqual(checkProtection('/Users/u/Documents/../Documents', opts), { blocked: true, reason: 'user-content' });
});

test('addExclusion ignores non-absolute paths', () => {
  assert.deepEqual(addExclusion(['/Users/u/x'], 'relative/p', home), ['/Users/u/x']);
  assert.deepEqual(addExclusion(['/Users/u/x'], '', home), ['/Users/u/x']);
});

test('한글 NFC/NFD 차이를 같은 경로로 본다 (양방향)', () => {
  const nfc = '/Users/u/workspace/프로젝트'.normalize('NFC');
  const nfd = '/Users/u/workspace/프로젝트'.normalize('NFD');
  assert.notEqual(nfc, nfd);
  assert.equal(isUnder(`${nfd}/target`, nfc), true);
  assert.equal(isUnder(`${nfc}/target`, nfd), true);
  assert.deepEqual(checkProtection(`${nfd}/target`, { exclusions: [nfc], home }), { blocked: true, reason: 'excluded' });
  assert.deepEqual(checkProtection(`${nfc}/target`, { exclusions: [nfd], home }), { blocked: true, reason: 'excluded' });
  assert.deepEqual(checkProtection('/Users/u/workspace'.normalize('NFD'), { exclusions: [`${nfc}/a`], home }),
    { blocked: true, reason: 'contains-excluded' });
  assert.deepEqual(addExclusion([nfc], nfd, home), [nfc]);
  assert.deepEqual(removeExclusion([nfc], nfd, home), []);
});
