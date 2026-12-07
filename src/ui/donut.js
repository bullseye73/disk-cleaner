// 도넛 고리 조각의 SVG 경로 계산. 순수 함수(DOM 없음). 각도는 라디안, 0 = 3시, 시계 방향.
const TAU = Math.PI * 2;
// 이만큼 한 바퀴에 가까우면 고리 전체로 그린다. 소수 2자리로 반올림하면 시작점과 끝점이 같아져 호가 사라지기 때문.
const FULL_RATIO = 1 - 1e-3;
const f = (n) => n.toFixed(2);

// 화면에서 쓰는 도넛 크기(지름 112px).
export const DONUT = Object.freeze({ size: 112, r: 54, thickness: 13 });

// 고리 전체: 바깥 원(시계 방향 반원 둘) + 안쪽 원(반대 방향 반원 둘). 방향이 반대라 nonzero 채우기에서 가운데가 빈다.
function ringPath(cx, cy, r0, r1, a0) {
  const pt = (r, a) => `${f(cx + r * Math.cos(a))},${f(cy + r * Math.sin(a))}`;
  const half = (r, sweep, from) => `A${r},${r} 0 0 ${sweep} ${pt(r, from + Math.PI)}A${r},${r} 0 0 ${sweep} ${pt(r, from)}`;
  return `M${pt(r0, a0)}${half(r0, 1, a0)}ZM${pt(r1, a0)}${half(r1, 0, a0)}Z`;
}

// 바깥 반지름 r0, 안쪽 반지름 r1 사이의 고리 조각.
export function arcPath(cx, cy, r0, r1, a0, a1) {
  if (a1 - a0 >= TAU * FULL_RATIO) return ringPath(cx, cy, r0, r1, a0);
  const end = a1;
  const large = end - a0 > Math.PI ? 1 : 0;
  const pt = (r, a) => `${f(cx + r * Math.cos(a))},${f(cy + r * Math.sin(a))}`;
  return `M${pt(r0, a0)}A${r0},${r0} 0 ${large} 1 ${pt(r0, end)}L${pt(r1, end)}A${r1},${r1} 0 ${large} 0 ${pt(r1, a0)}Z`;
}

// slices: [{ fraction, ... }] → 12시부터 이어 붙인 조각 [{ ...slice, a0, a1, d }]. 합이 1을 넘으면 한 바퀴에서 자른다.
export function donutArcs(slices, { cx, cy, r, thickness }) {
  const out = [];
  let at = 0;
  for (const s of slices ?? []) {
    if (!(s.fraction > 0) || at >= 1) continue;
    const next = Math.min(1, at + s.fraction);
    const a0 = -Math.PI / 2 + at * TAU;
    const a1 = -Math.PI / 2 + next * TAU;
    out.push({ ...s, a0, a1, d: arcPath(cx, cy, r, r - thickness, a0, a1) });
    at = next;
  }
  return out;
}
