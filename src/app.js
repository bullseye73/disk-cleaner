// 진입점: esbuild가 이 파일을 IIFE 하나로 묶어 dist/index.html에 넣는다.
import defaultRules from '../data/default-rules.json';
import { boot } from './app/bootstrap.js';

const root = document.getElementById('app');
boot(root, { defaultRules }).catch((e) => {
  console.error('[disk-cleaner] 시작 실패', e);
  const p = document.createElement('p');
  p.className = 'gate';
  p.textContent = `시작하지 못했습니다: ${e?.message ?? e}. 앱을 다시 여세요.`;
  root.replaceChildren(p);
});
