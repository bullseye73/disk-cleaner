// 시작 흐름: desktop API 얻기 → 설치 안내 또는 창 설정 → 권한 → 감시 시작.
import { h } from '../ui/components.js';
import { render, updateLive } from '../ui/render.js';
import { renderPopover } from '../ui/popover.js';
import { drawAppIcon, drawTrayIcon } from '../ui/icon.js';
import { createStore } from '../platform/store.js';
import { createScanner } from '../platform/scanner.js';
import { trashSelected, expandExclusions } from '../platform/cleaner.js';
import { permissionPlan, trayOptions, trayClickAction, popoverSize, popoverBounds, dedupe } from './logic.js';
import { createMonitor } from './monitor.js';
import { CHANNEL } from '../channel.js';
import { createTrace } from '../platform/trace.js';

// 매번 같은 값이어야 한다(다르면 창을 다시 만들고 페이지가 다시 로드된다).
const WINDOW_OPTIONS = { titleBarStyle: 'hiddenInset', width: 520, height: 760 };
const FULL_SIZE = { width: WINDOW_OPTIONS.width, height: WINDOW_OPTIONS.height };
// 검증용 사본에서는 경고와 창 이벤트를 trace 파일에도 남긴다(boot에서 연결).
let trace = () => {};
const warn = (what) => (e) => {
  console.warn(`[disk-cleaner] ${what}: ${e?.message ?? e}`);
  trace('경고', { what, error: String(e?.message ?? e) });
};
const attempt = (what, fn) => {
  try { return Promise.resolve(fn()).catch(warn(what)); } catch (e) { warn(what)(e); return Promise.resolve(); }
};

// 안내 화면 한 장. buttons: [{ label, onClick, primary? }]
function gate(root, { title, lines = [], list = [], buttons = [] }) {
  root.replaceChildren(h('div', { class: 'gate' }, [
    h('h1', { text: title }),
    ...lines.map((t) => h('p', { text: t })),
    list.length ? h('ul', {}, list.map((t) => h('li', { text: t }))) : null,
    buttons.length ? h('div', { class: 'gate-actions' }, buttons.map((b) =>
      h('button', { class: b.primary ? 'primary' : 'ghost', text: b.label, onClick: b.onClick }))) : null,
  ]));
}

// 버튼 하나를 누를 때까지 기다린다. 누른 버튼의 onClick 결과를 기다린 뒤 resolve.
const waitForClick = (root, screen) => new Promise((resolve) => {
  gate(root, { ...screen, buttons: screen.buttons.map((b) => ({ ...b, onClick: async () => { await b.onClick?.(); resolve(b.label); } })) });
});

// window.claude가 늦게 주입될 수 있으므로 잠시 기다린다.
async function getDesktop(timeoutMs = 5000) {
  const start = Date.now();
  while (!window.claude?.use && Date.now() - start < timeoutMs) await new Promise((r) => setTimeout(r, 50));
  try { return (await window.claude?.use?.('desktop')) ?? null; } catch (e) { warn('claude.use')(e); return null; }
}

async function showInstall(root, desktop) {
  let state = 'unavailable';
  try { state = (await desktop?.install?.state()) ?? 'unavailable'; } catch (e) { warn('install.state')(e); }
  const title = 'Disk Cleaner';
  if (state === 'available') {
    gate(root, { title, lines: ['디스크 사용률을 지켜보고, 다시 만들어지는 캐시를 휴지통으로 옮깁니다. 데스크톱 앱으로 설치해야 동작합니다.'],
      buttons: [{ label: '앱으로 설치', primary: true, onClick: () => attempt('install.request', () => desktop.install.request()) }] });
  } else if (state === 'installed') {
    gate(root, { title, lines: ['이미 설치되어 있습니다.'],
      buttons: [{ label: '앱 열기', primary: true, onClick: () => attempt('install.open', () => desktop.install.open?.()) }] });
  } else {
    gate(root, { title, lines: ['이 페이지는 데스크톱 앱에서만 동작합니다. Claude 데스크톱 앱에서 설치하세요.'] });
  }
}

