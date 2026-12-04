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
