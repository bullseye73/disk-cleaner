import { checkProtection } from '../core/paths.js';

const REASONS = {
  excluded: '예외 폴더',
  'contains-excluded': '예외 폴더 포함',
  'outside-home': '홈 폴더 밖',
  'user-content': '사용자 폴더',
};
const reasonOf = (r) => REASONS[r] ?? '보호된 경로';

// 휴지통 이동 직전의 마지막 안전장치. 원래 경로와 realpath 결과를 모두 재검사한다.
export async function trashSelected(candidates, { shell, fs, exclusions = [], home }) {
  const moved = [];
  const failed = [];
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
