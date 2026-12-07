// 메뉴바 팝오버: 디스크 도넛을 크게, 그 아래 정리 가능 용량과 가장 많이 늘어난 폴더, 맨 아래 동작 버튼.
// 디스크 카드는 전체 화면과 같은 diskCard를 써서 updateLive(df 갱신)가 그대로 적용된다.
import { h, diskCard } from './components.js';

// handlers: onOpenFull(), onOpenDisk(id), onRescan(), onQuit(), onLayout(디스크 수)
export function renderPopover(root, vm, handlers) {
  const header = h('header', { class: 'top pop-top', 'data-region': 'header' }, [
    h('span', { class: 'app-name', text: 'Disk Cleaner' }),
    h('span', { class: 'usage-error', role: 'alert', text: vm.usageError ?? '', hidden: !vm.usageError }),
  ]);

  const disks = h('section', { class: 'disks pop-disks', 'aria-label': '디스크' },
    (vm.disks ?? []).length
      ? vm.disks.map((d) => diskCard(d, (id) => handlers.onOpenDisk?.(id), { toggle: false }))
      : [h('p', { class: 'muted-note', text: vm.usageError ?? '사용률 측정 중' })]);

  const row = (label, value, extra) => h('div', { class: 'pop-row' }, [
    h('dt', { text: label }),
    h('dd', {}, [h('span', { class: 'pop-val', text: value }), extra ? h('span', { class: 'pop-extra', text: extra, title: extra }) : null]),
  ]);
  const sum = vm.summary ?? {};
  const facts = h('dl', { class: 'pop-sum' }, [
    row('정리 가능', sum.cleanableText ?? '—'),
    sum.grown ? row('가장 많이 늘어난 폴더', sum.grown.growthText, sum.grown.path) : null,
  ]);

  const actions = h('div', { class: 'pop-actions' }, [
    h('button', { class: 'primary pop-full', type: 'button', text: '전체 보기', onClick: () => handlers.onOpenFull?.() }),
    h('button', { class: 'ghost rescan', type: 'button', text: '다시 스캔', onClick: () => handlers.onRescan?.() }),
    h('button', { class: 'ghost quit', type: 'button', text: '종료', title: '감시를 멈추고 앱을 닫습니다', onClick: () => handlers.onQuit?.() }),
  ]);

  root.replaceChildren(header, h('main', { class: 'pop' }, [disks, facts, actions]));
}
