// 감시할 디스크 판별과 디스크별 알림. 순수 함수(fs·프로세스 접근 없음).
import { evaluateAlerts, initialAlertState } from './alerts.js';

export const MAIN_ID = 'main';
export const MAIN_NAME = 'Macintosh HD';
export const MAIN_MOUNT = '/System/Volumes/Data';
const EXTERNAL_PREFIX = '/Volumes/';

const lastSegment = (p) => p.replace(/\/+$/, '').split('/').pop();
const usageOf = (row) => ({ totalBytes: row.totalBytes, usedBytes: row.usedBytes, availBytes: row.availBytes, percent: row.percent });

// df 줄 목록 중 주 디스크. 없으면 null.
export function mainVolume(rows) {
  const r = (rows ?? []).find((x) => x.mount === MAIN_MOUNT);
  return r ? { id: MAIN_ID, name: MAIN_NAME, mount: MAIN_MOUNT, device: r.device, bus: 'internal', main: true, ...usageOf(r) } : null;
}

// 외장 디스크 후보: /Volumes/<이름> 에 붙은 것만. USB 여부는 diskutil 결과로 따로 확인한다.
// /Volumes 아래 경로 중 "."으로 시작하는 부분이 있는 숨은 마운트(예: /Volumes/.timemachine/…)는 뺀다.
const hiddenUnderVolumes = (mount) => mount.slice(EXTERNAL_PREFIX.length).split('/').some((seg) => seg.startsWith('.'));
export const externalRows = (rows) =>
  (rows ?? []).filter((r) => r.mount.startsWith(EXTERNAL_PREFIX) && r.mount.length > EXTERNAL_PREFIX.length && !hiddenUnderVolumes(r.mount));

// diskutil 결과가 USB일 때만 감시 대상. 이름은 VolumeName(없으면 마운트 마지막 경로), id는 VolumeUUID(없으면 마운트).
export function usbVolume(row, info) {
  if (info?.busProtocol !== 'USB') return null;
  return {
    id: info.volumeUUID || row.mount,
    name: info.volumeName || lastSegment(row.mount),
    mount: row.mount, device: row.device, bus: 'usb', main: false, ...usageOf(row),
  };
}

export function maxPercent(volumes) {
  const ps = (volumes ?? []).map((v) => v.percent).filter(Number.isFinite);
  return ps.length ? Math.max(...ps) : null;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isAlertState = (v) => isObject(v) && Number.isFinite(v.notifiedLevel) && typeof v.spikeActive === 'boolean';

// state.json(기존 최상위 = 주 디스크, volumes = 그 밖) → { main, volumes }
export function splitAlertState(saved) {
  const s = isObject(saved) ? saved : {};
  const main = { ...initialAlertState(), ...(isAlertState(s) ? { notifiedLevel: s.notifiedLevel, spikeActive: s.spikeActive } : {}) };
  const volumes = {};
  if (isObject(s.volumes)) {
    for (const [id, v] of Object.entries(s.volumes)) if (isAlertState(v)) volumes[id] = { notifiedLevel: v.notifiedLevel, spikeActive: v.spikeActive };
  }
  return { main, volumes };
}

// { main, volumes } → state.json 모양. 다른 디스크 상태가 없으면 예전 모양 그대로(하위 호환).
export const joinAlertState = ({ main, volumes }) =>
  (Object.keys(volumes ?? {}).length ? { ...main, volumes } : { ...main });

// 디스크마다 90/95% 규칙. 급증(spike)은 주 디스크만. launched: 이번 실행에서 이미 판단한 디스크 id(처음이면 실행 시 알림).
// 지금 보이지 않는 디스크의 상태는 지우지 않는다(다시 꽂으면 이어 간다).
export function evaluateVolumeAlerts(prev, volumes, { spike, launched = new Set() } = {}) {
  const next = { main: prev?.main ?? initialAlertState(), volumes: { ...(prev?.volumes ?? {}) } };
  const seen = new Set(launched);
  const messages = [];
  for (const v of volumes) {
    const before = v.main ? next.main : next.volumes[v.id] ?? initialAlertState();
    const r = evaluateAlerts(before, { percent: v.percent, availBytes: v.availBytes, spike: v.main ? spike : undefined }, { isLaunch: !seen.has(v.id) });
    seen.add(v.id);
    if (v.main) next.main = r.state;
    else next.volumes[v.id] = r.state;
    messages.push(...(v.main ? r.messages : r.messages.map((m) => `${v.name}: ${m}`)));
  }
  return { state: next, messages, launched: seen };
}
