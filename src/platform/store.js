import { normalizePath, lockedExclusions, pathKey } from '../core/paths.js';
import { pruneHistory } from '../core/growth.js';
import { initialAlertState } from '../core/alerts.js';
import { normalizeMinBytes } from '../core/threshold.js';
import { TREE_FORMAT } from '../core/tree.js';

const isMissing = (e) => e?.code === 'ENOENT' || /^ENOENT/.test(String(e?.message ?? e));
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isRules = (v) => isObject(v) && Array.isArray(v.rules);
const isStrings = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
// 규칙 하나: 문자열 pattern, tier 'safe'|'review', 문자열 label. exclude·requiresSibling은 있으면 형식 확인.
const isRule = (r) => isObject(r) && typeof r.pattern === 'string' && (r.tier === 'safe' || r.tier === 'review') &&
  typeof r.label === 'string' && (r.exclude === undefined || isStrings(r.exclude)) &&
  (r.requiresSibling === undefined || typeof r.requiresSibling === 'string');
const isExclusions = (v) => isObject(v) && Array.isArray(v.paths);
const isRecord = (r) => isObject(r) && Number.isFinite(r.t) && (r.kind === 'df' || r.kind === 'du');
const key = pathKey;
const isTreeNode = (n) => isObject(n) && typeof n.name === 'string' && Number.isFinite(n.bytes) && Array.isArray(n.children);
const isTreeRecord = (r) => isObject(r) && Number.isFinite(r.t) && typeof r.root === 'string' && isTreeNode(r.tree);

