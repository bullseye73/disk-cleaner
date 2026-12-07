import { h, buildChart, fitWidth, CHART, candidateRow, exclusionItem, closeAllMenus, diskCard, fillDiskCard, buildTreemap, bandsRow } from './components.js';
import { APP_VERSION } from '../version.js';
import { CHANNEL } from '../channel.js';

// 화면 상태(펼침)는 DOM이 아니라 이 모듈 안에 둬서 다시 그려도 유지한다.
const ui = { exOpen: false, draft: '', tree: { folder: null, key: null }, entering: false };
// 가장 최근 vm/handlers. updateLive가 갱신하므로 이후 다시 그려도 오래된 값으로 돌아가지 않는다.
const latest = { vm: null, handlers: null };
let outsideClickBound = false;

// df 갱신용: 디스크 도넛·문구와 그래프만 제자리에서 바꾼다. 목록·선택·예외 입력(포커스)은 건드리지 않는다.
export function updateLive(root, vm) {
  latest.vm = vm;
  const err = root.querySelector('[data-region="header"] .usage-error');
  if (err) { err.textContent = vm.usageError ?? ''; err.hidden = !vm.usageError; }
  for (const d of vm.disks ?? []) {
    const card = root.querySelector(`.disk[data-id="${CSS.escape(d.id)}"]`);
    if (card) fillDiskCard(card, d);
  }
  const chart = root.querySelector('[data-region="chart"] .chart-box');
  if (chart) drawChart(chart, Math.round(chart.clientWidth) || CHART.w);
}

// 그래프는 상자 폭에 맞춰 그린다. 값은 늘 가장 최근 vm에서 읽는다(폭이 바뀌어 다시 그려도 오래된 값이 아니게).
const drawChart = (box, w) => {
  const vm = latest.vm;
  box.replaceChildren(buildChart(vm.chart.points, vm.chart.level ?? vm.header.level, chartLabel(vm), w));
};

const selectedDisk = (vm) => (vm.disks ?? []).find((d) => d.selected) ?? null;
const chartLabel = (vm) => `${selectedDisk(vm)?.name ?? '디스크'} 24시간 사용률`;

