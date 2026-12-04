// 최소 크기 기준: 기준보다 작은 후보는 목록·선택·합계·휴지통 이동에서 모두 뺀다.
import { GiB } from './format.js';

const MiB = 1024 ** 2;

export const MIN_SIZE_OPTIONS = Object.freeze([
  { bytes: 100 * MiB, label: '100MB' },
  { bytes: 500 * MiB, label: '500MB' },
  { bytes: GiB, label: '1GB' },
  { bytes: 5 * GiB, label: '5GB' },
]);

export const DEFAULT_MIN_BYTES = 500 * MiB;

// 저장된 값이 선택지 중 하나가 아니면 기본값.
export const normalizeMinBytes = (v) => (MIN_SIZE_OPTIONS.some((o) => o.bytes === v) ? v : DEFAULT_MIN_BYTES);

export const minSizeLabel = (bytes) => MIN_SIZE_OPTIONS.find((o) => o.bytes === bytes)?.label ?? '';

// candidates: { recommended, review } → { candidates, hidden: { count, bytes } }
export function applyMinSize(candidates, minBytes) {
  const hidden = { count: 0, bytes: 0 };
  const keep = (list) => list.filter((c) => {
    if (c.bytes >= minBytes) return true;
    hidden.count += 1;
    hidden.bytes += c.bytes;
    return false;
  });
  return { candidates: { recommended: keep(candidates.recommended), review: keep(candidates.review) }, hidden };
}
