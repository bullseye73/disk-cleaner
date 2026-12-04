// 순수 문자열 경로 처리. fs 접근 없음 (realpath 해석은 호출 측 책임).

// 비교용 키: 한글 NFC/NFD(du·realpath는 NFD, 입력은 NFC일 수 있음)와 대소문자를 무시한다.
// 표시·휴지통 이동에는 원래 경로를 그대로 쓴다.
export const pathKey = (p) => String(p ?? '').normalize('NFC').toLowerCase();
const lower = pathKey;

export function normalizePath(p, home) {
  let s = String(p ?? '');
  if (s === '~') s = home;
  else if (s.startsWith('~/')) s = `${home}/${s.slice(2)}`;
  s = s.replace(/\/{2,}/g, '/');
  if (s.startsWith('/')) {
    const out = [];
    for (const seg of s.split('/')) {
      if (seg === '' || seg === '.') continue;
      if (seg === '..') out.pop();
      else out.push(seg);
    }
    return `/${out.join('/')}`;
  }
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s === '' && String(p ?? '') !== '' ? '/' : s;
}

export function isUnder(child, parent) {
  const c = lower(child);
  const p = lower(parent);
  if (c === p) return true;
  return c.startsWith(p.endsWith('/') ? p : `${p}/`);
}

const same = (a, b) => lower(a) === lower(b);

export function lockedExclusions(home) {
  return [
    `${normalizePath(home, home)}/Library/Application Support/Claude/vm_bundles`,
    `${normalizePath(home, home)}/.disk-cleaner`,
  ];
}

export function userContentDirs(home) {
  const h = normalizePath(home, home);
  const subs = ['Documents', 'Desktop', 'Downloads', 'Pictures', 'Movies', 'Music', 'Library'];
  return [h, ...subs.map((d) => `${h}/${d}`)];
}

export function checkProtection(path, { exclusions = [], home }) {
  const p = normalizePath(path, home);
  const h = normalizePath(home, home);
  if (!p.startsWith('/') || !isUnder(p, h)) return { blocked: true, reason: 'outside-home' };

  const all = [...lockedExclusions(home), ...exclusions].map((e) => normalizePath(e, home));
  if (all.some((e) => isUnder(p, e))) return { blocked: true, reason: 'excluded' };
  // 홈 자체는 user-content로 판정한다 (모든 예외를 품지만 별도 규칙).
  if (same(p, h)) return { blocked: true, reason: 'user-content' };
  if (all.some((e) => isUnder(e, p))) return { blocked: true, reason: 'contains-excluded' };
  if (userContentDirs(home).some((d) => same(d, p))) return { blocked: true, reason: 'user-content' };
  return { blocked: false, reason: null };
}

export function addExclusion(list, path, home) {
  const n = normalizePath(path, home);
  if (!n.startsWith('/')) return [...list];
  return list.some((e) => same(e, n)) ? [...list] : [...list, n];
}

export function removeExclusion(list, path, home) {
  const n = normalizePath(path, home);
  if (lockedExclusions(home).some((e) => same(e, n))) return [...list];
  return list.filter((e) => !same(e, n));
}
