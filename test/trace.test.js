import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrace } from '../src/platform/trace.js';
import { createFakeFs } from './fakes.js';

test('createTrace: 한 줄씩 순서대로 덧붙이고, 쓰기에 실패해도 던지지 않는다', async () => {
  const fs = createFakeFs({});
  let t = Date.UTC(2026, 11, 7, 10, 0, 0, 5);
  const trace = createTrace({ fs, file: '/h/.x/trace.log', now: () => t });
  trace('tray', { action: 'popover' });
  t += 120;
  trace('blur');
  await trace.flush();
  assert.equal(fs.files['/h/.x/trace.log'],
    '2026-12-07T10:00:00.005Z +0ms tray {"action":"popover"}\n2026-12-07T10:00:00.125Z +120ms blur\n');

  const broken = createTrace({ fs: { appendFile: async () => { throw new Error('EACCES'); } }, file: '/x', now: () => 0 });
  broken('a');
  await broken.flush(); // 던지지 않음
});
