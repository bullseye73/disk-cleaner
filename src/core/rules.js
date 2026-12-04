// 순수 함수: 규칙 매칭과 후보 분류. fs 접근 없음.
import { normalizePath, checkProtection, pathKey } from './paths.js';

const escapeRe = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const globToRe = (g) => escapeRe(g.normalize('NFC')).replace(/\*/g, '[^/]*');

export function matchPattern(pattern, path, home) {
  const p = normalizePath(path, home).normalize('NFC');
  if (pattern.startsWith('**/')) {
    const name = pattern.slice(3);
    const last = p.slice(p.lastIndexOf('/') + 1);
    return p.lastIndexOf('/') > 0 && new RegExp(`^${globToRe(name)}$`, 'i').test(last);
  }
  const pat = normalizePath(pattern, home).normalize('NFC');
  return new RegExp(`^${globToRe(pat)}$`, 'i').test(p);
}

const excluded = (rule, path, home) => {
  const last = normalizePath(path, home).normalize('NFC').split('/').pop();
  return (rule.exclude ?? []).some((g) => new RegExp(`^${globToRe(g)}$`, 'i').test(last));
};

export function findRule(rules, path, siblings, home) {
  return rules.find((r) =>
    matchPattern(r.pattern, path, home) &&
    !excluded(r, path, home) &&
    (!r.requiresSibling || (siblings ?? []).includes(r.requiresSibling)));
}

const byBytes = (a, b) => b.bytes - a.bytes;

// exclusionsBroken: 예외 목록을 읽지 못했으면 safe 후보도 기본 선택하지 않는다(fail closed).
export function classify({ entries = [], growth = [], rules, exclusions = [], home, exclusionsBroken = false }) {
  const items = new Map(); // pathKey(NFC·소문자) → { path, bytes, siblings, growthBytes }
  const key = (p) => pathKey(normalizePath(p, home));
  for (const e of entries) items.set(key(e.path), { path: normalizePath(e.path, home), bytes: e.bytes, siblings: e.siblings });
  for (const g of growth) {
    const k = key(g.path);
    const cur = items.get(k);
    if (cur) cur.growthBytes = g.growthBytes;
    else items.set(k, { path: normalizePath(g.path, home), bytes: g.bytes, growthBytes: g.growthBytes, fromGrowth: true });
  }

  const recommended = [];
  const review = [];
  for (const it of items.values()) {
    if (!(it.bytes > 0)) continue;
    const rule = findRule(rules.rules ?? rules, it.path, it.siblings, home);
    if (!rule && it.growthBytes === undefined) continue;
    const { blocked, reason } = checkProtection(it.path, { exclusions, home });
    if (reason === 'excluded' || reason === 'outside-home') continue;

    const base = { path: it.path, bytes: it.bytes, label: rule ? rule.label : '최근 크게 늘어난 폴더' };
    if (it.growthBytes !== undefined) base.growthBytes = it.growthBytes;
    const tier = rule && rule.tier === 'safe' ? 'safe' : rule ? 'review' : 'growth';

    if (blocked) {
      const info = reason === 'user-content';
      review.push({ ...base, tier: info ? 'info' : tier === 'safe' ? 'review' : tier, checked: false, locked: true,
        reason: info ? '사용자 폴더' : '예외 폴더 포함' });
    } else if (tier === 'safe') {
      recommended.push({ ...base, tier, checked: !exclusionsBroken, locked: false, reason: null });
    } else {
      review.push({ ...base, tier, checked: false, locked: false, reason: null });
    }
  }
  return { recommended: recommended.sort(byBytes), review: review.sort(byBytes) };
}
