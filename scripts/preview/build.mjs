// 미리보기 빌드: scripts/preview/entry.js 를 묶어 .preview/index.html 에 쓴다. 경로는 모두 저장소 기준(어디로 옮겨도 동작).
import { build } from 'esbuild';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STYLES } from '../../src/ui/styles.css.js';
import { SHELL_STYLES } from '../../src/ui/shell.css.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const r = await build({ entryPoints: [`${root}/scripts/preview/entry.js`], bundle: true, format: 'iife', write: false });
mkdirSync(`${root}/.preview`, { recursive: true });
writeFileSync(`${root}/.preview/index.html`,
  `<!doctype html><meta charset=utf-8><title>Disk Cleaner 미리보기</title><style>${STYLES}${SHELL_STYLES}</style><div id=app></div><script>${r.outputFiles[0].text}</script>`);
console.log('.preview/index.html');
