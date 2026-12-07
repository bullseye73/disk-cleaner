// 크기 분포: du -a -d 2 결과로 깊이 2 트리를 만들고 크기 구간으로 요약한다. 순수 함수.
import { GiB } from './format.js';

const MiB = 1024 ** 2;
// 저장 형식 버전. 2: UTF-8 로케일로 잰 트리(1은 한글 이름이 ?로 깨졌을 수 있어 버리고 다시 잰다).
export const TREE_FORMAT = 2;
export const TREE_TOP = 12; // 레벨마다 보여 줄 큰 항목 수. 나머지는 한 덩어리로 묶는다.

// 큰 순서. min 이상이면 그 구간.
export const SIZE_BANDS = Object.freeze([
  { key: 'xl', label: '10GB 이상', min: 10 * GiB },
  { key: 'l', label: '1–10GB', min: GiB },
  { key: 'm', label: '100MB–1GB', min: 100 * MiB },
  { key: 's', label: '100MB 미만', min: 0 },
]);

export const bandOf = (bytes) => SIZE_BANDS.find((b) => bytes >= b.min) ?? SIZE_BANDS[SIZE_BANDS.length - 1];
const bandIndex = (bytes) => SIZE_BANDS.indexOf(bandOf(bytes));

const cleanPath = (p) => {
  const s = String(p ?? '').replace(/\/{2,}/g, '/');
  return s.length > 1 ? s.replace(/\/+$/, '') : s;
};
const keyOf = (p) => p.normalize('NFC');
const baseName = (p) => (p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1));

const emptyBands = () => SIZE_BANDS.map(() => ({ count: 0, bytes: 0 }));

// 큰 순 상위 top개 + 나머지 한 덩어리({ name: '나머지 N개', path: null, rest: N, bands }).
function limit(children, top) {
  const sorted = [...children].sort((a, b) => b.bytes - a.bytes);
  if (sorted.length <= top) return sorted;
  const kept = sorted.slice(0, top);
  const others = sorted.slice(top);
  const bands = emptyBands();
  for (const o of others) {
    const b = bands[bandIndex(o.bytes)];
    b.count += 1;
    b.bytes += o.bytes;
  }
  const bytes = others.reduce((s, o) => s + o.bytes, 0);
  return [...kept, { name: `나머지 ${others.length}개`, path: null, bytes, children: [], rest: others.length, bands }];
}

// entries: [{ path, bytes }] (du -k -a -d 2 <root>). 루트 밖·깊이 3 이상은 버린다.
// 일부만 측정되어 루트나 폴더 줄이 없으면 그 아래 합계로 채운다(du는 폴더 줄을 하위 다음에 쓴다).
export function buildTree(entries, root, { top = TREE_TOP } = {}) {
  const r = cleanPath(root);
  const rk = keyOf(r);
  const prefix = rk === '/' ? '/' : `${rk}/`;
  let rootBytes = null;
  const level1 = new Map(); // NFC 이름 → { name, path, bytes|null, kids: Map }
  const ensure = (name, path) => {
    if (!level1.has(name)) level1.set(name, { name, path: path ?? `${r === '/' ? '' : r}/${name}`, bytes: null, kids: new Map() });
    const n = level1.get(name);
    if (path) n.path = path; // 폴더 줄이 있으면 du가 준 원래 경로를 쓴다(Finder에서 보기용)
    return n;
  };
  for (const { path, bytes } of entries ?? []) {
    if (!Number.isFinite(bytes)) continue;
    const p = cleanPath(path);
    const k = keyOf(p);
    if (k === rk) { rootBytes = bytes; continue; }
    if (!k.startsWith(prefix)) continue;
    // 나누기는 정규화한 키에서 한다(NFD 경로는 원래 문자열과 길이가 다르다). 이름은 NFC.
    const segs = k.slice(prefix.length).split('/');
    if (segs.length === 1) ensure(segs[0], p).bytes = bytes;
    else if (segs.length === 2) {
      const parent = ensure(segs[0]);
      if (parent.bytes == null) parent.path = p.slice(0, p.lastIndexOf('/')); // 폴더 줄이 없으면 du가 준 원래 문자열에서
      parent.kids.set(segs[1], { name: segs[1], path: p, bytes, children: [] });
    }
  }
  const children = [...level1.values()].map((n) => {
    const kids = [...n.kids.values()];
    const bytes = n.bytes ?? kids.reduce((s, c) => s + c.bytes, 0);
    return { name: n.name, path: n.path, bytes, children: limit(kids, top) };
  });
  const bytes = rootBytes ?? children.reduce((s, c) => s + c.bytes, 0);
  return { name: baseName(rk), path: r, bytes, children: limit(children, top) };
}

// 노드 바로 아래 항목의 크기 구간 요약(나머지 덩어리는 담아 둔 구간 값을 쓴다).
export function sizeBands(node) {
  const bands = emptyBands();
  for (const c of node?.children ?? []) {
    if (c.rest) {
      c.bands.forEach((b, i) => { bands[i].count += b.count; bands[i].bytes += b.bytes; });
    } else {
      const b = bands[bandIndex(c.bytes)];
      b.count += 1;
      b.bytes += c.bytes;
    }
  }
  return SIZE_BANDS.map((b, i) => ({ key: b.key, label: b.label, ...bands[i] }));
}

// 트리에서 경로가 같은 노드(깊이 2까지). 없으면 null.
export function findNode(tree, path) {
  if (!tree) return null;
  const k = keyOf(cleanPath(path));
  const walk = (n) => {
    if (n.path != null && keyOf(n.path) === k) return n;
    for (const c of n.children ?? []) {
      const f = walk(c);
      if (f) return f;
    }
    return null;
  };
  return walk(tree);
}

const TREE_KEEP_MS = 30 * 86400e3;

// trees.json 정리: 지금 있는 디스크는 seen(마지막으로 본 시각)을 갱신하고,
// 측정·마지막으로 본 시각이 모두 maxAgeMs보다 오래된 디스크의 트리는 뺀다. → { trees, changed }
export function pruneTrees(trees, presentIds, now, maxAgeMs = TREE_KEEP_MS) {
  const present = new Set(presentIds);
  const out = {};
  let changed = false;
  for (const [id, rec] of Object.entries(trees ?? {})) {
    if (present.has(id)) {
      if (rec.seen !== now) changed = true;
      out[id] = { ...rec, seen: now };
    } else if (now - Math.max(rec.t ?? 0, rec.seen ?? 0) <= maxAgeMs) {
      out[id] = rec;
    } else {
      changed = true;
    }
  }
  return { trees: out, changed };
}
