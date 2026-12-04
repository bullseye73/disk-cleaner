import { test } from 'node:test'; import assert from 'node:assert/strict';
import { formatBytes, GiB } from '../src/core/format.js';
test('GiB 이상은 소수 1자리 GB', () => { assert.equal(formatBytes(7.9 * GiB), '7.9GB'); assert.equal(formatBytes(GiB), '1.0GB'); });
test('GiB 미만은 정수 MB', () => { assert.equal(formatBytes(963 * 1024 ** 2), '963MB'); assert.equal(formatBytes(0), '0MB'); });
test('MB로 반올림하면 1024MB가 되는 값은 GB로 표기', () => { assert.equal(formatBytes(1023.6 * 1024 ** 2), '1.0GB'); });
