// 배포 패키지: 빌드한 dist/index.html 과 README·CHANGELOG 를 release/disk-cleaner-v<버전>.zip 으로 묶고 SHA-256 파일을 쓴다.
// 버전은 src/version.js 하나에서 읽고, package.json 버전이나 CHANGELOG 항목이 맞지 않으면 멈춘다.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { APP_VERSION } from '../src/version.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fail = (msg) => { console.error(`package: ${msg}`); process.exit(1); };

const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
if (pkg.version !== APP_VERSION) fail(`package.json(${pkg.version})과 src/version.js(${APP_VERSION}) 버전이 다릅니다`);
const changelog = readFileSync(`${root}/CHANGELOG.md`, 'utf8');
if (!changelog.includes(`## v${APP_VERSION}`)) fail(`CHANGELOG.md에 "## v${APP_VERSION}" 항목이 없습니다`);

execFileSync('node', [`${root}/scripts/build.mjs`], { stdio: 'inherit' });

const name = `disk-cleaner-v${APP_VERSION}`;
const out = `${root}/release`;
const stage = `${out}/${name}`;
rmSync(stage, { recursive: true, force: true });
rmSync(`${out}/${name}.zip`, { force: true });
mkdirSync(stage, { recursive: true });
for (const [from, to] of [['dist/index.html', 'index.html'], ['README.md', 'README.md'], ['CHANGELOG.md', 'CHANGELOG.md']]) {
  copyFileSync(`${root}/${from}`, `${stage}/${to}`);
}

// -X: macOS 확장 속성(._ 파일)을 넣지 않는다. 폴더째 묶어 풀면 disk-cleaner-v<버전>/ 이 생긴다.
execFileSync('/usr/bin/zip', ['-q', '-r', '-X', `${name}.zip`, name], { cwd: out, stdio: 'inherit' });
rmSync(stage, { recursive: true, force: true });

const zip = readFileSync(`${out}/${name}.zip`);
const sum = createHash('sha256').update(zip).digest('hex');
writeFileSync(`${out}/${name}.zip.sha256`, `${sum}  ${name}.zip\n`);
console.log(`release/${name}.zip ${(zip.length / 1024).toFixed(1)} KiB`);
console.log(`sha256 ${sum}`);