async function readPlan(desktop) {
  try { return permissionPlan(await desktop.permissions.state()); } catch (e) { warn('permissions.state')(e); return permissionPlan(null); }
}

// 전체 접근이 생길 때까지만 막는다(prompt면 클릭으로 요청, 그 밖이면 설정 열기).
// 알림·메뉴바가 prompt/denied여도 스캔은 계속하고, 안내 줄에서 따로 허용하게 한다.
async function resolvePermissions(root, desktop) {
  for (;;) {
    const plan = await readPlan(desktop);
    if (plan.canScan) return plan;
    if (plan.toRequest.includes('full-access')) {
      await waitForClick(root, { title: '권한이 필요합니다', lines: ['디스크를 검사·정리하고, 사용률을 메뉴바와 알림으로 알려 주려면 아래 권한을 허용하세요.'],
        list: ['전체 접근: 디스크 사용량 측정과 휴지통 이동', '알림: 90%·95%를 넘거나 급증할 때', '메뉴바: 사용률 표시', '화면 위치: 메뉴바 아이콘을 누른 자리 바로 아래에 요약 띄우기'],
        buttons: [{ label: '권한 허용', primary: true, onClick: () => attempt('permissions.request', () => desktop.permissions.request(plan.toRequest)) }] });
      continue;
    }
    await waitForClick(root, { title: '디스크를 검사할 수 없습니다', lines: ['전체 접근 권한이 없어 사용량을 측정하거나 정리할 수 없습니다. 권한 설정에서 켠 뒤 다시 확인하세요.'],
      list: plan.off.map((f) => `꺼진 기능: ${f}`),
      buttons: [
        { label: '권한 설정 열기', primary: true, onClick: () => attempt('permissions.manage', () => desktop.permissions.manage()) },
        { label: '다시 확인' },
      ] });
  }
}

// 안내 줄: 꺼진 기능(알림·메뉴바)과 앱 상태 메시지(예: 예외 파일 손상). 한 노드를 유지하며 내용만 바꾼다. 비어 있으면 숨긴다.
function createNotice(desktop, onPlan) {
  const el = h('div', { class: 'notice', role: 'status' });
  let plan = permissionPlan(null);
  let message = null;
  const draw = () => {
    el.hidden = plan.off.length === 0 && !message;
    el.replaceChildren(...[
      message ? h('span', { text: message }) : null,
      plan.off.length ? h('span', { text: `꺼진 기능: ${plan.off.join(', ')}` }) : null,
      plan.toRequest.length ? h('button', { class: 'ghost', text: '권한 허용', onClick: async () => {
        await attempt('permissions.request', () => desktop.permissions.request(plan.toRequest));
        const next = await readPlan(desktop);
        update(next);
        onPlan(next);
      } }) : null,
      plan.anyDenied ? h('button', { class: 'ghost', text: '권한 설정 열기', onClick: () => attempt('permissions.manage', () => desktop.permissions.manage()) }) : null,
    ].filter(Boolean));
  };
  const update = (next) => { plan = next; draw(); };
  const setMessage = (text) => {
    if ((text ?? null) === message) return;
    message = text ?? null;
    draw();
  };
  return { el, update, setMessage };
}

// 화면: 전체(render) 또는 메뉴바 팝오버(renderPopover). 모드는 getMode()로 읽는다.
function createView(root, notice, setNotice, { getMode, popover }) {
  let busy = false;
  let last = null; // 마지막으로 받은 vm(팝오버 크기 계산용)
  const applyBusy = () => {
    const b = root.querySelector('.rescan');
    if (b) { b.disabled = busy; b.textContent = busy ? '스캔 중…' : '다시 스캔'; }
  };
  return {
    full(vm, handlers) {
      last = vm;
      if (getMode() === 'popover') { renderPopover(root, vm, popover); popover.onLayout?.(vm.disks?.length ?? 1); }
      else {
        render(root, vm, handlers);
        if (notice) root.querySelector('[data-region="header"]')?.after(notice);
      }
      applyBusy();
    },
    live: (vm) => { last = vm; updateLive(root, vm); if (getMode() === 'popover') popover.onLayout?.(vm.disks?.length ?? 1); },
    busy(on) { busy = on; applyBusy(); },
    notice: (text) => setNotice?.(text),
    diskCount: () => last?.disks?.length ?? 1,
  };
}

