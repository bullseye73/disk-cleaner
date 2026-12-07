// 테스트용 메모리 가짜 객체. Task 7(스캐너)·8(정리기)도 재사용한다.

const enoent = (p) => new Error(`ENOENT: no such file or directory, '${p}'`);

export function createFakeFs(initial = {}) {
  const { __links = {}, ...rest } = initial;
  const files = { ...rest };
  const dirs = new Set();
  const isDir = (p) => {
    if (dirs.has(p)) return true;
    const prefix = p.endsWith('/') ? p : `${p}/`;
    return Object.keys(files).some((f) => f.startsWith(prefix));
  };
  const childrenOf = (p) => {
    const prefix = p.endsWith('/') ? p : `${p}/`;
    const names = new Set();
    for (const f of [...Object.keys(files), ...dirs]) {
      if (f.startsWith(prefix) && f.length > prefix.length) names.add(f.slice(prefix.length).split('/')[0]);
    }
    return [...names];
  };
  return {
    files,
    async readFile(p) {
      if (!(p in files)) throw enoent(p);
      return files[p];
    },
    async writeFile(p, data) {
      files[p] = String(data);
    },
    async appendFile(p, data) {
      files[p] = (files[p] ?? '') + String(data);
    },
    async rename(from, to) {
      if (!(from in files)) throw enoent(from);
      files[to] = files[from];
      delete files[from];
    },
    async mkdir(p) {
      dirs.add(p);
    },
    async exists(p) {
      return p in files || isDir(p);
    },
    async readdir(p) {
      if (!isDir(p)) throw enoent(p);
      return childrenOf(p).map((name) => {
        const full = `${p.endsWith('/') ? p : `${p}/`}${name}`;
        const isSymbolicLink = full in __links;
        const isFile = full in files;
        return { name, isFile, isDirectory: !isFile && !isSymbolicLink, isSymbolicLink };
      });
    },
    async stat(p) {
      if (p in files) return { isDirectory: () => false, isFile: () => true, size: files[p].length };
      if (isDir(p)) return { isDirectory: () => true, isFile: () => false, size: 0 };
      throw enoent(p);
    },
    async realpath(p) {
      return __links[p] ?? p;
    },
  };
}

/**
 * 데스크톱 childProcess 모양의 가짜. 응답 모양:
 *   { match: (cmd, args) => boolean, stdout?: string, stderr?: string, code?: number, hang?: boolean }
 * - 매치되는 응답이 없으면 'error' 이벤트(Error('ENOENT: no fake response for <cmd>'))를 낸다.
 * - chunks: [Uint8Array|string] 이면 stdout 조각을 하나씩 낸다(멀티바이트 문자가 잘린 조각 시험용).
 * - hang: true 이면 kill() 전까지 끝나지 않고, kill() 뒤 exit(null, 'SIGTERM')을 낸다.
 * 모든 호출은 .calls 에 { cmd, args } 로 기록된다.
 */
export function createFakeExec(responses = []) {
  const calls = [];
  const spawnOpts = []; // 호출마다 넘긴 spawn 옵션(calls와 같은 순서)
  return {
    calls,
    spawnOpts,
    spawn(cmd, args = [], opts) {
      calls.push({ cmd, args });
      spawnOpts.push(opts);
      const res = responses.find((r) => r.match(cmd, args));
      const h = { out: [], err: [], exit: [], close: [], error: [] };
      const emit = (ev, ...a) => h[ev].forEach((cb) => cb(...a));
      let done = false;
      const finish = (code, signal) => {
        if (done) return;
        done = true;
        emit('exit', code, signal);
        emit('close', code, signal);
      };
      const child = {
        stdout: { on: (ev, cb) => ev === 'data' && h.out.push(cb) },
        stderr: { on: (ev, cb) => ev === 'data' && h.err.push(cb) },
        on(ev, cb) {
          if (ev in h) h[ev].push(cb);
          return child;
        },
        kill() {
          setTimeout(() => finish(null, 'SIGTERM'), 0);
          return true;
        },
      };
      setTimeout(() => {
        if (!res) {
          done = true;
          emit('error', new Error(`ENOENT: no fake response for ${cmd}`));
          return;
        }
        for (const c of res.chunks ?? []) emit('out', c); // 바이트 조각(Uint8Array) 그대로
        if (res.stdout) emit('out', res.stdout);
        if (res.stderr) emit('err', res.stderr);
        if (!res.hang) finish(res.code ?? 0, null);
      }, 0);
      return child;
    },
  };
}

export function createFakeShell({ failOn = [] } = {}) {
  const trashed = [];
  const revealed = [];
  return {
    trashed,
    revealed,
    async trashItem(p) {
      if (failOn.includes(p)) throw new Error(`trash failed: ${p}`);
      trashed.push(p);
    },
    async showItemInFolder(p) {
      revealed.push(p);
    },
  };
}
