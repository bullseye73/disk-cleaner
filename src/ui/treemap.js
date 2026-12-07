// 트리맵 배치(squarified). 순수 함수: 크기에 비례하는 직사각형을 가능한 한 정사각형에 가깝게 놓는다.

// 한 줄(row)을 짧은 변 길이 side에 붙였을 때 가장 길쭉한 타일의 가로세로비.
function worst(row, side) {
  const sum = row.reduce((s, a) => s + a, 0);
  const max = Math.max(...row);
  const min = Math.min(...row);
  const s2 = side * side;
  return Math.max((s2 * max) / (sum * sum), (sum * sum) / (s2 * min));
}

// items: [{ bytes, ... }] → [{ item, x, y, w, h }] (큰 순서). bytes가 0 이하인 항목은 뺀다.
export function squarify(items, { x, y, w, h }) {
  const list = (items ?? []).filter((i) => i.bytes > 0).sort((a, b) => b.bytes - a.bytes);
  const total = list.reduce((s, i) => s + i.bytes, 0);
  if (!(total > 0) || !(w > 0) || !(h > 0)) return [];
  const scale = (w * h) / total;
  const areas = list.map((i) => i.bytes * scale);
  const out = [];
  let rect = { x, y, w, h };
  let i = 0;
  while (i < list.length) {
    const side = Math.min(rect.w, rect.h);
    const row = [areas[i]];
    let j = i + 1;
    while (j < list.length && worst([...row, areas[j]], side) <= worst(row, side)) row.push(areas[j++]);
    const sum = row.reduce((s, a) => s + a, 0);
    const last = j >= list.length;
    if (rect.w >= rect.h) {
      // 왼쪽에 세로 한 줄
      const thick = last ? rect.w : sum / rect.h;
      let yy = rect.y;
      row.forEach((a, k) => {
        const hh = k === row.length - 1 ? rect.y + rect.h - yy : a / thick;
        out.push({ item: list[i + k], x: rect.x, y: yy, w: thick, h: hh });
        yy += hh;
      });
      rect = { x: rect.x + thick, y: rect.y, w: rect.w - thick, h: rect.h };
    } else {
      // 위쪽에 가로 한 줄
      const thick = last ? rect.h : sum / rect.w;
      let xx = rect.x;
      row.forEach((a, k) => {
        const ww = k === row.length - 1 ? rect.x + rect.w - xx : a / thick;
        out.push({ item: list[i + k], x: xx, y: rect.y, w: ww, h: thick });
        xx += ww;
      });
      rect = { x: rect.x, y: rect.y + thick, w: rect.w, h: rect.h - thick };
    }
    i = j;
  }
  return out;
}

// 트리맵 높이는 폭을 따라간다(넓은 창에서 타일이 납작해지지 않게). 200~340px.
export const treemapHeight = (w) => Math.round(Math.min(340, Math.max(200, w * 0.42)));

// 타일을 가리키는 키: 경로, 경로가 없는 나머지 묶음은 이름.
export const tileKey = (t) => t.path ?? `rest:${t.name}`;