export function createStore({ fs, home, defaultRules, now = () => Date.now(), dirName = '.disk-cleaner' }) {
  const dir = `${normalizePath(home, home)}/${dirName}`;
  const file = (name) => `${dir}/${name}`;
  const warned = new Set();
  const warnOnce = (name, err) => {
    if (warned.has(name)) return;
    warned.add(name);
    console.warn(`[disk-cleaner] ${name} 을(를) 읽지 못해 기본값을 사용합니다: ${err?.message ?? err}`);
  };

  const ensureDir = () => fs.mkdir(dir, { recursive: true });

  // 파일을 읽어 JSON으로 파싱. 없으면 { missing: true }, 깨졌으면 { broken: true }.
  async function readJson(name, valid = () => true) {
    let text;
    try {
      text = await fs.readFile(file(name), 'utf8');
    } catch (e) {
      if (isMissing(e)) return { missing: true };
      warnOnce(name, e);
      return { broken: true };
    }
    try {
      const value = JSON.parse(text);
      if (!valid(value)) throw new Error('예상과 다른 형식');
      return { value };
    } catch (e) {
      warnOnce(name, e);
      return { broken: true };
    }
  }

  // 임시 파일에 쓴 뒤 rename 해서 중간에 끊겨도 원본이 잘리지 않게 한다.
  const atomicWrite = async (path, text) => {
    await ensureDir();
    await fs.writeFile(`${path}.tmp`, text, 'utf8');
    await fs.rename(`${path}.tmp`, path);
  };
  const writeJson = (name, value) => atomicWrite(file(name), JSON.stringify(value, null, 2));

  // history.jsonl 쓰기(append/compact)는 한 줄로 세운다.
  let queue = Promise.resolve();
  const enqueue = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  async function loadRules() {
    const r = await readJson('rules.json', isRules);
    if (r.missing) {
      try {
        await writeJson('rules.json', defaultRules);
      } catch (e) {
        warnOnce('rules.json(쓰기)', e);
      }
      return defaultRules;
    }
    if (r.broken) return defaultRules;
    const valid = r.value.rules.filter(isRule);
    if (valid.length !== r.value.rules.length && !warned.has('rules.json(규칙)')) {
      warned.add('rules.json(규칙)');
      console.warn(`[disk-cleaner] rules.json 에서 형식이 잘못된 규칙 ${r.value.rules.length - valid.length}개를 건너뜁니다`);
    }
    return { ...r.value, rules: valid };
  }

  // { paths, broken } — broken=true 이면 파일을 읽지 못한 것(잠긴 예외만 돌려준다).
  async function loadExclusions() {
    const locked = lockedExclusions(home);
    const r = await readJson('exclusions.json', isExclusions);
    const seen = new Set(locked.map(key));
    const paths = [...locked];
    for (const p of r.value?.paths ?? []) {
      if (typeof p !== 'string') continue;
      const n = normalizePath(p, home);
      if (seen.has(key(n))) continue;
      seen.add(key(n));
      paths.push(n);
    }
    return { paths, broken: Boolean(r.broken) };
  }

  // 읽지 못했던 exclusions.json은 덮어쓰기 전에 exclusions.json.broken-<ms> 로 옮겨 둔다(백업끼리 덮어쓰지 않게).
  // 깨졌는지는 다시 읽어 판단하지 않고 호출 측(로드 결과) 플래그를 따른다: 일시적 읽기 오류 뒤 정상 읽기여도 백업한다.
  // 파일이 없으면 백업할 것이 없다. 그 밖에 옮기지 못하면 오류를 내고 쓰지 않는다.
  async function backupExclusionsFile() {
    try {
      await fs.rename(file('exclusions.json'), file(`exclusions.json.broken-${now()}`));
    } catch (e) {
      if (!isMissing(e)) throw e;
    }
  }

  async function saveExclusions(list, { backupBroken = false } = {}) {
    const lockedKeys = new Set(lockedExclusions(home).map(key));
    const seen = new Set();
    const paths = [];
    for (const p of list) {
      const n = normalizePath(p, home);
      if (lockedKeys.has(key(n)) || seen.has(key(n))) continue;
      seen.add(key(n));
      paths.push(n);
    }
    if (backupBroken) await backupExclusionsFile();
    await writeJson('exclusions.json', { version: 1, paths });
  }

  // { records, ok } — ok=false 이면 읽기에 실패했거나 파일이 없는 것.
  async function readHistory() {
    let text;
    try {
      text = await fs.readFile(file('history.jsonl'), 'utf8');
    } catch (e) {
      if (!isMissing(e)) warnOnce('history.jsonl', e);
      return { records: [], ok: false };
    }
    const records = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const rec = JSON.parse(line);
        if (!isRecord(rec)) throw new Error('예상과 다른 기록 형식');
        records.push(rec);
      } catch (e) {
        warnOnce('history.jsonl', e);
      }
    }
    return { records, ok: true };
  }

  const loadHistory = async () => (await readHistory()).records;

  const appendRecord = (rec) =>
    enqueue(async () => {
      await ensureDir();
      await fs.appendFile(file('history.jsonl'), `${JSON.stringify(rec)}\n`, 'utf8');
    });

  const compactHistory = (now) =>
    enqueue(async () => {
      const { records, ok } = await readHistory();
      if (!ok) return; // 읽기 실패·파일 없음: 덮어쓰지 않는다.
      const kept = pruneHistory(records, now);
      await atomicWrite(file('history.jsonl'), kept.map((r) => `${JSON.stringify(r)}\n`).join(''));
    });

  async function loadState() {
    const r = await readJson('state.json', isObject);
    if (r.value) return { ...initialAlertState(), ...r.value };
    return initialAlertState();
  }

  const saveState = (state) => writeJson('state.json', state);

  // 화면 설정. 지금은 최소 크기 기준 하나. 잘못된 값은 기본값으로 바꾼다.
  async function loadSettings() {
    const r = await readJson('settings.json', isObject);
    return { minBytes: normalizeMinBytes(r.value?.minBytes) };
  }

  const saveSettings = ({ minBytes }) => writeJson('settings.json', { minBytes: normalizeMinBytes(minBytes) });

  // 크기 트리: { [디스크 id]: { v, t, root, partial, tree } }. 형식이 틀린 항목은 버리고, 깨진 파일은 빈 값(다음 측정이 덮어쓴다).
  async function loadTrees() {
    const r = await readJson('trees.json', isObject);
    const out = {};
    for (const [id, rec] of Object.entries(r.value ?? {})) if (isTreeRecord(rec) && rec.v === TREE_FORMAT) out[id] = rec; // 예전 형식은 다시 잰다
    return out;
  }

  const saveTrees = (trees) => writeJson('trees.json', trees);

  return { loadTrees, saveTrees, loadRules, loadExclusions, saveExclusions, loadHistory, appendRecord, compactHistory, loadState, saveState, loadSettings, saveSettings };
}
