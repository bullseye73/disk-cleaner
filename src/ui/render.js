import { h, buildChart, candidateRow, exclusionItem, closeAllMenus } from './components.js';

// 화면 상태(펼침)는 DOM이 아니라 이 모듈 안에 둬서 다시 그려도 유지한다.
const ui = { exOpen: false, draft: '' };
// 가장 최근 vm/handlers. updateLive가 갱신하므로 이후 다시 그려도 오래된 값으로 돌아가지 않는다.
const latest = { vm: null, handlers: null };
let outsideClickBound = false;

const meterWidth = (vm) => parseInt(vm.header.percentText, 10) || 0;

// df 갱신용: 헤더 수치와 그래프만 제자리에서 바꾼다. 목록·선택·예외 입력(포커스)은 건드리지 않는다.
export function updateLive(root, vm) {
  latest.vm = vm;
  const head = root.querySelector('[data-region="header"]');
  if (head) {
    head.className = `head level-${vm.header.level}`;
    head.querySelector('.big').textContent = vm.header.percentText;
    head.querySelector('.free').textContent = vm.header.freeText;
    head.querySelector('.meter i').style.width = `${meterWidth(vm)}%`;
  }
  const chart = root.querySelector('[data-region="chart"]');
  if (chart) chart.replaceChildren(buildChart(vm.chart.points, vm.header.level));
}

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

  const header = h('header', { class: `head level-${vm.header.level}`, 'data-region': 'header' }, [
    h('div', { class: 'big', text: vm.header.percentText }),
    h('div', { class: 'meta' }, [h('span', { class: 'title', text: '디스크 사용률' }), h('span', { class: 'free', text: vm.header.freeText })]),
    h('div', { class: 'head-actions' }, [
      h('button', { class: 'ghost rescan', text: '다시 스캔', onClick: () => handlers.onRescan() }),
      h('button', { class: 'ghost quit', text: '종료', title: '감시를 멈추고 앱을 닫습니다', onClick: () => handlers.onQuit?.() }),
    ]),
    h('div', { class: 'meter', role: 'presentation' }, [h('i', { style: `width:${meterWidth(vm)}%` })]),
  ]);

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

  root.replaceChildren(
    header,
    h('div', { class: 'chart-wrap', 'data-region': 'chart' }, [buildChart(vm.chart.points, vm.header.level)]),
    h('main', { class: 'scroll' }, [
      minSize,
      section('추천 정리', vm.recommended, '지워도 다시 만들어집니다.'),
      section('확인 필요', vm.review, '직접 확인한 뒤 선택하세요.'),
      empty,
      vm.resultText ? h('pre', { class: 'result', text: vm.resultText }) : null,
    ]),
    h('footer', {}, [
      h('button', { class: 'primary', text: vm.buttonLabel, disabled: vm.buttonDisabled, onClick: () => handlers.onTrash() }),
      exclusions,
    ]),
  );
  root.querySelector('.scroll').scrollTop = prevScroll;
}
