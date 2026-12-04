import { formatBytes } from './format.js';

export const initialAlertState = () => ({ notifiedLevel: 0, spikeActive: false });

const levelOf = (percent) => (percent >= 95 ? 95 : percent >= 90 ? 90 : 0);

const thresholdMessage = (level, percent, availBytes) =>
  level === 95
    ? `디스크 사용률 ${percent}% — 95%를 넘었습니다. 여유 ${formatBytes(availBytes)}. 지금 정리가 필요합니다.`
    : `디스크 사용률 ${percent}% — 90%를 넘었습니다. 여유 ${formatBytes(availBytes)}. 앱에서 정리할 수 있습니다.`;

export function evaluateAlerts(state, { percent, availBytes, spike }, { isLaunch } = {}) {
  const messages = [];
  const level = levelOf(percent);
  if (level > 0 && (isLaunch || level > state.notifiedLevel)) {
    messages.push(thresholdMessage(level, percent, availBytes));
  }
  const spiking = Boolean(spike?.spiking);
  if (spiking && !state.spikeActive) {
    messages.push(`최근 1시간 동안 디스크 사용량이 ${formatBytes(spike.deltaBytes)} 늘었습니다.`);
  }
  // 90 아래로 내려갈 때만 초기화한다. 95→94 처럼 90대 안에서 내려가면 높은 단계를 유지한다.
  const notifiedLevel = level === 0 ? 0 : Math.max(level, state.notifiedLevel ?? 0);
  return { state: { notifiedLevel, spikeActive: spiking }, messages };
}

export const nextIntervalMs = (percent) => (percent >= 90 ? 10000 : percent >= 85 ? 60000 : 600000);

const DU_INTERVAL_MS = 6 * 3600e3;
export const isDuScanDue = (lastDuAt, now) => lastDuAt == null || now - lastDuAt >= DU_INTERVAL_MS;
