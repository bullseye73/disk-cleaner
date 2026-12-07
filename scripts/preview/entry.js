// 화면 미리보기: 가짜 디스크·폴더 데이터로 실제 render/view-model을 그린다(desktop API 없이 브라우저에서 디자인 확인용).
import { render } from '../../src/ui/render.js';
import { buildViewModel } from '../../src/ui/view-model.js';
import { buildTree } from '../../src/core/tree.js';
import { renderPopover } from '../../src/ui/popover.js';
const G = 1024 ** 3, M = 1024 ** 2;
const H = '/Users/me';
const e = [];
const add = (p, b) => e.push({ path: `${H}/${p}`, bytes: b });
const dirs = { Library: [['Caches', 22*G], ['Developer', 18*G], ['Containers', 9*G], ['Application Support', 6*G]], Movies: [['a.mov', 30*G], ['b.mov', 4*G]], Documents: [['work', 8*G], ['photo', 3*G], ['x.pdf', 300*M]], Downloads: [['dmg', 5*G], ['zip', 900*M]], Projects: [['disk', 2*G], ['web', 1.5*G]], Music: [['lib', 700*M]], Desktop: [['shot', 200*M]] };
for (const [d, kids] of Object.entries(dirs)) { let s = 0; for (const [k, b] of kids) { add(`${d}/${k}`, b); s += b; } add(d, s); }
const tree = buildTree(e, H);
const history = Array.from({ length: 200 }, (_, i) => ({ t: Date.now() - (200 - i) * 6 * 60e3, kind: 'df', percent: 66 + Math.round(i / 40), usedBytes: 1 }));
const s = { history, volumes: [
  { id: 'main', name: 'Macintosh HD', main: true, percent: 72, totalBytes: 500*G, availBytes: 140*G, usedBytes: 360*G, mount: '/' },
  { id: 'usb1', name: 'HDD_1T', percent: 41, totalBytes: 1000*G, availBytes: 590*G, usedBytes: 410*G, mount: '/Volumes/HDD_1T' } ],
  selectedId: 'main', treePath: null, trees: { main: { tree, t: Date.now() - 60000 } }, candidates: { recommended: [{ path: `${H}/Library/Caches`, bytes: 12.3 * G, tier: 'safe', label: '캐시' }], review: [{ path: `${H}/Library/Developer`, bytes: 18 * G, tier: 'growth', growthBytes: 2.1 * G, label: 'Xcode' }] }, selection: new Set(), exclusions: [], home: H };
const root = document.getElementById('app');
window.__log = [];
const handlers = new Proxy({
  onOpenFolder: (p) => { window.__log.push(['open', p]); s.treePath = p; draw(); },
  onReveal: (p) => window.__log.push(['reveal', p]),
  onSelectVolume: (id) => { s.selectedId = id; s.treePath = null; draw(); },
}, { get: (t, k) => t[k] ?? (() => {}) });
// ?popover 면 메뉴바 팝오버 화면(?popover&w=340&h=392 처럼 창 크기도 흉내 낸다).
const q = new URLSearchParams(location.search);
if (q.has('popover')) { root.style.width = `${q.get('w') ?? 340}px`; root.style.height = `${q.get('h') ?? 412}px`; root.style.outline = '1px dashed #999'; }
function draw() {
  const vm = buildViewModel({ ...s, now: Date.now() });
  if (q.has('popover')) renderPopover(root, vm, { onOpenFull: () => window.__log.push(['full']), onOpenDisk: (id) => window.__log.push(['disk', id]) });
  else render(root, vm, handlers);
}
draw();