export async function boot(root, { defaultRules }) {
  gate(root, { title: 'Disk Cleaner', lines: ['불러오는 중…'] });
  const desktop = await getDesktop();
  if (!desktop?.fs) return showInstall(root, desktop);

  attempt('window.setOptions', () => desktop.window.setOptions(WINDOW_OPTIONS));
  attempt('dock.setIcon', () => desktop.app.dock.setIcon(drawAppIcon()));

  const plan = await resolvePermissions(root, desktop);
  let home;
  try { home = await desktop.os.homedir(); } catch (e) {
    warn('os.homedir')(e);
    return gate(root, { title: '홈 폴더를 찾지 못했습니다', lines: ['전체 접근 권한을 확인한 뒤 앱을 다시 여세요.'] });
  }

  gate(root, { title: 'Disk Cleaner', lines: ['디스크 사용량을 확인하는 중…'] });
  const store = createStore({ fs: desktop.fs, home, defaultRules, dirName: CHANNEL.dataDir });
  if (CHANNEL.channel === 'test') {
    await attempt('trace mkdir', () => desktop.fs.mkdir(`${home}/${CHANNEL.dataDir}`, { recursive: true }));
    trace = createTrace({ fs: desktop.fs, file: `${home}/${CHANNEL.dataDir}/trace.log` });
    trace('시작', { overlay: plan.overlay, menuBar: plan.menuBar, visibility: document.visibilityState, focus: document.hasFocus() });
    for (const ev of ['blur', 'focus']) window.addEventListener(ev, () => trace(`window.${ev}`, { visibility: document.visibilityState }));
    document.addEventListener('visibilitychange', () => trace('visibilitychange', { visibility: document.visibilityState }));
  }
  const scanner = createScanner({ childProcess: desktop.childProcess, fs: desktop.fs, home });
  const [rules, ex, settings] = await Promise.all([store.loadRules(), store.loadExclusions(), store.loadSettings()]);
  // 알림·메뉴바는 나중에 허용될 수 있으므로 현재 상태를 담아 두고 호출할 때 확인한다.
  const features = { notifications: plan.notifications, menuBar: plan.menuBar, overlay: plan.overlay };
  let trayIcon = null;
  let monitor = null;
  let view = null;

  // ── 창 모드: 전체 화면과 메뉴바 팝오버(작은 창을 메뉴바 아이콘을 누른 자리 바로 아래에 연다). ──
  // seq: 창 전환 세대. 전환 중에 다른 전환(숨기기·다시 열기)이 끼면 앞의 전환은 결과를 남기지 않는다.
  // spot: 팝오버를 연 순간의 포인터와 화면 목록(overlay 권한이 없거나 읽지 못하면 null → 오른쪽 위 고정).
  const win = { mode: 'full', popoverShown: false, blurHiddenAt: null, fullBounds: null, seq: 0, popoverDisks: 0, spot: null };
  const hideWindow = (why) => {
    trace('hide', { why, mode: win.mode });
    win.seq += 1; win.popoverShown = false;
    return attempt('window.hide', () => desktop.window.hide());
  };
  const readSpot = async () => {
    if (!features.overlay || !desktop.screen) return null;
    try {
      const [cursor, displays] = await Promise.all([desktop.screen.getCursorScreenPoint(), desktop.screen.getAllDisplays()]);
      trace('포인터', { cursor, displays: displays.map((d) => ({ bounds: d.bounds, workArea: d.workArea })) });
      return { cursor, displays };
    } catch (e) { warn('screen')(e); return null; }
  };
  const placePopover = async (n) => {
    const bounds = win.spot && popoverBounds(win.spot.cursor, popoverSize(n), win.spot.displays);
    trace('팝오버 자리', { n, bounds });
    if (bounds) {
      try { await desktop.window.setBounds(bounds); trace('setBounds 끝', await desktop.window.getBounds().catch((e) => String(e))); return; } catch (e) { warn('window.setBounds')(e); }
    }
    await desktop.window.place({ anchor: 'top_right', margin: 8, ...popoverSize(n) });
  };
  const restoreFull = async () => {
    if (win.fullBounds) await attempt('window.setBounds', () => desktop.window.setBounds(win.fullBounds));
    else await attempt('window.place', () => desktop.window.place({ anchor: 'center', ...FULL_SIZE }));
  };
  const showPopover = async () => {
    const seq = ++win.seq;
    trace('showPopover 시작', { seq, mode: win.mode });
    win.spot = await readSpot();
    trace('포인터 읽음', { seq, now: win.seq, spot: !!win.spot }); // 누른 순간의 포인터 자리(창을 띄우기 전에 읽는다)
    if (seq !== win.seq) return;
    // 전체 화면이 떠 있었으면 그 자리·크기를 기억했다가 "전체 보기" 때 돌려준다.
    if (win.mode === 'full' && document.visibilityState === 'visible') {
      try { win.fullBounds = await desktop.window.getBounds(); } catch (e) { warn('window.getBounds')(e); }
    }
    await attempt('window.show', () => desktop.window.show());
    trace('show 끝', { seq, now: win.seq, visibility: document.visibilityState, focus: document.hasFocus() });
    const n = view?.diskCount() ?? 1;
    try {
      await placePopover(n); // 크기를 먼저 바꾸고 그린다(큰 창에 팝오버가 잠깐 보이지 않게)
    } catch (e) {
      warn('window.place')(e);
      if (seq === win.seq) await showFull(); // 작게 만들 수 없으면 전체 화면으로
      return;
    }
    if (seq !== win.seq) { trace('showPopover 취소', { seq, now: win.seq }); return; } // 그사이 닫혔거나 다른 전환이 시작됐다
    Object.assign(win, { mode: 'popover', popoverShown: true, popoverDisks: n });
    trace('팝오버 열림', { seq });
    monitor?.redraw();
    monitor?.onWindowOpen().catch(warn('창 열기 스캔'));
  };
  async function showFull() {
    const seq = ++win.seq;
    trace('showFull', { seq });
    win.popoverShown = false;
    await attempt('window.show', () => desktop.window.show());
    await restoreFull();
    if (seq !== win.seq) return;
    win.mode = 'full';
    monitor?.redraw();
    monitor?.onWindowOpen().catch(warn('창 열기 스캔'));
  }
  // 팝오버가 열린 채 디스크 수가 바뀌면(USB를 꽂거나 뺌) 크기를 다시 맞춘다.
  const fitPopover = (n) => {
    if (win.mode !== 'popover' || !win.popoverShown || n === win.popoverDisks) return;
    win.popoverDisks = n;
    attempt('window.place', () => placePopover(n));
  };
  const onTrayClick = () => {
    const action = trayClickAction({ mode: win.mode, visible: win.popoverShown, blurHiddenAt: win.blurHiddenAt, now: Date.now() });
    trace('트레이 클릭', { action, mode: win.mode, popoverShown: win.popoverShown, blurHiddenAt: win.blurHiddenAt, visibility: document.visibilityState });
    win.blurHiddenAt = null; // 한 번 쓰면 지운다
    if (action === 'hide') hideWindow('tray');
    else if (action === 'popover') showPopover().catch(warn('팝오버'));
  };
  // 팝오버는 다른 곳을 누르거나 Esc를 누르면 닫힌다(메뉴처럼). 트레이를 눌러 닫힌 경우는 trayClickAction이 다시 열지 않게 거른다.
  window.addEventListener('blur', () => {
    if (win.mode !== 'popover' || !win.popoverShown) return;
    win.blurHiddenAt = Date.now();
    hideWindow('blur');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && win.mode === 'popover' && win.popoverShown) hideWindow('esc');
  });

  // dedupe는 성공한 호출만 기억하므로 실패한 tray.set·setBadge는 다음 갱신 때 다시 시도된다.
  const setTray = dedupe((vm) => desktop.tray.set(trayOptions(vm, trayIcon ??= drawTrayIcon(), { onClick: onTrayClick, titlePrefix: CHANNEL.channel === 'test' ? '테스트 ' : '' })),
    (vm) => JSON.stringify([vm.trayTitle, vm.trayTip]));
  const setBadge = dedupe((text) => desktop.app.dock.setBadge(text), String);
  const notice = createNotice(desktop, (next) => {
    Object.assign(features, { notifications: next.notifications, menuBar: next.menuBar, overlay: next.overlay });
    monitor?.refresh();
  });
  notice.update(plan);

  // 종료: desktop API에는 앱을 끝내는 호출이 없다. 감시를 멈추고 메뉴바·배지를 지운 뒤 창 닫기를 시도한다.
  // 창이 남아 있으면(닫기가 막힌 경우) 창을 보이고 Cmd+Q 안내와 다시 시작 버튼을 띄운다.
  const quit = async () => {
    monitor?.stop();
    win.seq += 1;
    const wasPopover = win.mode === 'popover';
    Object.assign(win, { mode: 'full', popoverShown: false }); // 다시 시작하면 전체 화면으로
    await attempt('tray.remove', () => desktop.tray.remove());
    setTray.reset();
    await attempt('dock.setBadge', () => desktop.app.dock.setBadge(''));
    setBadge.reset();
    try { window.close(); } catch (e) { warn('window.close')(e); }
    setTimeout(() => {
      attempt('window.show', () => desktop.window.show()).then(() => (wasPopover ? restoreFull() : null));
      gate(root, { title: '모니터링을 멈췄습니다', lines: ['Cmd+Q로 앱을 완전히 종료하세요.'],
        buttons: [{ label: '다시 시작', primary: true, onClick: () => monitor.resume().catch(warn('다시 시작')) }] });
    }, 500);
  };

  monitor = createMonitor({
    home, rules, minBytes: settings.minBytes, exclusions: ex.paths, exclusionsBroken: ex.broken, store, scanner,
    resolveExclusions: (list) => expandExclusions(list, { fs: desktop.fs, home }),
    notify: (body) => { if (features.notifications) attempt('notification.show', () => desktop.notification.show({ body })); },
    setTray: (vm) => { trace('tray.set 요청', { menuBar: features.menuBar, title: vm.trayTitle }); if (features.menuBar) attempt('tray.set', () => setTray(vm)); },
    setBadge: (text) => attempt('dock.setBadge', () => setBadge(text)),
    view: (view = createView(root, notice.el, notice.setMessage, {
      getMode: () => win.mode,
      popover: {
        onOpenFull: () => showFull().catch(warn('전체 보기')),
        onOpenDisk: (id) => { monitor.handlers.onSelectVolume(id); showFull().catch(warn('전체 보기')); },
        onRescan: () => monitor.handlers.onRescan().catch(warn('다시 스캔')),
        onQuit: () => quit(),
        onLayout: (n) => fitPopover(n),
      },
    })),
    trash: (candidates, opts) => trashSelected(candidates, { shell: desktop.shell, fs: desktop.fs, ...opts }),
    reveal: (path) => attempt('showItemInFolder', () => desktop.shell.showItemInFolder(path)),
    onQuit: () => quit(),
  });
  await monitor.start();
}
