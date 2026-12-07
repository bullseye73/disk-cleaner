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

// df -kPl 출력의 모든 데이터 줄. -P 는 한 줄 6열(Filesystem 1024-blocks Used Available Capacity Mounted on)을 보장한다.
// 장치 이름(예: "map auto_home")과 마운트 경로에 공백이 있을 수 있어 숫자 네 열을 기준으로 나눈다. 맞지 않는 줄은 버린다.
const DF_ROW = /^(.+?)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(\/.*)$/;

export function parseDfAll(stdout) {
  const rows = [];
  for (const raw of String(stdout ?? '').split('\n').slice(1)) {
    const m = DF_ROW.exec(raw.replace(/\r$/, '').trim());
    if (!m) continue;
    rows.push({
      device: m[1],
      mount: m[6],
      totalBytes: Number(m[2]) * KIB,
      usedBytes: Number(m[3]) * KIB,
      availBytes: Number(m[4]) * KIB,
      percent: Number(m[5]),
    });
  }
  return rows;
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, k) => XML_ENTITIES[k]);

// plist에서 <key>K</key> 바로 뒤 <string> 값. 없거나 비어 있으면 null.
const plistString = (xml, key) => {
  const m = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`).exec(xml);
  return m && m[1] !== '' ? unescapeXml(m[1]) : null;
};

// diskutil info -plist <mount> 출력에서 디스크 판별에 쓰는 값만 읽는다.
export function parseDiskutilInfo(xml) {
  const s = String(xml ?? '');
  return {
    busProtocol: plistString(s, 'BusProtocol'),
    deviceIdentifier: plistString(s, 'DeviceIdentifier'),
    volumeName: plistString(s, 'VolumeName'),
    volumeUUID: plistString(s, 'VolumeUUID'),
  };
}
