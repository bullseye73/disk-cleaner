// src/app.js를 IIFE 하나로 묶어 템플릿에 넣고 dist/index.html 한 파일로 쓴다.
import { build } from 'esbuild';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { STYLES } from '../src/ui/styles.css.js';
import { SHELL_STYLES } from '../src/ui/shell.css.js';

const root = fileURLToPath(new URL('..', import.meta.url));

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
});

// 인라인 스크립트·스타일 안의 닫는 태그가 문서를 끊지 않게 한다.
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = `${STYLES}\n${SHELL_STYLES}`.replace(/<\/style/gi, '<\\/style');

const template = await readFile(`${root}/src/index.template.html`, 'utf8');
// 치환 문자열의 $& 등이 해석되지 않도록 함수로 넣는다.
const html = template
  .replace('<!--STYLES-->', () => css)
  .replace('<!--APP-->', () => `<script>${js}</script>`);

await mkdir(`${root}/dist`, { recursive: true });
await writeFile(`${root}/dist/index.html`, html, 'utf8');
console.log(`dist/index.html ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`);
