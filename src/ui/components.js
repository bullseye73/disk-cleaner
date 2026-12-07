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
import { squarify, treemapHeight, tileKey } from './treemap.js';
import { formatBytes } from '../core/format.js';

export const CHART = { w: 480, h: 110 };
const H = CHART.h, PAD = { l: 4, r: 30, t: 6, b: 6 };

// host 폭이 바뀔 때마다 draw(폭)를 부른다. 처음에는 fallback 폭으로 한 번 그린다(붙이기 전에는 폭을 모른다).
// 반올림한 폭이 같으면 다시 그리지 않는다. 트리맵·그래프가 창 폭을 따라가게 하는 데 쓴다.
export function fitWidth(host, draw, fallback) {
  let last = 0;
  const run = (w) => { if (!(w > 0) || w === last) return; last = w; draw(w); };
  run(fallback);
  if (typeof ResizeObserver === 'function') new ResizeObserver((e) => run(Math.round(e[0].contentRect.width))).observe(host);
  return host;
}

// 사용률 추이 그래프. 세로축은 chartRange로 정하고, 범위 안에 든 90/95% 기준선을 그린다.
export function buildChart(points, level, label = '최근 24시간 디스크 사용률', W = CHART.w) {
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
// toggle: false 면 고르기 버튼(aria-pressed)이 아니라 여는 버튼(팝오버에서 전체 보기로).
export function diskCard(d, onSelect, { toggle = true } = {}) {
  const card = h('button', { class: 'disk', type: 'button', 'data-id': d.id, 'data-toggle': toggle ? 'on' : 'off', onClick: () => onSelect?.(d.id) }, [
    h('span', { class: 'ring' }),
    h('span', { class: 'disk-name' }),
    h('span', { class: 'disk-cap' }),
    h('span', { class: 'disk-free' }),
    h('span', { class: 'disk-bus' }),
  ]);
  return fillDiskCard(card, d);
}

export function fillDiskCard(card, d) {
  card.className = `disk${d.selected ? ' on' : ''}`;
  const toggle = card.dataset.toggle !== 'off';
  if (toggle) card.setAttribute('aria-pressed', d.selected ? 'true' : 'false');
  card.setAttribute('aria-label', `${d.name} 사용률 ${d.percentText}, ${d.capacityText}, ${d.busText}${toggle ? '' : ', 전체 보기에서 열기'}`);
  card.querySelector('.ring').replaceChildren(buildDonut(d));
  card.querySelector('.disk-name').textContent = d.name;
  card.querySelector('.disk-cap').textContent = d.capacityText;
  card.querySelector('.disk-free').textContent = d.freeText ?? '';
  card.querySelector('.disk-bus').textContent = d.busText;
  return card;
}

// ── 트리맵 ──
const TILE_LABEL_MIN = { w: 54, h: 30 }; // 이보다 작은 타일은 글자를 숨기고 툴팁만
export const TREEMAP = { w: 488, h: 200 }; // 폭을 재기 전 처음 배치에 쓰는 크기

// 폴더 크기 탐색기: 타일을 누르면 고르고(아래 줄에 크기·비율·동작), 고른 폴더를 한 번 더 누르면 연다(두 번 누르기와 같다).
// tiles: view-model 타일. selectedKey: 고른 타일(다시 그려도 유지). onSelect(key|null), onOpen(path), onReveal(path).
export function buildTreemap(tiles, { selectedKey = null, onSelect, onOpen, onReveal, enter = false } = {}) {
  const list = h('ul', { class: `treemap${enter ? ' enter' : ''}`, 'aria-label': '폴더 크기' });
  const detail = h('div', { class: 'tile-detail', 'aria-live': 'polite' });
  const byKey = new Map(tiles.map((t) => [tileKey(t), t]));
  let sel = byKey.has(selectedKey) ? selectedKey : null;
  const items = new Map(); // key → { li, body }

  const open = (t) => { if (t.drill) onOpen?.(t.path); };
  const choose = (key) => {
    sel = key;
    list.classList.toggle('has-sel', sel != null);
    for (const [k, { li, body }] of items) {
      li.classList.toggle('sel', k === sel);
      body.setAttribute('aria-pressed', k === sel ? 'true' : 'false');
    }
    fillDetail();
    onSelect?.(sel);
  };
  const fillDetail = () => {
    const t = sel != null ? byKey.get(sel) : null;
    if (!t) {
      detail.replaceChildren(h('span', { class: 'detail-hint', text: '블록을 누르면 크기와 비율이 나옵니다. 폴더는 한 번 더 누르면 열립니다.' }));
      return;
    }
    detail.replaceChildren(
      h('i', { class: `swatch band-${t.band}` }),
      h('span', { class: 'detail-name', text: t.name, title: t.name }),
      h('span', { class: 'detail-num', text: `${t.sizeText}, 이 폴더의 ${t.shareText}` }),
      h('span', { class: 'detail-actions' }, [
        t.drill ? h('button', { class: 'ghost small', type: 'button', text: '열기', onClick: () => open(t) }) : null,
        t.path ? h('button', { class: 'ghost small', type: 'button', text: 'Finder에서 보기', onClick: () => onReveal?.(t.path) }) : null,
      ]),
    );
  };

  // 실제 폭·높이로 배치한다. 위치는 비율(%)이라 높이만 바뀌어도 맞는다.
  const layout = (w) => {
    const H = treemapHeight(w);
    list.style.height = `${H}px`;
    items.clear();
    const pct = (v, total) => `${((v / total) * 100).toFixed(3)}%`;
    list.replaceChildren(...squarify(tiles, { x: 0, y: 0, w, h: H }).map((r) => {
      const t = r.item;
      const key = tileKey(t);
      const showText = r.w >= TILE_LABEL_MIN.w && r.h >= TILE_LABEL_MIN.h;
      const label = `${t.name} ${t.sizeText}, ${t.shareText}`;
      const body = h('button', {
        class: `tile-body${t.drill ? ' drill' : ''}`, type: 'button', title: label,
        'aria-label': t.drill ? `${label}, 폴더` : label, 'aria-pressed': key === sel ? 'true' : 'false',
        onClick: () => { if (key !== sel) choose(key); else if (t.drill) open(t); else choose(null); }, // 열 수 없는 타일은 다시 누르면 고르기 해제
      }, showText ? [
        h('span', { class: 'tile-name', text: t.drill ? `${t.name} ›` : t.name }),
        h('span', { class: 'tile-size', text: t.sizeText }),
      ] : []);
      const li = h('li', { class: `tile band-${t.band}${key === sel ? ' sel' : ''}`,
        style: `left:${pct(r.x, w)};top:${pct(r.y, H)};width:${pct(r.w, w)};height:${pct(r.h, H)}` }, [body]);
      items.set(key, { li, body });
      return li;
    }));
  };

  list.classList.toggle('has-sel', sel != null);
  fitWidth(list, layout, TREEMAP.w);
  fillDetail();
  return h('div', { class: 'tm' }, [list, detail]);
}

// 크기 구간 네 칸(색 견본이 트리맵·도넛 범례를 겸한다).
export function bandsRow(bands) {
  return h('ul', { class: 'bands' }, bands.map((b) => h('li', { class: 'band' }, [
    h('span', { class: 'band-label' }, [h('i', { class: `swatch band-${b.key}` }), h('span', { text: b.label })]),
    h('span', { class: 'band-count', text: b.countText }),
    h('span', { class: 'band-sum', text: `합계 ${b.sumText}` }),
  ])));
}
