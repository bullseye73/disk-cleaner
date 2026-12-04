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
    async mkdir(p) {
      dirs.add(p);
    },
    async exists(p) {
      return p in files || isDir(p);
    },
    async readdir(p) {
      if (!isDir(p)) throw enoent(p);
      return childrenOf(p);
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

export function createFakeExec(responses = []) {
  const calls = [];
  return {
    calls,
    spawn(cmd, args = []) {
      calls.push({ cmd, args });
      const res = responses.find((r) => r.match(cmd, args)) ?? { stdout: '', stderr: '', code: 0 };
      const handlers = { out: [], err: [], exit: [], close: [] };
      const child = {
        stdout: { on: (ev, cb) => ev === 'data' && handlers.out.push(cb) },
        stderr: { on: (ev, cb) => ev === 'data' && handlers.err.push(cb) },
        on(ev, cb) {
          if (ev === 'exit' || ev === 'close') handlers[ev].push(cb);
          return child;
        },
        kill() {},
      };
      setTimeout(() => {
        if (res.stdout) handlers.out.forEach((cb) => cb(res.stdout));
        if (res.stderr) handlers.err.forEach((cb) => cb(res.stderr));
        const code = res.code ?? 0;
        handlers.exit.forEach((cb) => cb(code));
        handlers.close.forEach((cb) => cb(code));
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
