import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDf, parseDu } from '../src/core/parse.js';

const DF = `Filesystem   1024-blocks      Used Available Capacity iused     ifree %iused  Mounted on
/dev/disk3s1   239331776 154480148  52982472    75% 2104623 529824720    0%   /System/Volumes/Data`;

test('parseDf', () => assert.deepEqual(parseDf(DF), { totalBytes: 239331776*1024, usedBytes: 154480148*1024, availBytes: 52982472*1024, percent: 75 }));
test('parseDu: 공백 경로, 오류 줄 무시', () => assert.deepEqual(
  parseDu('696648\t/Users/u/Library/Application Support/Notion\ndu: /x: No such file or directory\n'),
  [{ path: '/Users/u/Library/Application Support/Notion', bytes: 696648*1024 }]));
test('parseDf: 데이터 줄이 없으면 throw', () => assert.throws(() => parseDf('Filesystem ...')));

import { parseDfAll, parseDiskutilInfo } from '../src/core/parse.js';

const DF_ALL = `Filesystem     1024-blocks      Used Available Capacity  Mounted on
/dev/disk3s3s1   239331776  13624276  46325956    23%    /
/dev/disk3s1     239331776 164282096  46325956    79%    /System/Volumes/Data
/dev/disk5s1     976726144     13568 976712576     1%    /Volumes/HDD_1T
/dev/disk6s1        1000       500       500    50%    /Volumes/My  Disk 2
map auto_home            0         0         0   100%    /System/Volumes/Data/home
garbage line
`;

test('parseDfAll: 모든 줄, 공백 있는 마운트·장치 이름 유지, 깨진 줄 무시', () => {
  const rows = parseDfAll(DF_ALL);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[1], { device: '/dev/disk3s1', mount: '/System/Volumes/Data', totalBytes: 239331776 * 1024, usedBytes: 164282096 * 1024, availBytes: 46325956 * 1024, percent: 79 });
  assert.equal(rows[3].mount, '/Volumes/My  Disk 2');
  assert.equal(rows[4].device, 'map auto_home');
});

test('parseDfAll: 헤더만 있으면 빈 배열', () => assert.deepEqual(parseDfAll('Filesystem 1024-blocks Used\n'), []));

const PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>APFSPhysicalStores</key>
	<array><dict><key>APFSPhysicalStore</key><string>disk0s2</string></dict></array>
	<key>BusProtocol</key>
	<string>USB</string>
	<key>DeviceIdentifier</key>
	<string>disk5s1</string>
	<key>Internal</key>
	<false/>
	<key>VolumeName</key>
	<string>Tom &amp; Jerry &lt;1&gt;</string>
	<key>VolumeUUID</key>
	<string>5D9ECC06-E6D0-34F2-81C3-F1E5A18914F3</string>
</dict>
</plist>`;

test('parseDiskutilInfo: 필요한 키와 XML 엔티티', () => {
  assert.deepEqual(parseDiskutilInfo(PLIST), {
    busProtocol: 'USB', deviceIdentifier: 'disk5s1', volumeName: 'Tom & Jerry <1>', volumeUUID: '5D9ECC06-E6D0-34F2-81C3-F1E5A18914F3',
  });
});

test('parseDiskutilInfo: 없는 키는 null, 빈 입력도 throw 하지 않는다', () => {
  assert.deepEqual(parseDiskutilInfo('<plist><dict><key>VolumeName</key><string></string></dict></plist>'),
    { busProtocol: null, deviceIdentifier: null, volumeName: null, volumeUUID: null });
  assert.deepEqual(parseDiskutilInfo(''), { busProtocol: null, deviceIdentifier: null, volumeName: null, volumeUUID: null });
});
