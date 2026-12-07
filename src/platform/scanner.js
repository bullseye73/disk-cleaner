// df·du 실행. 데스크톱 API(childProcess, fs)는 주입받는다. 셸 없이 인자 배열로만 실행한다.
import { parseDu, parseDfAll, parseDiskutilInfo } from '../core/parse.js';
import { normalizePath, pathKey } from '../core/paths.js';
import { mainVolume, externalRows, usbVolume } from '../core/volumes.js';

const DU_BATCH = 20;
const DU_CONCURRENCY = 2;
const DU_TIMEOUT_MS = 120000;
const DF_TIMEOUT_MS = 30000;
const DISKUTIL_TIMEOUT_MS = 10000;
const TREE_TIMEOUT_MS = 10 * 60e3;
// 명령은 모두 절대 경로로 부른다(PATH에 따라 다른 df·du가 잡히지 않게).
// 명령 환경: UTF-8 로케일. 앱이 띄운 프로세스에는 로케일이 없어(C) macOS du·find가 한글 등 비ASCII 이름을 ?로 바꿔 쓴다.
// 환경을 통째로 바꾸는 플랫폼에서도 동작하도록 PATH를 함께 넣는다(명령은 모두 절대 경로).
export const COMMAND_ENV = Object.freeze({ LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' });
export const DF = '/bin/df';
export const DISKUTIL = '/usr/sbin/diskutil';
const DISKUTIL_RETRY_MS = 5 * 60e3; // 실패한 diskutil은 이만큼 다시 묻지 않는다(망가진 디스크가 매 확인을 늦추지 않게)
export const FIND = '/usr/bin/find';
export const DU = '/usr/bin/du';
const MAX_DEPTH = 4;
const TARGET_NAMES = new Set(['target', 'node_modules', '.venv']);
const NO_DESCEND = new Set(['node_modules', '.git', 'target', '.venv']);

// 조각을 문자열로. 인자 없이 부르면 남은 바이트를 비운다.
function textReader() {
  const decoder = new TextDecoder('utf-8');
  return (chunk) => {
    if (chunk === undefined) return decoder.decode();
    return typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
  };
}

export function runCommand(childProcess, cmd, args, { timeoutMs = DU_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer;
    const finish = (code, timedOut = false) => {
      if (settled) return;
      settled = true;
      if (!timedOut) { stdout += outText(); stderr += errText(); } // 남은 바이트(시간 제한이면 잘린 줄이라 버린다)
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut });
    };
    let child;
    try {
      child = childProcess.spawn(cmd, args, { env: COMMAND_ENV });
    } catch (err) {
      return resolve({ stdout: '', stderr: err.message, code: null, timedOut: false });
    }
    // 바이트 조각은 스트림 모드로 풀어 조각 경계에서 잘린 한글(멀티바이트)이 깨지지 않게 한다. 문자열 조각은 그대로.
    const outText = textReader();
    const errText = textReader();
    child.stdout.on('data', (c) => { stdout += outText(c); });
    child.stderr.on('data', (c) => { stderr += errText(c); });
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

// du·find 오류 중 권한 문제(Operation not permitted, Permission denied)가 아닌 줄이 있는지.
const PERMISSION_ERROR = /Operation not permitted|Permission denied/;
const hasRealError = (stderr) => String(stderr ?? '').split('\n').some((l) => l.trim() && !PERMISSION_ERROR.test(l));

export function createScanner({ childProcess, fs, home, duTimeoutMs = DU_TIMEOUT_MS, treeTimeoutMs = TREE_TIMEOUT_MS, now = () => Date.now() }) {
  const h = normalizePath(home, home);
  // diskutil 결과 캐시: 장치(df 첫 열)+마운트 → 판별 결과. 꽂혀 있는 동안 바뀌지 않는다. 실패는 담지 않는다.
  const diskInfo = new Map();
  const diskFailedAt = new Map(); // 같은 키 → 마지막 실패 시각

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

  async function diskutilInfo(row) {
    const key = `${row.device}\n${row.mount}`;
    if (diskInfo.has(key)) return diskInfo.get(key);
    if (now() - (diskFailedAt.get(key) ?? -Infinity) < DISKUTIL_RETRY_MS) return null;
    const { stdout, code } = await runCommand(childProcess, DISKUTIL, ['info', '-plist', row.mount], { timeoutMs: DISKUTIL_TIMEOUT_MS });
    if (code !== 0) { diskFailedAt.set(key, now()); return null; } // 타임아웃·오류: 잠시 뒤 다시 묻는다.
    diskFailedAt.delete(key);
    const info = parseDiskutilInfo(stdout);
    diskInfo.set(key, info);
    return info;
  }

  // 감시할 디스크: 주 디스크 + USB 디스크. df는 -l(로컬만)이라 네트워크 마운트가 끊겨도 멈추지 않는다.
  async function readVolumes() {
    const { stdout } = await runCommand(childProcess, DF, ['-kPl'], { timeoutMs: DF_TIMEOUT_MS });
    const rows = parseDfAll(stdout);
    const main = mainVolume(rows);
    if (!main) throw new Error('df 출력에서 주 디스크(/System/Volumes/Data)를 찾지 못했습니다');
    const candidates = externalRows(rows);
    const live = new Set(candidates.map((r) => `${r.device}\n${r.mount}`));
    for (const m of [diskInfo, diskFailedAt]) for (const k of [...m.keys()]) if (!live.has(k)) m.delete(k); // 뺀 디스크는 잊는다(장치 번호 재사용 대비).
    const volumes = [main];
    for (const row of candidates) {
      const v = usbVolume(row, await diskutilInfo(row));
      if (v && !volumes.some((x) => x.id === v.id)) volumes.push(v);
    }
    return volumes;
  }

  // 크기 분포: 깊이 2까지 폴더와 파일, 다른 파일시스템으로 넘어가지 않는다.
  // macOS du는 -a 와 -d 를 함께 받지 않으므로 폴더는 du -d 2, 파일은 find -maxdepth 2 -type f -exec du -k 로 잰다.
  // 둘이 합쳐 treeTimeoutMs 안에 끝나야 한다. 제한에 걸리면 완성된 줄만 쓰고 partial.
  // external: 외장 디스크. du가 권한 오류 밖의 오류(예: 측정 중 디스크를 뺌)로 끝나면 일부만 측정으로 본다.
  // 홈은 권한 오류로 끝나는 일이 흔하므로 종료 코드로 판단하지 않는다.
  async function measureTree(root, { external = false } = {}) {
    const deadline = Date.now() + treeTimeoutMs;
    const dirs = await runCommand(childProcess, DU, ['-k', '-x', '-d', '2', root], { timeoutMs: treeTimeoutMs });
    const entries = parseDu(dirs.timedOut ? completeLines(dirs.stdout) : dirs.stdout);
    if (entries.length === 0 && (dirs.timedOut || dirs.code !== 0)) throw new Error(dirs.stderr || 'du 출력이 없습니다');
    let partial = dirs.timedOut || (external && dirs.code !== 0 && hasRealError(dirs.stderr));
    const left = deadline - Date.now();
    if (left > 0) {
      const files = await runCommand(childProcess, FIND, [root, '-xdev', '-maxdepth', '2', '-type', 'f', '-exec', DU, '-k', '{}', '+'], { timeoutMs: left });
      entries.push(...parseDu(files.timedOut ? completeLines(files.stdout) : files.stdout));
      partial = partial || files.timedOut;
    } else {
      partial = true;
    }
    return { entries, partial };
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
      const { stdout, timedOut } = await runCommand(childProcess, DU, ['-sk', ...batch.map((b) => b.path)], { timeoutMs: duTimeoutMs });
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

  return { readVolumes, measureTree, measure };
}
