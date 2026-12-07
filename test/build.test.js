import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('npm run build가 매니페스트를 담은 단일 HTML을 만든다', () => {
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'pipe' });
  const html = readFileSync(`${root}/dist/index.html`, 'utf8');

  assert.ok(html.startsWith('<!DOCTYPE html>'), 'DOCTYPE으로 시작해야 한다');
  assert.match(html, /<title>Disk Cleaner<\/title>/);

  const m = html.match(/<script type="application\/json" id="claude-artifacts-manifest">([^<]*)<\/script>/);
  assert.ok(m, '매니페스트 스크립트가 있어야 한다');
  assert.deepEqual(JSON.parse(m[1]).permissions, ['full-access', 'notifications', 'menu-bar', 'overlay']);

  assert.ok(!html.includes('<!--APP-->'), '자리표시자가 남으면 안 된다');
  assert.ok(!/\bimport /.test(html), '번들에 import 구문이 남으면 안 된다');
  assert.ok(!html.includes('fs.rm('), 'fs.rm( 금지');
  assert.ok(!html.includes('.rmdir('), '.rmdir( 금지');
});

import { APP_VERSION } from '../src/version.js';

test('버전: src/version.js 와 package.json 이 같고, 번들 바닥에 v<버전>이 들어간다', () => {
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  assert.equal(APP_VERSION, '1.4.0');
  assert.equal(pkg.version, APP_VERSION);
  execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'pipe' });
  assert.ok(readFileSync(`${root}/dist/index.html`, 'utf8').includes(APP_VERSION));
});
