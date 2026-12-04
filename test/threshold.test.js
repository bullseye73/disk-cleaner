import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMinSize, MIN_SIZE_OPTIONS, DEFAULT_MIN_BYTES, normalizeMinBytes } from '../src/core/threshold.js';
import { GiB } from '../src/core/format.js';

const MiB = 1024 ** 2;
const c = (path, bytes, extra = {}) => ({ path, bytes, ...extra });

test('선택지는 100MB·500MB·1GB·5GB, 기본 500MB', () => {
  assert.deepEqual(MIN_SIZE_OPTIONS.map((o) => [o.bytes, o.label]), [
    [100 * MiB, '100MB'], [500 * MiB, '500MB'], [GiB, '1GB'], [5 * GiB, '5GB'],
  ]);
  assert.equal(DEFAULT_MIN_BYTES, 500 * MiB);
});

test('기준 미만은 두 목록에서 모두 숨기고 개수·합계를 센다 (기준과 같으면 보인다)', () => {
  const r = applyMinSize({
    recommended: [c('/a', GiB), c('/b', 100 * MiB)],
    review: [c('/c', 500 * MiB), c('/d', 10 * MiB, { locked: true })],
  }, 500 * MiB);
  assert.deepEqual(r.candidates.recommended.map((x) => x.path), ['/a']);
  assert.deepEqual(r.candidates.review.map((x) => x.path), ['/c']);
  assert.deepEqual(r.hidden, { count: 2, bytes: 110 * MiB });
});

test('숨긴 것이 없으면 count 0', () => {
  const r = applyMinSize({ recommended: [c('/a', GiB)], review: [] }, 100 * MiB);
  assert.deepEqual(r.hidden, { count: 0, bytes: 0 });
  assert.equal(r.candidates.recommended.length, 1);
});

test('normalizeMinBytes: 선택지에 없는 값은 기본값', () => {
  assert.equal(normalizeMinBytes(GiB), GiB);
  assert.equal(normalizeMinBytes(123), DEFAULT_MIN_BYTES);
  assert.equal(normalizeMinBytes('1073741824'), DEFAULT_MIN_BYTES);
  assert.equal(normalizeMinBytes(undefined), DEFAULT_MIN_BYTES);
});
