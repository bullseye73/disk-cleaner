// df·du 실행. 데스크톱 API(childProcess, fs)는 주입받는다. 셸 없이 인자 배열로만 실행한다.
import { parseDf, parseDu } from '../core/parse.js';
import { normalizePath, pathKey } from '../core/paths.js';

const DU_BATCH = 20;
const DU_CONCURRENCY = 2;
const DU_TIMEOUT_MS = 120000;
const MAX_DEPTH = 4;
const TARGET_NAMES = new Set(['target', 'node_modules', '.venv']);
const NO_DESCEND = new Set(['node_modules', '.git', 'target', '.venv']);

export function runCommand(childProcess, cmd, args, { timeoutMs = DU_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer;
    const finish = (code, timedOut = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut });
    };
    let child;
    try {
      child = childProcess.spawn(cmd, args);
    } catch (err) {
      return resolve({ stdout: '', stderr: err.message, code: null, timedOut: false });
    }
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ stdout: '', stderr: err.message, code: null, timedOut: false });
    });
    child.on('close', (code) => finish(code ?? null));
    timer = setTimeout(() => {
      Promise.resolve(child.kill()).catch(() => {});
      finish(null, true);
    }, timeoutMs);
  });
}

// 중간에 끊긴 출력: 줄바꿈으로 끝나지 않은 마지막 줄은 잘린 경로일 수 있으므로 버린다.
export const completeLines = (stdout) => {
  const end = stdout.lastIndexOf('\n');
  return end < 0 ? '' : stdout.slice(0, end + 1);
};

// 한 세그먼트 전체가 '*' 인 패턴(예: ~/.gemini/*/browser_recordings)만 펼칠 수 있다. '**'·부분 와일드카드는 아니다.
const singleStarSegment = (pattern) => {
  if (pattern.startsWith('**/')) return -1;
  const segs = pattern.split('/');
  const stars = segs.filter((g) => g.includes('*'));
  return stars.length === 1 && stars[0] === '*' ? segs.indexOf('*') : -1;
};

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function createScanner({ childProcess, fs, home, duTimeoutMs = DU_TIMEOUT_MS }) {
  const h = normalizePath(home, home);

  const safeReaddir = async (p) => {
    try { return await fs.readdir(p); } catch { return null; }
  };

  async function childDirs(root) {
    const items = await safeReaddir(root);
    if (!items) return [];
    return items
      .filter((e) => e.isDirectory && !e.isSymbolicLink)
      .map((e) => `${root === '/' ? '' : root}/${e.name}`);
  }

  async function findProjectDirs(root, found) {
    const walk = async (dir, depth) => {
      const items = await safeReaddir(dir);
      if (!items) return;
      const siblings = items.map((e) => e.name);
      const subs = [];
      for (const e of items) {
        if (!e.isDirectory || e.isSymbolicLink) continue;
        const full = `${dir}/${e.name}`;
        if (TARGET_NAMES.has(e.name)) {
          found.push({ path: full, siblings: e.name === 'target' ? siblings : undefined });
        } else if (!NO_DESCEND.has(e.name) && depth < MAX_DEPTH) {
          subs.push(full);
        }
      }
      for (const s of subs) await walk(s, depth + 1);
    };
    await walk(root, 1);
  }

  async function readUsage() {
    const { stdout } = await runCommand(childProcess, 'df', ['-k', '/System/Volumes/Data'], { timeoutMs: 30000 });
    return parseDf(stdout);
  }

  async function measure(rules) {
    const targets = new Map(); // lower path -> { path, siblings? }
    const add = (path, siblings) => {
      const key = pathKey(path);
      if (!targets.has(key)) targets.set(key, siblings ? { path, siblings } : { path });
    };

    for (const root of [h, `${h}/Library/Application Support`, `${h}/Library/Caches`]) {
      for (const d of await childDirs(root)) add(d);
    }
    const addIfExists = async (p) => {
      try { if (await fs.exists(p)) add(p); } catch { /* skip */ }
    };
    for (const r of rules?.rules ?? []) {
      const pat = r.pattern;
      if (typeof pat !== 'string') continue;
      if (!pat.includes('*')) {
        await addIfExists(normalizePath(pat, h));
        continue;
      }
      const star = singleStarSegment(pat);
      if (star < 0) continue;
      const segs = pat.split('/');
      const parent = normalizePath(segs.slice(0, star).join('/') || '/', h);
      const rest = segs.slice(star + 1).join('/');
      for (const d of await childDirs(parent)) await addIfExists(normalizePath(rest ? `${d}/${rest}` : d, h));
    }
    const found = [];
    for (const root of rules?.projectRoots ?? []) {
      await findProjectDirs(normalizePath(root, h), found);
    }
    for (const f of found) add(f.path, f.siblings);

    const list = [...targets.values()];
    const batches = [];
    for (let i = 0; i < list.length; i += DU_BATCH) batches.push(list.slice(i, i + DU_BATCH));
    const results = await mapLimit(batches, DU_CONCURRENCY, async (batch) => {
      const { stdout, timedOut } = await runCommand(childProcess, 'du', ['-sk', ...batch.map((b) => b.path)], { timeoutMs: duTimeoutMs });
      return parseDu(timedOut ? completeLines(stdout) : stdout);
    });

    const byPath = new Map(list.map((t) => [pathKey(t.path), t]));
    const entries = [];
    for (const { path, bytes } of results.flat()) {
      const t = byPath.get(pathKey(path));
      if (!t) continue;
      entries.push(t.siblings ? { path: t.path, bytes, siblings: t.siblings } : { path: t.path, bytes });
    }
    return { entries };
  }

  return { readUsage, measure };
}
