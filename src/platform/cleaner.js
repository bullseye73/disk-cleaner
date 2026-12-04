import { checkProtection, lockedExclusions, normalizePath, pathKey } from '../core/paths.js';

const REASONS = {
  excluded: '예외 폴더',
  'contains-excluded': '예외 폴더 포함',
  'outside-home': '홈 폴더 밖',
  'user-content': '사용자 폴더',
};
const reasonOf = (r) => REASONS[r] ?? '보호된 경로';

// 예외 목록 + 각 예외의 realpath 결과(실패하면 무시). 원래 경로를 앞에 두고 중복은 뺀다.
// 링크가 바뀌어도 맞도록 저장은 입력한 경로로 하고, 확인할 때마다 이걸로 다시 해석한다.
export async function expandExclusions(exclusions, { fs, home }) {
  const out = [];
  const seen = new Set();
  const push = (p) => {
    const n = normalizePath(p, home);
    if (!n.startsWith('/') || seen.has(pathKey(n))) return;
    seen.add(pathKey(n));
    out.push(n);
  };
  const list = (exclusions ?? []).map((e) => normalizePath(e, home));
  list.forEach(push);
  const resolved = await Promise.all(list.map((e) => fs.realpath(e).catch(() => null)));
  for (const r of resolved) if (typeof r === 'string') push(r);
  return out;
}

// 휴지통 이동 직전의 마지막 안전장치. 원래 경로와 realpath 결과를 모두 재검사한다.
// 예외(잠긴 예외 포함)도 realpath로 해석해 원래·실제 경로의 합집합으로 검사한다.
export async function trashSelected(candidates, { shell, fs, exclusions: typed = [], home }) {
  const moved = [];
  const failed = [];
  const exclusions = await expandExclusions([...lockedExclusions(home), ...typed], { fs, home });
  for (const c of candidates) {
    if (!c.checked || c.locked) continue;
    const orig = checkProtection(c.path, { exclusions, home });
    if (orig.blocked) {
      failed.push({ path: c.path, reason: reasonOf(orig.reason) });
      continue;
    }
    let resolved;
    try {
      resolved = await fs.realpath(c.path);
    } catch (e) {
      failed.push({ path: c.path, reason: e?.message ?? String(e) });
      continue;
    }
    const real = checkProtection(resolved, { exclusions, home });
    if (real.blocked) {
      failed.push({ path: c.path, reason: reasonOf(real.reason) });
      continue;
    }
    try {
      await shell.trashItem(c.path);
      moved.push({ path: c.path, bytes: c.bytes });
    } catch (e) {
      failed.push({ path: c.path, reason: e?.message ?? String(e) });
    }
  }
  return { moved, failed };
}