export function render(root, vm, handlers) {
  latest.vm = vm; latest.handlers = handlers;
  const prevScroll = root.querySelector('.scroll')?.scrollTop ?? 0;
  const doc = root.ownerDocument;
  if (!outsideClickBound) {
    outsideClickBound = true;
    doc.addEventListener('click', (e) => { if (!e.target.closest?.('.more')) closeAllMenus(doc); });
  }
  const rowCtx = () => handlers;

  const section = (title, rows, hint) => rows.length === 0 ? null : h('section', { class: 'group' }, [
    h('h2', { text: title }),
    hint ? h('p', { class: 'hint', text: hint }) : null,
    h('ul', { class: 'rows' }, rows.map((c) => candidateRow(c, rowCtx()))),
  ]);

  // 얇은 상단 줄: 앱 이름, 다시 스캔, 종료(왼쪽은 창 신호등 자리).
  const header = h('header', { class: 'top', 'data-region': 'header' }, [
    h('span', { class: 'app-name', text: 'Disk Cleaner' }),
    h('span', { class: 'usage-error', role: 'alert', text: vm.usageError ?? '', hidden: !vm.usageError }),
    h('div', { class: 'head-actions' }, [
      h('button', { class: 'ghost rescan', text: '다시 스캔', onClick: () => handlers.onRescan() }),
      h('button', { class: 'ghost quit', text: '종료', title: '감시를 멈추고 앱을 닫습니다', onClick: () => handlers.onQuit?.() }),
    ]),
  ]);

  const disks = h('section', { class: 'disks', 'data-region': 'disks', 'aria-label': '디스크' },
    (vm.disks ?? []).length
      ? vm.disks.map((d) => diskCard(d, handlers.onSelectVolume))
      : [h('p', { class: 'muted-note', text: vm.usageError ?? '사용률 측정 중' })]);

  const chartBox = h('div', { class: 'chart-box' });
  fitWidth(chartBox, (w) => drawChart(chartBox, w), CHART.w);
  const chart = h('section', { class: 'chart-wrap', 'data-region': 'chart' }, [
    h('h2', { text: chartLabel(vm) }),
    chartBox,
  ]);

  const sz = vm.sizes;
  // 트리맵에서 고른 타일은 같은 폴더를 보는 동안 다시 그려도 남는다. 폴더를 바꾸면 고르지 않은 상태로.
  if (sz && ui.tree.folder !== sz.folder) ui.tree = { folder: sz.folder, key: null };
  // 폴더를 열면 바로(동기) 다시 그려지므로 그 한 번만 들어가는 움직임을 준다.
  const openFolder = (path) => { ui.entering = true; try { handlers.onOpenFolder?.(path); } finally { ui.entering = false; } };
  const sizes = sz ? h('section', { class: 'sizes', 'data-region': 'sizes' }, [
    h('h2', { text: sz.title }),
    h('div', { class: 'size-bar' }, [
      sz.up ? h('button', { class: 'ghost small up', type: 'button', text: '‹ 위로', 'aria-label': `${sz.up.label}(으)로 돌아가기`, onClick: () => openFolder(sz.up.path) }) : null,
      h('nav', { class: 'crumbs', 'aria-label': '폴더 경로' }, sz.crumbs.map((c, i) => (i === sz.crumbs.length - 1
        ? h('span', { class: 'crumb here', text: c.label, 'aria-current': 'location' })
        : h('button', { class: 'crumb', type: 'button', text: c.label, onClick: () => openFolder(c.path) })))),
      h('span', { class: 'size-status', text: sz.status }),
      sz.partial ? h('span', { class: 'tag', text: '일부만 측정' }) : null,
      h('button', { class: 'ghost small', type: 'button', text: 'Finder에서 보기', onClick: () => handlers.onReveal(sz.folder) }),
    ]),
    sz.tiles.length
      ? buildTreemap(sz.tiles, {
        selectedKey: ui.tree.key, enter: ui.entering,
        onSelect: (key) => { ui.tree.key = key; },
        onOpen: openFolder,
        onReveal: (path) => handlers.onReveal(path),
      })
      : h('div', { class: 'treemap empty' }, [h('span', { text: sz.status })]),
    bandsRow(sz.bands),
  ]) : null;

  const input = h('input', { type: 'text', class: 'path-input', placeholder: '~/폴더 경로', value: ui.draft, 'aria-label': '예외로 추가할 경로',
    onInput: (e) => { ui.draft = e.target.value; },
    onKeydown: (e) => { if (e.key === 'Enter') add(); } });
  const add = () => { const v = ui.draft.trim(); if (!v) return; ui.draft = ''; input.value = ''; handlers.onAddExclusion(v); };
  const exclusions = h('details', { class: 'ex-panel', open: ui.exOpen, onToggle: (e) => { ui.exOpen = e.target.open; } }, [
    h('summary', { text: `예외 폴더 관리 (${vm.exclusions.length})` }),
    h('div', { class: 'ex-add' }, [input, h('button', { class: 'ghost', text: '추가', onClick: add })]),
    h('ul', { class: 'ex-list' }, vm.exclusions.map((e) => exclusionItem(e, handlers.onRemoveExclusion))),
  ]);

  const empty = vm.recommended.length + vm.review.length === 0
    ? h('p', { class: 'empty-note', text: '정리할 항목이 없습니다. 다시 스캔으로 새로 확인할 수 있어요.' }) : null;

  // 최소 크기 기준: 고른 크기보다 작은 항목은 목록에서 숨긴다.
  const minSize = h('div', { class: 'min-size', role: 'group', 'aria-label': '최소 크기' }, [
    h('span', { class: 'min-label', text: '최소 크기' }),
    h('div', { class: 'seg' }, vm.minSize.options.map((o) => h('button', {
      class: o.selected ? 'on' : '', text: o.label, 'aria-pressed': o.selected ? 'true' : 'false',
      onClick: () => { if (!o.selected) handlers.onMinSize?.(o.bytes); },
    }))),
    vm.minSize.hiddenText ? h('span', { class: 'hidden-note', text: vm.minSize.hiddenText }) : null,
  ]);

  // 정리(휴지통)는 주 디스크를 골랐을 때만. 휴지통 버튼은 목록 아래에 붙어 따라온다.
  const cleanup = vm.showCleanup === false ? null : h('section', { class: 'cleanup', 'aria-label': '정리' }, [
    minSize,
    section('추천 정리', vm.recommended, '지워도 다시 만들어집니다.'),
    section('확인 필요', vm.review, '직접 확인한 뒤 선택하세요.'),
    empty,
    vm.resultText ? h('pre', { class: 'result', text: vm.resultText }) : null,
    h('div', { class: 'trash-bar' }, [
      h('button', { class: 'primary', text: vm.buttonLabel, disabled: vm.buttonDisabled, onClick: () => handlers.onTrash() }),
    ]),
    exclusions,
  ]);

  root.replaceChildren(
    header,
    h('main', { class: 'scroll' }, [disks, chart, sizes, cleanup]),
    h('footer', { class: 'foot' }, [h('span', { class: 'version', text: `v${APP_VERSION}${CHANNEL.versionSuffix}` })]),
  );
  root.querySelector('.scroll').scrollTop = prevScroll;
}
