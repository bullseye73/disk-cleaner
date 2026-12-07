import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAIN_ID, MAIN_MOUNT, MAIN_NAME, mainVolume, externalRows, usbVolume, maxPercent, evaluateVolumeAlerts, splitAlertState,
} from '../src/core/volumes.js';
import { initialAlertState } from '../src/core/alerts.js';
import { GiB } from '../src/core/format.js';

const row = (mount, percent = 50, device = '/dev/disk9s1') =>
  ({ device, mount, totalBytes: 100 * GiB, usedBytes: percent * GiB, availBytes: (100 - percent) * GiB, percent });

test('mainVolume: /System/Volumes/Data 줄을 주 디스크로, 없으면 null', () => {
  const v = mainVolume([row('/'), row(MAIN_MOUNT, 78, '/dev/disk3s1')]);
  assert.deepEqual(v, { id: MAIN_ID, name: MAIN_NAME, mount: MAIN_MOUNT, device: '/dev/disk3s1', bus: 'internal', main: true,
    totalBytes: 100 * GiB, usedBytes: 78 * GiB, availBytes: 22 * GiB, percent: 78 });
  assert.equal(mainVolume([row('/')]), null);
});

test('externalRows: /Volumes/ 아래만', () => {
  const rows = [row('/'), row(MAIN_MOUNT), row('/Volumes/HDD_1T'), row('/Volumes/Recovery'), row('/private/var/vm'), row('/Volumes')];
  assert.deepEqual(externalRows(rows).map((r) => r.mount), ['/Volumes/HDD_1T', '/Volumes/Recovery']);
});

test('usbVolume: USB만, 이름은 VolumeName 없으면 마운트 마지막 경로, id는 VolumeUUID 없으면 마운트', () => {
  const r = row('/Volumes/HDD_1T', 92, '/dev/disk5s1');
  assert.equal(usbVolume(r, { busProtocol: 'Disk Image', volumeName: 'x', volumeUUID: 'u' }), null);
  assert.equal(usbVolume(r, { busProtocol: 'Apple Fabric' }), null);
  assert.equal(usbVolume(r, null), null);
  const v = usbVolume(r, { busProtocol: 'USB', volumeName: 'HDD 1T', volumeUUID: 'UUID-1' });
  assert.deepEqual(v, { id: 'UUID-1', name: 'HDD 1T', mount: '/Volumes/HDD_1T', device: '/dev/disk5s1', bus: 'usb', main: false,
    totalBytes: 100 * GiB, usedBytes: 92 * GiB, availBytes: 8 * GiB, percent: 92 });
  const bare = usbVolume(r, { busProtocol: 'USB', volumeName: null, volumeUUID: null });
  assert.equal(bare.id, '/Volumes/HDD_1T');
  assert.equal(bare.name, 'HDD_1T');
});

test('maxPercent: 가장 높은 사용률, 없으면 null', () => {
  assert.equal(maxPercent([{ percent: 40 }, { percent: 91 }, { percent: 70 }]), 91);
  assert.equal(maxPercent([]), null);
});

test('splitAlertState: 기존 최상위(주 디스크) + volumes, 형식이 틀리면 버린다', () => {
  assert.deepEqual(splitAlertState({ notifiedLevel: 90, spikeActive: true }),
    { main: { notifiedLevel: 90, spikeActive: true }, volumes: {} });
  assert.deepEqual(splitAlertState({ notifiedLevel: 0, spikeActive: false, volumes: { a: { notifiedLevel: 95, spikeActive: false }, b: 5 } }).volumes,
    { a: { notifiedLevel: 95, spikeActive: false } });
  assert.deepEqual(splitAlertState(null), { main: initialAlertState(), volumes: {} });
});

const main = (percent) => ({ id: MAIN_ID, name: MAIN_NAME, main: true, percent, availBytes: 10 * GiB });
const usb = (id, name, percent) => ({ id, name, main: false, percent, availBytes: 10 * GiB });

test('evaluateVolumeAlerts: 디스크마다 따로, USB 문구 앞에 이름, 급증은 주 디스크만', () => {
  const spike = { spiking: true, deltaBytes: 6 * GiB };
  const r = evaluateVolumeAlerts({ main: initialAlertState(), volumes: {} },
    [main(50), usb('u1', 'HDD_1T', 92)], { spike, launched: new Set() });
  assert.deepEqual(r.messages, [
    '최근 1시간 동안 디스크 사용량이 6.0GB 늘었습니다.',
    'HDD_1T: 디스크 사용률 92% — 90%를 넘었습니다. 여유 10.0GB. 앱에서 정리할 수 있습니다.',
  ]);
  assert.deepEqual(r.state, { main: { notifiedLevel: 0, spikeActive: true }, volumes: { u1: { notifiedLevel: 90, spikeActive: false } } });
  assert.deepEqual([...r.launched].sort(), [MAIN_ID, 'u1']);
  // 같은 단계는 다시 알리지 않는다.
  const r2 = evaluateVolumeAlerts(r.state, [main(50), usb('u1', 'HDD_1T', 93)], { spike, launched: r.launched });
  assert.deepEqual(r2.messages, []);
});

test('evaluateVolumeAlerts: 이번 실행에서 처음 본 디스크는 실행 시 알림, 빠진 디스크의 상태는 남긴다', () => {
  const prev = { main: { notifiedLevel: 90, spikeActive: false }, volumes: { u1: { notifiedLevel: 90, spikeActive: false }, gone: { notifiedLevel: 95, spikeActive: false } } };
  const r = evaluateVolumeAlerts(prev, [main(91), usb('u1', 'A', 91)], { launched: new Set([MAIN_ID]) });
  assert.deepEqual(r.messages, ['A: 디스크 사용률 91% — 90%를 넘었습니다. 여유 10.0GB. 앱에서 정리할 수 있습니다.']);
  assert.deepEqual(r.state.volumes.gone, { notifiedLevel: 95, spikeActive: false });
  // 뺐다가 다시 꽂아도(이미 launched) 같은 단계면 다시 알리지 않는다.
  const r2 = evaluateVolumeAlerts(r.state, [main(91)], { launched: r.launched });
  const r3 = evaluateVolumeAlerts(r2.state, [main(91), usb('u1', 'A', 91)], { launched: r2.launched });
  assert.deepEqual(r3.messages, []);
});

test('externalRows: /Volumes 아래 "."으로 시작하는 경로가 있는 숨은 마운트는 뺀다', () => {
  const rows = [row('/Volumes/.timemachine/abc/2026-12-07.backup'), row('/Volumes/.hidden'), row('/Volumes/Disk')];
  assert.deepEqual(externalRows(rows).map((r) => r.mount), ['/Volumes/Disk']);
});
