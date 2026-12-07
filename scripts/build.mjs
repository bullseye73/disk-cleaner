// src/app.js를 IIFE 하나로 묶어 템플릿에 넣고 dist/index.html 한 파일로 쓴다.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { STYLES } from '../src/ui/styles.css.js';
import { SHELL_STYLES } from '../src/ui/shell.css.js';
import { channelInfo } from '../src/channel.js';

const root = fileURLToPath(new URL('..', import.meta.url));
// npm run build:test → 검증용 사본(dist-test/index.html). 앱 이름과 데이터 폴더가 본 앱과 다르다.
const info = channelInfo(process.argv.includes('--test') ? 'test' : 'release');
const outDir = info.channel === 'test' ? 'dist-test' : 'dist';

const result = await build({
  entryPoints: [`${root}/src/app.js`],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  charset: 'utf8',
  minify: true,
  legalComments: 'none',
  loader: { '.json': 'json' },
  write: false,
  define: { __CHANNEL__: JSON.stringify(info.channel) },
});

// 인라인 스크립트·스타일 안의 닫는 태그가 문서를 끊지 않게 한다.
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = `${STYLES}\n${SHELL_STYLES}`.replace(/<\/style/gi, '<\\/style');

const template = await readFile(`${root}/src/index.template.html`, 'utf8');
// 치환 문자열의 $& 등이 해석되지 않도록 함수로 넣는다.
const html = template
  .replace('<title>Disk Cleaner</title>', () => `<title>${info.title}</title>`)
  .replace('<!--STYLES-->', () => css)
  .replace('<!--APP-->', () => `<script>${js}</script>`);

await mkdir(`${root}/${outDir}`, { recursive: true });
await writeFile(`${root}/${outDir}/index.html`, html, 'utf8');
console.log(`${outDir}/index.html ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`);
