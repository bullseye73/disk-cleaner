import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialAlertState, evaluateAlerts, nextIntervalMs, isDuScanDue } from '../src/core/alerts.js';
import { GiB } from '../src/core/format.js';

const inp = (percent, spike) => ({ percent, availBytes: 10 * GiB, spike });
const run = { isLaunch: false };
const launch = { isLaunch: true };

test('launch at 92 -> one 90 message', () => {
  const r = evaluateAlerts(initialAlertState(), inp(92), launch);
  assert.equal(r.messages.length, 1);
  assert.equal(r.messages[0], '디스크 사용률 92% — 90%를 넘었습니다. 여유 10.0GB. 앱에서 정리할 수 있습니다.');
  assert.equal(r.state.notifiedLevel, 90);
  assert.equal(evaluateAlerts(r.state, inp(93), run).messages.length, 0);
});

test('95 once while running', () => {
  const r = evaluateAlerts({ notifiedLevel: 90, spikeActive: false }, inp(95), run);
  assert.deepEqual(r.messages, ['디스크 사용률 95% — 95%를 넘었습니다. 여유 10.0GB. 지금 정리가 필요합니다.']);
  assert.equal(evaluateAlerts(r.state, inp(96), run).messages.length, 0);
});

test('launch re-notifies at 95, single highest message', () => {
  const r = evaluateAlerts({ notifiedLevel: 95, spikeActive: false }, inp(96), launch);
  assert.equal(r.messages.length, 1);
  assert.match(r.messages[0], /95%를 넘었습니다/);
  const r2 = evaluateAlerts(initialAlertState(), inp(97), launch);
  assert.equal(r2.messages.length, 1);
});

test('drop below 90 resets level', () => {
  const s = { notifiedLevel: 90, spikeActive: false };
  const r = evaluateAlerts(s, inp(89), run);
  assert.equal(r.state.notifiedLevel, 0);
  assert.equal(r.messages.length, 0);
  assert.equal(evaluateAlerts(r.state, inp(90), run).messages.length, 1);
});

test('spike notifies on rising edge only', () => {
  const sp = { spiking: true, deltaBytes: 6 * GiB };
  let r = evaluateAlerts(initialAlertState(), inp(50, sp), run);
  assert.deepEqual(r.messages, ['최근 1시간 동안 디스크 사용량이 6.0GB 늘었습니다.']);
  r = evaluateAlerts(r.state, inp(50, sp), run);
  assert.equal(r.messages.length, 0);
  r = evaluateAlerts(r.state, inp(50, { spiking: false, deltaBytes: 0 }), run);
  assert.equal(r.state.spikeActive, false);
  r = evaluateAlerts(r.state, inp(50, sp), run);
  assert.equal(r.messages.length, 1);
});

test('spike and threshold together; undefined spike ok', () => {
  const r = evaluateAlerts(initialAlertState(), inp(91, { spiking: true, deltaBytes: 6 * GiB }), run);
  assert.equal(r.messages.length, 2);
  assert.equal(evaluateAlerts(initialAlertState(), inp(50), run).messages.length, 0);
});

test('nextIntervalMs', () => {
  assert.equal(nextIntervalMs(84), 600000);
  assert.equal(nextIntervalMs(85), 60000);
  assert.equal(nextIntervalMs(89), 60000);
  assert.equal(nextIntervalMs(90), 10000);
});

test('isDuScanDue', () => {
  const now = 1e12;
  assert.equal(isDuScanDue(null, now), true);
  assert.equal(isDuScanDue(now - 6 * 3600e3, now), true);
  assert.equal(isDuScanDue(now - 6 * 3600e3 + 1, now), false);
});

test('95 근처에서 오르내려도 95 알림은 한 번 (90 아래로 내려가야 초기화)', () => {
  let st = initialAlertState();
  const msgs = [];
  for (const [i, p] of [95, 94, 95, 94, 95].entries()) {
    const r = evaluateAlerts(st, inp(p), i === 0 ? launch : run);
    msgs.push(...r.messages);
    st = r.state;
  }
  assert.equal(msgs.length, 1);
  assert.equal(st.notifiedLevel, 95);
  const low = evaluateAlerts(st, inp(89), run);
  assert.equal(low.state.notifiedLevel, 0);
  assert.equal(evaluateAlerts(low.state, inp(95), run).messages.length, 1);
});
