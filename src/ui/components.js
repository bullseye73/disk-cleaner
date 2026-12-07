// DOM/SVG 조각. 외부 문자열은 모두 textContent로만 넣는다.
const SVG_NS = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

export function svg(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of [].concat(children)) if (c) node.append(c);
  return node;
}

import { chartRange } from './view-model.js';
import { donutArcs, DONUT } from './donut.js';
import { squarify } from './treemap.js';
import { formatBytes } from '../core/format.js';

const W = 480, H = 110, PAD = { l: 4, r: 30, t: 6, b: 6 };

// 사용률 추이 그래프. 세로축은 chartRange로 정하고, 범위 안에 든 90/95% 기준선을 그린다.
export function buildChart(points, level, label = '최근 24시간 디스크 사용률') {
  const { lo, hi } = chartRange(points);
  const y = (p) => PAD.t + ((hi - Math.min(hi, Math.max(lo, p))) / (hi - lo)) * (H - PAD.t - PAD.b);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: `chart level-${level}`, role: 'img', 'aria-label': label });
  for (const [v, cls] of [[90, 'warn'], [95, 'danger']].filter(([v]) => v >= lo && v <= hi)) {
    root.append(svg('line', { x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v), class: `guide ${cls}` }));
    root.append(svg('text', { x: W - PAD.r + 4, y: y(v) + 3, class: `guide-label ${cls}`, text: `${v}%` }));
  }
  if (points.length >= 2) {
    const t0 = points[0].t, span = Math.max(1, points[points.length - 1].t - t0);
    const xy = points.map((p) => [PAD.l + ((p.t - t0) / span) * (W - PAD.l - PAD.r), y(p.percent)]);
    const line = xy.map(([x, yy], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${yy.toFixed(1)}`).join('');
    root.append(svg('path', { d: `${line}L${xy[xy.length - 1][0].toFixed(1)},${H}L${xy[0][0].toFixed(1)},${H}Z`, class: 'area' }));
    root.append(svg('path', { d: line, class: 'trace' }));
    const [lx, ly] = xy[xy.length - 1];
    root.append(svg('circle', { cx: lx, cy: ly, r: 3, class: 'dot' }));
  } else {
    root.append(svg('text', { x: W / 2, y: H / 2, class: 'empty', 'text-anchor': 'middle', text: '기록을 모으는 중입니다' }));
  }
  return root;
}

// 후보 한 줄. 잠긴 항목은 🔒와 사유만, 체크박스 없음.
export function candidateRow(c, { onToggle, onReveal, onAddExclusion }) {
  const left = c.locked
    ? h('span', { class: 'lock', text: '🔒', title: c.reason || '' })
    : h('input', { type: 'checkbox', checked: c.selected, 'aria-label': c.label, onChange: () => onToggle(c.path) });
  const name = h('div', { class: 'name' }, [
    h('span', { class: 'label', text: c.label || c.display }),
    h('span', { class: 'path', text: c.display }),
    c.locked && c.reason ? h('span', { class: 'reason', text: c.reason }) : null,
  ]);
  const tag = c.growthBytes > 0 ? h('span', { class: 'tag', text: `+${c.growthText}/2주` }) : null;
  // 메뉴는 다시 그리지 않고 제자리에서 열고 닫는다(스크롤·포커스 유지).
  const more = h('div', { class: 'more' });
  const closeMenu = () => { more.querySelector('.menu')?.remove(); btn.setAttribute('aria-expanded', 'false'); };
  const items = [h('button', { class: 'menu-item', text: 'Finder에서 보기', onClick: () => { closeMenu(); onReveal(c.path); } })];
  if (!c.locked) items.push(h('button', { class: 'menu-item', text: '예외로 추가', onClick: () => { closeMenu(); onAddExclusion(c.path); } }));
  const btn = h('button', { class: 'icon-btn', text: '⋯', 'aria-label': '더 보기', 'aria-expanded': 'false', onClick: () => {
    const open = !!more.querySelector('.menu');
    closeAllMenus(more.ownerDocument);
    if (open) return;
    more.append(h('div', { class: 'menu', role: 'menu' }, items));
    btn.setAttribute('aria-expanded', 'true');
  } });
  more.append(btn);
  return h('li', { class: `row${c.locked ? ' locked' : ''}` }, [left, name, tag, h('span', { class: 'size', text: c.sizeText }), more]);
}

export function closeAllMenus(doc) {
  doc.querySelectorAll('.menu').forEach((m) => m.remove());
  doc.querySelectorAll('.icon-btn[aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

export function exclusionItem(e, onRemove) {
  return h('li', { class: 'ex' }, [
    e.locked ? h('span', { class: 'lock', text: '🔒' }) : null,
    h('span', { class: 'ex-path', text: e.display }),
    e.locked ? null : h('button', { class: 'icon-btn', text: '삭제', 'aria-label': `${e.display} 예외 삭제`, onClick: () => onRemove(e.path) }),
  ]);
}

// ── 디스크 도넛 ──

// 고리: 옅은 트랙(빈 공간) 위에 사용 조각(크기 구간 색, 홈 밖은 회색). 가운데 사용률.
export function buildDonut(d) {
  const c = DONUT.size / 2;
  const root = svg('svg', { viewBox: `0 0 ${DONUT.size} ${DONUT.size}`, class: 'donut', 'aria-hidden': 'true' });
  root.append(svg('circle', { cx: c, cy: c, r: DONUT.r - DONUT.thickness / 2, class: 'track', 'stroke-width': DONUT.thickness }));
  for (const a of donutArcs(d.segments, { cx: c, cy: c, r: DONUT.r, thickness: DONUT.thickness })) {
    root.append(svg('path', { d: a.d, class: `arc band-${a.key}` }, [svg('title', { text: `${a.label} ${formatBytes(a.bytes)}` })]));
  }
  root.append(svg('text', { x: c, y: c + 7, 'text-anchor': 'middle', class: `pct level-${d.level}`, text: d.percentText }));
  return root;
}

// 디스크 한 장(누르면 고른다). 내용은 fillDiskCard가 채워 updateLive 때 제자리에서 바꾼다.
export function diskCard(d, onSelect) {
  const card = h('button', { class: 'disk', type: 'button', 'data-id': d.id, onClick: () => onSelect?.(d.id) }, [
    h('span', { class: 'ring' }),
    h('span', { class: 'disk-name' }),
    h('span', { class: 'disk-cap' }),
    h('span', { class: 'disk-bus' }),
  ]);
  return fillDiskCard(card, d);
}

export function fillDiskCard(card, d) {
  card.className = `disk${d.selected ? ' on' : ''}`;
  card.setAttribute('aria-pressed', d.selected ? 'true' : 'false');
  card.setAttribute('aria-label', `${d.name} 사용률 ${d.percentText}, ${d.capacityText}, ${d.busText}`);
  card.querySelector('.ring').replaceChildren(buildDonut(d));
  card.querySelector('.disk-name').textContent = d.name;
  card.querySelector('.disk-cap').textContent = d.capacityText;
  card.querySelector('.disk-bus').textContent = d.busText;
  return card;
}

// ── 트리맵 ──
const TILE_LABEL_MIN = { w: 54, h: 30 }; // 이보다 작은 타일은 글자를 숨기고 툴팁만(배치 기준 488x200)
export const TREEMAP = { w: 488, h: 200 };

// 하위가 있는 타일만 눌러 들어간다(› 표시). 위치는 비율(%)로 넣어 폭이 달라도 맞는다.
export function buildTreemap(tiles, onOpen) {
  const box = h('ul', { class: 'treemap', 'aria-label': '폴더 크기' });
  for (const t of squarify(tiles, { x: 0, y: 0, ...TREEMAP })) {
    const it = t.item;
    const pct = (v, total) => `${((v / total) * 100).toFixed(3)}%`;
    const style = `left:${pct(t.x, TREEMAP.w)};top:${pct(t.y, TREEMAP.h)};width:${pct(t.w, TREEMAP.w)};height:${pct(t.h, TREEMAP.h)}`;
    const showText = t.w >= TILE_LABEL_MIN.w && t.h >= TILE_LABEL_MIN.h;
    const kids = showText ? [
      h('span', { class: 'tile-name', text: it.drill ? `${it.name} ›` : it.name }),
      h('span', { class: 'tile-size', text: it.sizeText }),
    ] : [];
    // 목록 항목(li)이 자리와 색을 갖고, 안에 내용(들어갈 수 있으면 button)을 둔다.
    const body = it.drill
      ? h('button', { class: 'tile-body drill', type: 'button', title: `${it.name} ${it.sizeText}`, 'aria-label': `${it.name} ${it.sizeText} 열기`, onClick: () => onOpen(it.path) }, kids)
      : h('div', { class: 'tile-body', title: `${it.name} ${it.sizeText}` }, [...kids, showText ? null : h('span', { class: 'sr-only', text: `${it.name} ${it.sizeText}` })]);
    box.append(h('li', { class: `tile band-${it.band}`, style }, [body]));
  }
  return box;
}

// 크기 구간 네 칸(색 견본이 트리맵·도넛 범례를 겸한다).
export function bandsRow(bands) {
  return h('ul', { class: 'bands' }, bands.map((b) => h('li', { class: 'band' }, [
    h('span', { class: 'band-label' }, [h('i', { class: `swatch band-${b.key}` }), h('span', { text: b.label })]),
    h('span', { class: 'band-count', text: b.countText }),
    h('span', { class: 'band-sum', text: `합계 ${b.sumText}` }),
  ])));
}
