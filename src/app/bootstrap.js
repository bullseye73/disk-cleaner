// 시작 흐름: desktop API 얻기 → 설치 안내 또는 창 설정 → 권한 → 감시 시작.
import { h } from '../ui/components.js';
import { render, updateLive } from '../ui/render.js';
import { drawAppIcon, drawTrayIcon } from '../ui/icon.js';
import { createStore } from '../platform/store.js';
import { createScanner } from '../platform/scanner.js';
import { trashSelected } from '../platform/cleaner.js';
import { permissionPlan, trayOptions, dedupe } from './logic.js';
import { createMonitor } from './monitor.js';

// 매번 같은 값이어야 한다(다르면 창을 다시 만들고 페이지가 다시 로드된다).
const WINDOW_OPTIONS = { titleBarStyle: 'hiddenInset', width: 520, height: 760 };
const warn = (what) => (e) => console.warn(`[disk-cleaner] ${what}: ${e?.message ?? e}`);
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

// prompt가 남아 있으면 클릭으로 요청하고, 전체 접근이 없으면 설정을 열게 한다. 스캔할 수 있을 때 plan을 돌려준다.
async function resolvePermissions(root, desktop) {
  for (;;) {
    const plan = await readPlan(desktop);
    if (plan.toRequest.length) {
      await waitForClick(root, { title: '권한이 필요합니다', lines: ['디스크를 검사·정리하고, 사용률을 메뉴바와 알림으로 알려 주려면 아래 권한을 허용하세요.'],
        list: ['전체 접근: 디스크 사용량 측정과 휴지통 이동', '알림: 90%·95%를 넘거나 급증할 때', '메뉴바: 사용률 표시'],
        buttons: [{ label: '권한 허용', primary: true, onClick: () => attempt('permissions.request', () => desktop.permissions.request(plan.toRequest)) }] });
      continue;
    }
    if (plan.canScan) return plan;
    await waitForClick(root, { title: '디스크를 검사할 수 없습니다', lines: ['전체 접근 권한이 없어 사용량을 측정하거나 정리할 수 없습니다. 권한 설정에서 켠 뒤 다시 확인하세요.'],
      list: plan.off.map((f) => `꺼진 기능: ${f}`),
      buttons: [
        { label: '권한 설정 열기', primary: true, onClick: () => attempt('permissions.manage', () => desktop.permissions.manage()) },
        { label: '다시 확인' },
      ] });
  }
}

function featureNotice(plan, desktop) {
  if (!plan.off.length) return null;
  return h('div', { class: 'notice', role: 'status' }, [
    h('span', { text: `꺼진 기능: ${plan.off.join(', ')}` }),
    plan.anyDenied ? h('button', { class: 'ghost', text: '권한 설정 열기', onClick: () => attempt('permissions.manage', () => desktop.permissions.manage()) }) : null,
  ]);
}

function createView(root, notice) {
  let busy = false;
  const applyBusy = () => {
    const b = root.querySelector('[data-region="header"] .ghost');
    if (b) { b.disabled = busy; b.textContent = busy ? '스캔 중…' : '다시 스캔'; }
  };
  return {
    full(vm, handlers) {
      render(root, vm, handlers);
      if (notice) root.querySelector('[data-region="header"]')?.after(notice);
      applyBusy();
    },
    live: (vm) => updateLive(root, vm),
    busy(on) { busy = on; applyBusy(); },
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
  const store = createStore({ fs: desktop.fs, home, defaultRules });
  const scanner = createScanner({ childProcess: desktop.childProcess, fs: desktop.fs, home });
  const [rules, exclusions] = await Promise.all([store.loadRules(), store.loadExclusions()]);
  const trayIcon = plan.menuBar ? drawTrayIcon() : null;
  const openWindow = () => attempt('window.show', () => desktop.window.show());

  const monitor = createMonitor({
    home, rules, exclusions, store, scanner,
    notify: plan.notifications ? (body) => attempt('notification.show', () => desktop.notification.show({ body })) : () => {},
    setTray: plan.menuBar
      ? dedupe((vm) => attempt('tray.set', () => desktop.tray.set(trayOptions(vm, trayIcon, { onOpen: openWindow }))),
        (vm) => JSON.stringify([vm.trayTitle, vm.trayMenu]))
      : () => {},
    setBadge: dedupe((text) => attempt('dock.setBadge', () => desktop.app.dock.setBadge(text)), String),
    view: createView(root, featureNotice(plan, desktop)),
    trash: (candidates, opts) => trashSelected(candidates, { shell: desktop.shell, fs: desktop.fs, ...opts }),
    reveal: (path) => attempt('showItemInFolder', () => desktop.shell.showItemInFolder(path)),
  });
  await monitor.start();
}
