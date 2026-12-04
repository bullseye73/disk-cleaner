const KIB = 1024;

// df -k 출력 파싱. 첫 줄은 헤더이고, 마지막 데이터 줄에서 Capacity(%가 붙은 열)를 찾는다.
// 열 순서: Filesystem, 1024-blocks, Used, Available, Capacity, ... Mounted on
// Mounted on 경로에 공백이 있을 수 있으므로 Capacity 위치를 기준으로 앞쪽 열만 읽는다.
export function parseDf(stdout) {
  const rows = stdout.split('\n').map((line) => line.trim()).filter(Boolean).slice(1);
  if (rows.length === 0) throw new Error('df 출력에 데이터 줄이 없습니다');

  const fields = rows[rows.length - 1].split(/\s+/);
  const capIdx = fields.findIndex((f) => /^\d+%$/.test(f));
  if (capIdx < 3) throw new Error('df 출력에서 Capacity 열을 찾을 수 없습니다');

  const totalKiB = Number(fields[capIdx - 3]);
  const usedKiB = Number(fields[capIdx - 2]);
  const availKiB = Number(fields[capIdx - 1]);
  if (![totalKiB, usedKiB, availKiB].every(Number.isFinite)) {
    throw new Error('df 출력의 용량 값이 숫자가 아닙니다');
  }

  return {
    totalBytes: totalKiB * KIB,
    usedBytes: usedKiB * KIB,
    availBytes: availKiB * KIB,
    percent: parseInt(fields[capIdx], 10),
  };
}

// du 출력 파싱. "<KiB>\t<path>" 형식의 줄만 쓰고, 나머지(du: 오류 메시지 등)는 버린다.
// 경로에 공백이 있을 수 있으므로 첫 탭에서 한 번만 나눈다.
export function parseDu(stdout) {
  const entries = [];
  for (const raw of stdout.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const kib = line.slice(0, tab);
    const path = line.slice(tab + 1);
    if (!/^\d+$/.test(kib) || path === '') continue;
    entries.push({ path, bytes: Number(kib) * KIB });
  }
  return entries;
}
