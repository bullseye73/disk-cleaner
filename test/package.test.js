import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../src/version.js';

const root = fileURLToPath(new URL('..', import.meta.url));

test('npm run package: release/에 버전 이름의 zip과 SHA-256 파일을 만든다(앱 HTML, README, CHANGELOG 포함)', () => {
  execFileSync('npm', ['run', 'package'], { cwd: root, stdio: 'pipe' });
  const name = `disk-cleaner-v${APP_VERSION}`;
  const zip = `${root}/release/${name}.zip`;
  assert.ok(existsSync(zip), 'zip이 있어야 한다');
  const listing = execFileSync('/usr/bin/unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter(Boolean).sort();
  assert.deepEqual(listing, [`${name}/`, `${name}/CHANGELOG.md`, `${name}/README.md`, `${name}/index.html`].sort());
  const sum = readFileSync(`${zip}.sha256`, 'utf8').trim();
  assert.equal(sum, `${createHash('sha256').update(readFileSync(zip)).digest('hex')}  ${name}.zip`);
});
