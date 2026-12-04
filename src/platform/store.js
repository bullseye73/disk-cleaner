import { normalizePath, lockedExclusions } from '../core/paths.js';
import { pruneHistory } from '../core/growth.js';
import { initialAlertState } from '../core/alerts.js';

const isMissing = (e) => /^ENOENT/.test(String(e?.message ?? e));
const key = (p) => p.toLowerCase();

export function createStore({ fs, home, defaultRules }) {
  const dir = `${normalizePath(home, home)}/.disk-cleaner`;
  const file = (name) => `${dir}/${name}`;
  const warned = new Set();
  const warnOnce = (name, err) => {
    if (warned.has(name)) return;
    warned.add(name);
    console.warn(`[disk-cleaner] ${name} 을(를) 읽지 못해 기본값을 사용합니다: ${err?.message ?? err}`);
  };

  const ensureDir = () => fs.mkdir(dir, { recursive: true });

  // 파일을 읽어 JSON으로 파싱. 없으면 { missing: true }, 깨졌으면 { broken: true }.
  async function readJson(name) {
    let text;
    try {
      text = await fs.readFile(file(name), 'utf8');
    } catch (e) {
      if (isMissing(e)) return { missing: true };
      warnOnce(name, e);
      return { broken: true };
    }
    try {
      return { value: JSON.parse(text) };
    } catch (e) {
      warnOnce(name, e);
      return { broken: true };
    }
  }

  const writeJson = async (name, value) => {
    await ensureDir();
    await fs.writeFile(file(name), JSON.stringify(value, null, 2), 'utf8');
  };

  async function loadRules() {
    const r = await readJson('rules.json');
    if (r.missing) {
      await writeJson('rules.json', defaultRules);
      return defaultRules;
    }
    return r.broken ? defaultRules : r.value;
  }

  async function loadExclusions() {
    const locked = lockedExclusions(home);
    const r = await readJson('exclusions.json');
    const paths = Array.isArray(r.value?.paths) ? r.value.paths : [];
    const seen = new Set(locked.map(key));
    const out = [...locked];
    for (const p of paths) {
      if (typeof p !== 'string') continue;
      const n = normalizePath(p, home);
      if (seen.has(key(n))) continue;
      seen.add(key(n));
      out.push(n);
    }
    return out;
  }

  async function saveExclusions(list) {
    const lockedKeys = new Set(lockedExclusions(home).map(key));
    const seen = new Set();
    const paths = [];
    for (const p of list) {
      const n = normalizePath(p, home);
      if (lockedKeys.has(key(n)) || seen.has(key(n))) continue;
      seen.add(key(n));
      paths.push(n);
    }
    await writeJson('exclusions.json', { version: 1, paths });
  }

  async function loadHistory() {
    let text;
    try {
      text = await fs.readFile(file('history.jsonl'), 'utf8');
    } catch (e) {
      if (!isMissing(e)) warnOnce('history.jsonl', e);
      return [];
    }
    const records = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line));
      } catch (e) {
        warnOnce('history.jsonl', e);
      }
    }
    return records;
  }

  async function appendRecord(rec) {
    await ensureDir();
    await fs.appendFile(file('history.jsonl'), `${JSON.stringify(rec)}\n`, 'utf8');
  }

  async function compactHistory(now) {
    const kept = pruneHistory(await loadHistory(), now);
    await ensureDir();
    await fs.writeFile(file('history.jsonl'), kept.map((r) => `${JSON.stringify(r)}\n`).join(''), 'utf8');
  }

  async function loadState() {
    const r = await readJson('state.json');
    if (r.value && typeof r.value === 'object') return { ...initialAlertState(), ...r.value };
    return initialAlertState();
  }

  const saveState = (state) => writeJson('state.json', state);

  return { loadRules, loadExclusions, saveExclusions, loadHistory, appendRecord, compactHistory, loadState, saveState };
}
