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

const W = 480, H = 110, PAD = { l: 4, r: 30, t: 6, b: 6 };

// 사용률 추이 그래프. 세로축은 chartRange로 정하고, 범위 안에 든 90/95% 기준선을 그린다.
export function buildChart(points, level) {
  const { lo, hi } = chartRange(points);
  const y = (p) => PAD.t + ((hi - Math.min(hi, Math.max(lo, p))) / (hi - lo)) * (H - PAD.t - PAD.b);
  const root = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: `chart level-${level}`, role: 'img', 'aria-label': '최근 24시간 디스크 사용률' });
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
  const tag = c.tier === 'growth' && c.growthBytes ? h('span', { class: 'tag', text: `+${c.growthText}/2주` }) : null;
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
