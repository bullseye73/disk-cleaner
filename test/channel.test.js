import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelInfo } from '../src/channel.js';

test('channelInfo: 본 앱과 검증용 사본은 이름·데이터 폴더·버전 표시가 다르다', () => {
  assert.deepEqual(channelInfo('release'), { channel: 'release', title: 'Disk Cleaner', dataDir: '.disk-cleaner', versionSuffix: '' });
  assert.deepEqual(channelInfo('test'), { channel: 'test', title: 'Disk Cleaner 테스트', dataDir: '.disk-cleaner-test', versionSuffix: ' 테스트' });
  assert.equal(channelInfo(undefined).channel, 'release');
  assert.equal(channelInfo('이상한값').channel, 'release');
});
