# Disk Cleaner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude "Install as app"으로 설치하는 macOS 디스크 감시·정리 앱. 90/95% 알림, 동적 모니터링, 규칙 기반 정리 후보, 예외 폴더, 휴지통 이동을 만든다.

**Architecture:** `src/core/`는 파일·프로세스에 손대지 않는 순수 ES 모듈이고, Node 내장 테스트 러너로 검증한다. `src/platform/`은 Claude `desktop` API(fs, childProcess, shell.trashItem, notification, tray, dock)를 주입받는 얇은 어댑터다. 테스트에서는 가짜 객체를 넣는다. `src/ui/`가 화면을 그리고, `src/app.js`가 전체를 연결한다. esbuild로 `dist/index.html` 한 파일로 묶어 아티팩트로 게시한다.

**Tech Stack:** JavaScript(ESM), Node 24 `node --test`, esbuild 0.28.2(devDependency, 번들 전용), 프레임워크 없는 DOM, SVG 그래프.

**Spec:** `docs/superpowers/specs/2026-12-04-disk-cleaner-design.md`

## Global Constraints

- 삭제는 `shell.trashItem`만 쓴다. `fs.rm`, `rmdir`, `rm` 명령은 코드 어디에도 쓰지 않는다. 휴지통 비우기 기능도 만들지 않는다.
- 사용률 = `df -k /System/Volumes/Data`의 Capacity 열(정수 %).
- 알림 단계는 90과 95. 급증 = 1시간 안에 5 GiB 이상 증가.
- 확인 간격: 85% 미만 600000ms, 85% 이상 90% 미만 60000ms, 90% 이상 10000ms.
- du 측정: 마지막 측정 후 6시간이 지나면 앱 실행 시 측정. 증감 후보 = 14일 사이 1 GiB 이상 증가.
- 기록 보존: df 30일, du 60일.
- 저장 폴더: `~/.disk-cleaner/`, 파일은 `rules.json`, `exclusions.json`, `history.jsonl`, `state.json`.
- 잠긴 예외: `~/Library/Application Support/Claude/vm_bundles`, `~/.disk-cleaner`. 홈 폴더 밖 경로는 언제나 막는다.
- 통째로 옮길 수 없는 폴더(정보로만 표시): `~`, `~/Documents`, `~/Desktop`, `~/Downloads`, `~/Pictures`, `~/Movies`, `~/Music`, `~/Library`.
- 프로젝트 탐색: `projectRoots` 기본값 `["~/workspace"]`, 최대 깊이 4, `node_modules` 안쪽은 들어가지 않는다.
- 용량 표기: du의 KiB × 1024 = 바이트. 1 GiB 이상이면 `"7.9GB"`(소수 1자리), 미만이면 `"963MB"`(정수). 2의 거듭제곱 단위지만 표기는 GB/MB로 한다.
- 화면 문구는 한국어. 권한: `full-access`, `notifications`, `menu-bar`.
- APFS는 대소문자를 구분하지 않으므로 경로 비교는 소문자로 한다.
- 화면 작업은 frontend-design 스킬 지침을 따른다.

## Review Focus

1. **공백이 든 경로**(`Application Support`): du는 셸 문자열이 아니라 인자 배열로 실행한다. 공백 경로가 그대로 파싱되는지 테스트한다(Task 2, Task 7).
2. **대소문자만 다른 경로·끝의 `/`·`~` 표기**: `~/library/application support/claude/vm_bundles/`도 예외로 막혀야 한다(Task 3).
3. **예외 폴더를 가리키는 심볼릭 링크**: 후보 경로가 링크라도 `realpath`로 따라간 뒤 다시 대조해서 막는다(Task 8).
4. **du 부분 실패**: 읽을 수 없는 폴더가 있어 종료 코드가 1이어도, 정상 출력 줄은 사용한다(Task 7).
5. **손상되거나 없는 저장 파일**: `state.json`이 깨졌거나 `history.jsonl`에 깨진 줄이 있어도 기본값으로 시작하고 앱이 죽지 않는다(Task 6).

---

## File Structure

```
package.json, .gitignore
data/default-rules.json
src/core/format.js       용량 표기
src/core/parse.js        df / du 출력 파싱
src/core/paths.js        경로 정규화, 예외·보호 판정, 예외 목록 편집
src/core/rules.js        패턴 매칭, 후보 분류
src/core/growth.js       증감, 급증, 기록 정리
src/core/alerts.js       알림 상태 머신, 확인 간격, du 측정 시점
src/platform/store.js    ~/.disk-cleaner 읽기·쓰기
src/platform/scanner.js  df·du 실행, 측정 대상 확장, 프로젝트 탐색
src/platform/cleaner.js  재검사 후 휴지통 이동
src/ui/view-model.js     화면 상태 계산 (테스트 대상)
src/ui/render.js         DOM 렌더링, 그래프
src/ui/icon.js           앱·메뉴바 아이콘 그리기
src/app.js               연결, 루프, 권한, 설치 버튼
src/index.template.html  매니페스트 태그, 스타일
scripts/build.mjs        dist/index.html 생성
test/*.test.js
```

---

### Task 1: 프로젝트 준비 + 용량 표기

**Files:**
- Create: `package.json`, `.gitignore`, `src/core/format.js`, `test/format.test.js`

**Interfaces:**
- Produces: `formatBytes(bytes: number) -> string`, `GiB = 1024 ** 3`

- [ ] **Step 1:** `git init`. `.gitignore`에 `node_modules/`, `dist/`, `.superpowers/`를 넣는다. `package.json`은 `{"name":"disk-cleaner","private":true,"type":"module","scripts":{"test":"node --test test/","build":"node scripts/build.mjs"}}`로 만든다.
- [ ] **Step 2: 실패하는 테스트 작성** `test/format.test.js`

```js
import { test } from 'node:test'; import assert from 'node:assert/strict';
import { formatBytes, GiB } from '../src/core/format.js';
test('GiB 이상은 소수 1자리 GB', () => { assert.equal(formatBytes(7.9 * GiB), '7.9GB'); assert.equal(formatBytes(GiB), '1.0GB'); });
test('GiB 미만은 정수 MB', () => { assert.equal(formatBytes(963 * 1024 ** 2), '963MB'); assert.equal(formatBytes(0), '0MB'); });
```

- [ ] **Step 3:** `npm test` → FAIL(모듈 없음)
- [ ] **Step 4:** `src/core/format.js`에 `formatBytes`와 `GiB`를 구현한다.
- [ ] **Step 5:** `npm test` → PASS
- [ ] **Step 6: 커밋** (설계 문서와 이 계획도 함께)

```bash
git add -A && git commit -m "chore: 프로젝트 초기화, 용량 표기"
```

---

### Task 2: df / du 파싱

**Files:** Create `src/core/parse.js`, `test/parse.test.js`

**Interfaces:**
- Produces:
  - `parseDf(stdout: string) -> { totalBytes, usedBytes, availBytes, percent }` (모두 number, percent는 Capacity 열 정수)
  - `parseDu(stdout: string) -> Array<{ path: string, bytes: number }>` (`"<KiB>\t<path>"` 줄, 형식이 맞지 않는 줄은 버림)

- [ ] **Step 1: 실패하는 테스트**: 이 Mac에서 실제로 나온 출력을 그대로 쓴다.

```js
const DF = `Filesystem   1024-blocks      Used Available Capacity iused     ifree %iused  Mounted on
/dev/disk3s1   239331776 154480148  52982472    75% 2104623 529824720    0%   /System/Volumes/Data`;
test('parseDf', () => assert.deepEqual(parseDf(DF), { totalBytes: 239331776*1024, usedBytes: 154480148*1024, availBytes: 52982472*1024, percent: 75 }));
test('parseDu: 공백 경로, 오류 줄 무시', () => assert.deepEqual(
  parseDu('696648\t/Users/u/Library/Application Support/Notion\ndu: /x: No such file or directory\n'),
  [{ path: '/Users/u/Library/Application Support/Notion', bytes: 696648*1024 }]));
test('parseDf: 데이터 줄이 없으면 throw', () => assert.throws(() => parseDf('Filesystem ...')));
```

- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** 구현한다. df는 마지막 데이터 줄을 공백으로 나누고 `%`가 붙은 첫 열을 Capacity로 쓴다. du는 첫 탭에서 한 번만 나눈다.
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** `git commit -am "feat: df/du 출력 파싱"` (새 파일은 `git add` 먼저)

---

### Task 3: 경로와 예외 판정

**Files:** Create `src/core/paths.js`, `test/paths.test.js`

**Interfaces:**
- Produces:
  - `normalizePath(p: string, home: string) -> string`: `~` 확장, 끝의 `/` 제거, 소문자 비교용 아님(원래 대소문자 유지)
  - `isUnder(child: string, parent: string) -> boolean`: 같거나 하위이면 true. 대소문자 무시, 경계는 `/` 단위
  - `lockedExclusions(home) -> string[]`, `userContentDirs(home) -> string[]` (Global Constraints의 값)
  - `checkProtection(path, { exclusions: string[], home }) -> { blocked: boolean, reason: 'outside-home'|'excluded'|'contains-excluded'|'user-content'|null }`. 판정 순서: 홈 밖 → 예외의 하위 → 예외를 하위에 품음 → 사용자 콘텐츠 폴더와 정확히 같음. 잠긴 예외는 항상 함께 검사한다.
  - `addExclusion(list: string[], path, home) -> string[]` (정규화, 중복 제거), `removeExclusion(list, path, home) -> string[]` (잠긴 항목은 제거되지 않음)

- [ ] **Step 1: 실패하는 테스트** (`home = '/Users/u'`)
  - `checkProtection('/Users/u/.npm/_cacache', {exclusions: [], home}).blocked === false`
  - `checkProtection('~/library/application support/claude/vm_bundles/', …)` → `{blocked:true, reason:'excluded'}`
  - `checkProtection('/Users/u/Library/Application Support/Claude', …)` → `reason:'contains-excluded'`
  - `checkProtection('/Users/u/Documents', …)` → `reason:'user-content'`. 하지만 `/Users/u/Documents/old.zip`은 `blocked:false`
  - `checkProtection('/opt/x', …)` → `reason:'outside-home'`. `checkProtection('/Users/u', …)` → `blocked:true`
  - 예외 `~/a/b`는 `/Users/u/a/bc`를 막지 않는다
  - `removeExclusion(lockedExclusions(home), '~/.disk-cleaner', home)`는 그대로 유지된다
- [ ] **Step 2:** `npm test` → FAIL
- [ ] **Step 3:** `src/core/paths.js`를 구현한다.
- [ ] **Step 4:** `npm test` → PASS
- [ ] **Step 5:** 커밋 `feat: 경로 정규화와 예외 판정`

---

### Task 4: 규칙과 후보 분류

**Files:** Create `data/default-rules.json`, `src/core/rules.js`, `test/rules.test.js`

**Interfaces:**
- Consumes: `checkProtection`, `isUnder`, `normalizePath` (Task 3)
- Produces:
  - 규칙 JSON 형식: `{ "version": 1, "projectRoots": ["~/workspace"], "rules": [{ "pattern": string, "tier": "safe"|"review", "label": string, "requiresSibling"?: string }] }`
  - `matchPattern(pattern, path, home) -> boolean`: `~` 확장. `*`는 경로 한 단계(`/`를 넘지 않음)이고 이름 안의 부분 일치도 된다(`*.ShipIt`). `**/name`은 어느 깊이든 마지막 이름이 `name`인 경우. 대소문자 무시.
  - `type Candidate = { path, bytes, tier: 'safe'|'review'|'growth'|'info', label, checked: boolean, locked: boolean, reason: string|null, growthBytes?: number }`
  - `classify({ entries: {path,bytes,siblings?:string[]}[], growth: {path,bytes,growthBytes}[], rules, exclusions, home }) -> { recommended: Candidate[], review: Candidate[] }`
    - 규칙 매칭: 첫 번째로 맞는 규칙을 쓴다. `requiresSibling`이 있으면 `siblings`에 그 이름이 있어야 맞다.
    - `checkProtection` 사유가 `excluded`이거나 `outside-home`이면 → 목록에서 뺀다.
    - `contains-excluded` → review에 `locked:true, checked:false, reason:'예외 폴더 포함'`
    - `user-content` → review에 `tier:'info', locked:true, checked:false`
    - safe → recommended, `checked:true`. review/growth → review, `checked:false`
    - 같은 경로가 규칙에도 맞고 growth에도 있으면 규칙 쪽으로 넣고 `growthBytes`를 붙인다.
    - `bytes === 0`은 뺀다. 각 목록은 bytes 내림차순.
- `data/default-rules.json`: 설계 문서 6절 "기본 규칙 초안"의 ①과 ② 그대로. `**/target`에는 `requiresSibling: "Cargo.toml"`. 이름이 명시된 safe 캐시 규칙은 일반 규칙보다 앞에 둔다(첫 매칭 우선). `~/Library/Caches/*`(②, 맨 뒤)는 `com.apple.*`를 제외해야 하므로 `"exclude": ["com.apple.*"]` 필드를 지원한다(`matchPattern` 뒤에 마지막 이름으로 검사).

- [ ] **Step 1: 실패하는 테스트**
  - `matchPattern('~/Library/Caches/*.ShipIt', '/Users/u/Library/Caches/com.google.antigravity-ide.ShipIt', home) === true`
  - `matchPattern('**/target', '/Users/u/workspace/a/b/target', home) === true`, `'/Users/u/workspace/a/targets'` → false
  - `classify`에 기본 규칙을 넣고 `~/.npm/_cacache` → recommended, checked
  - `target`에 siblings `['Cargo.toml']`이 없으면 → 아무 목록에도 없음
  - growth의 `~/.hermes` → review, `tier:'growth'`, unchecked
  - growth의 `~/Library/Application Support/Claude` → review, locked, reason `'예외 폴더 포함'`
  - growth의 `~/Documents` → `tier:'info'`, locked
  - 사용자 예외 `~/.hermes`를 추가하면 → 어느 목록에도 없음
  - `~/Library/Caches/com.apple.helpd` → 어느 목록에도 없음
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 → **Step 4:** PASS 확인
- [ ] **Step 5:** 커밋 `feat: 정리 규칙과 후보 분류`

---

### Task 5: 증감·급증·알림·간격

**Files:** Create `src/core/growth.js`, `src/core/alerts.js`, `test/growth.test.js`, `test/alerts.test.js`

**Interfaces:**
- Consumes: `isUnder` (Task 3), `GiB` (Task 1)
- Produces:
  - 기록 형식: `{ t: number(ms), kind: 'df', usedBytes, percent }` | `{ t, kind: 'du', entries: {path,bytes}[] }`
  - `findGrowth(records, now, { windowMs = 14*86400e3, minBytes = GiB } = {}) -> {path, bytes, growthBytes}[]`: 가장 최근 du 스냅샷과, `now - windowMs` 이전 가운데 가장 늦은 스냅샷을 비교한다. 예전 스냅샷이 없으면 []. 결과 안에서 다른 결과의 상위 경로이면 뺀다(가장 깊은 단위만).
  - `detectSpike(records, now, { windowMs = 3600e3, minBytes = 5*GiB } = {}) -> { spiking: boolean, deltaBytes: number }`: 창 안 df 기록의 최솟값 대비 최신 값
  - `pruneHistory(records, now) -> records` (df 30일, du 60일)
  - `type AlertState = { notifiedLevel: 0|90|95, spikeActive: boolean }`, `initialAlertState()`
  - `evaluateAlerts(state, { percent, availBytes, spike }, { isLaunch }) -> { state, messages: string[] }`
  - `nextIntervalMs(percent) -> number`, `isDuScanDue(lastDuAt: number|null, now) -> boolean` (6시간)
- 알림 문구(고정):
  - 90: `디스크 사용률 ${p}% — 90%를 넘었습니다. 여유 ${formatBytes(avail)}. 앱에서 정리할 수 있습니다.`
  - 95: `디스크 사용률 ${p}% — 95%를 넘었습니다. 여유 ${formatBytes(avail)}. 지금 정리가 필요합니다.`
  - 급증: `최근 1시간 동안 디스크 사용량이 ${formatBytes(delta)} 늘었습니다.`

- [ ] **Step 1: 실패하는 테스트**
  - `evaluateAlerts(initial, {percent:92,…}, {isLaunch:true})` → 90 메시지 1개, `notifiedLevel:90`
  - 그 상태에서 `{percent:93}, {isLaunch:false}` → 메시지 0개
  - `{percent:95}` 실행 중 → 95 메시지 1개. 다시 `{percent:96}` → 0개
  - `notifiedLevel:95`인 상태에서 `isLaunch:true, percent:96` → 95 메시지 1개(실행 시에는 다시 알림)
  - `{percent:89}` → `notifiedLevel:0`, 메시지 없음. 다음에 `{percent:90}` → 90 메시지
  - 급증: `spike.spiking` true → 1개. 계속 true → 0개. false가 됐다가 다시 true → 1개
  - `nextIntervalMs(84)=600000`, `(85)=60000`, `(90)=10000`
  - `findGrowth`: 15일 전 `~/.hermes` 4GiB, 오늘 7.9GiB → `growthBytes` 3.9GiB. `~/Library`와 `~/Library/Caches/x`가 둘 다 늘었으면 `~/Library/Caches/x`만 남는다. 0.5GiB 증가는 제외
  - `detectSpike`: 40분 전 used 100GiB, 지금 106GiB → `spiking:true`
  - `pruneHistory`: 31일 된 df는 삭제, 31일 된 du는 유지
- [ ] **Step 2:** FAIL 확인 → **Step 3:** 구현 → **Step 4:** PASS 확인
- [ ] **Step 5:** 커밋 `feat: 증감·급증 계산과 알림 규칙`

---

### Task 6: 저장소 (`~/.disk-cleaner`)

**Files:** Create `src/platform/store.js`, `test/store.test.js`, `test/fakes.js`

**Interfaces:**
- Consumes: desktop `fs`의 부분집합 `{ readFile(p,'utf8'), writeFile(p,data,'utf8'), appendFile, mkdir(p,{recursive}), exists }`, `lockedExclusions` (Task 3), `pruneHistory` (Task 5)
- Produces: `createStore({ fs, home, defaultRules }) -> { loadRules(), loadExclusions(), saveExclusions(list), loadHistory(), appendRecord(rec), compactHistory(now), loadState(), saveState(state) }` (모두 Promise)
  - 처음 실행 시 폴더를 만들고 `rules.json`에 기본 규칙을 쓴다.
  - `loadExclusions`는 언제나 잠긴 예외를 합쳐서 돌려준다. `saveExclusions`는 잠긴 예외를 빼고 저장한다.
  - 파싱에 실패하면 기본값을 쓰고 `console.warn`만 한다. `history.jsonl`은 깨진 줄만 건너뛴다.
- `test/fakes.js`: 메모리 기반 `createFakeFs(initial: Record<string,string>)`, `createFakeExec(responses)`, `createFakeShell()`. 이후 Task 7·8이 재사용한다.

- [ ] **Step 1: 실패하는 테스트**: 빈 fs에서 `loadRules()` → 기본 규칙 반환 + 파일 생성. `state.json`이 `'{bad'`이면 `loadState()` → `initialAlertState()`. history 두 줄 중 한 줄이 깨졌으면 1개 반환. `saveExclusions([...locked, '~/x'])` 후 파일에는 `'/Users/u/x'`만 있다.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat: 로컬 저장소`

---

### Task 7: 스캐너 (df·du 실행)

**Files:** Create `src/platform/scanner.js`, `test/scanner.test.js`

**Interfaces:**
- Consumes: `parseDf`, `parseDu` (Task 2), `normalizePath` (Task 3), fakes (Task 6)
- Produces:
  - `runCommand(childProcess, cmd: string, args: string[], { timeoutMs }) -> Promise<{ stdout, stderr, code }>`: `childProcess.spawn(cmd, args)`를 쓴다(셸 없음). 타임아웃이 지나면 `kill()`하고 그때까지의 출력을 돌려준다.
  - `createScanner({ childProcess, fs, home }) -> { readUsage(): Promise<ReturnType<parseDf>>, measure(rules): Promise<{ entries: {path,bytes,siblings?}[] }> }`
    - `readUsage`: `df -k /System/Volumes/Data`
    - `measure`: 측정 대상 = `~`, `~/Library/Application Support`, `~/Library/Caches`의 `readdir` 항목 가운데 폴더(심볼릭 링크 제외). 여기에 규칙 패턴 중 `*`가 없는 고정 경로를 더하고(`exists`인 것만), `projectRoots` 아래 깊이 4까지에서 이름이 `target`·`node_modules`·`.venv`인 폴더를 더한다. `target`에는 부모의 항목 이름을 `siblings`로 붙인다.
    - du는 `du -sk <paths…>`를 경로 20개씩 묶어 최대 2개 동시에 실행한다. 묶음당 타임아웃은 120000ms. 종료 코드가 0이 아니어도 stdout은 파싱한다.
- [ ] **Step 1: 실패하는 테스트**: fake exec가 `du` 호출의 인자 배열을 기록한다. `Application Support` 하위 경로가 인자 하나로 전달되는지 확인한다. code 1 + 부분 출력 → 정상 줄을 반환한다. `projectRoots` 아래 깊이 5의 `target`은 찾지 않는다. `node_modules/x/node_modules`는 찾지 않는다.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat: df/du 스캐너`

---

### Task 8: 휴지통 이동 (재검사)

**Files:** Create `src/platform/cleaner.js`, `test/cleaner.test.js`

**Interfaces:**
- Consumes: `checkProtection` (Task 3), desktop `shell.trashItem`, `fs.realpath`
- Produces: `trashSelected(candidates: Candidate[], { shell, fs, exclusions, home }) -> Promise<{ moved: {path,bytes}[], failed: {path, reason: string}[] }>`
  - `checked && !locked`인 항목만 처리한다.
  - 각 항목마다 원래 경로와 `realpath` 결과 **둘 다** `checkProtection`으로 검사한다. 막히면 `failed`에 넣고 사유는 `'예외 폴더'`/`'예외 폴더 포함'`/`'홈 폴더 밖'`/`'사용자 폴더'`로 한다.
  - `trashItem`이 실패하면 `failed`에 오류 메시지를 넣고 다음 항목으로 계속한다. 한 번에 하나씩 순서대로 처리한다.
- [ ] **Step 1: 실패하는 테스트**
  - 체크된 안전 항목 2개 → fake shell에 2번 호출, `moved` 2개
  - `checked:false` 항목 → 호출 없음
  - `~/link` → realpath가 `vm_bundles`를 가리키면 → 호출 없음, `failed` 사유 `'예외 폴더'`
  - `locked:true`(info) 항목은 `checked:true`로 조작돼 들어와도 호출 없음
  - 첫 번째 trashItem이 reject돼도 두 번째는 처리된다
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** 커밋 `feat: 재검사 후 휴지통 이동`

---

### Task 9: 화면 상태와 렌더링

**Files:** Create `src/ui/view-model.js`, `src/ui/render.js`, `src/ui/icon.js`, `test/view-model.test.js`

**Interfaces:**
- Consumes: `formatBytes`, `Candidate`, 기록 형식 (Task 5)
- Produces:
  - `buildViewModel({ usage, history, candidates: {recommended, review}, selection: Set<string>, exclusions, lastResult }) -> ViewModel`
    - `header: { percentText:'94%', freeText:'여유 13.0GB', level: 'ok'|'warn'|'danger' }` (90 이상 warn, 95 이상 danger)
    - `chart: { points: {t, percent}[] }` (최근 24시간 df 기록, 최대 288개로 균등 샘플링)
    - `buttonLabel`: 선택이 있으면 `` `${n}개 · ${formatBytes(sum)} 휴지통으로` ``, 없으면 `'선택한 항목 없음'`(비활성)
    - `trayTitle: '94%'`, `trayMenu`: 사용률·여유 / `정리 가능 ${formatBytes(safe 합계)}` / 가장 많이 커진 폴더 한 줄 / `앱 열기`
    - `resultText`: 옮긴 개수와 용량, 실패 목록, `'휴지통을 비워야 공간이 생깁니다.'`
  - `render(root: HTMLElement, vm, handlers: { onToggle(path), onTrash(), onAddExclusion(path), onRemoveExclusion(path), onReveal(path), onRescan() })`: 설계 문서 5.1의 A안 배치. 그래프는 SVG로 그리고 90/95% 기준선을 넣는다. 예외 관리는 화면 아래 접히는 영역에 경로 입력 + 목록 + 잠긴 항목 🔒 표시로 만든다. 외부 값은 `textContent`로만 넣는다.
  - `drawAppIcon() -> string`(256px PNG data URL), `drawTrayIcon() -> string`(검정/투명 템플릿)
- [ ] **Step 1: 실패하는 테스트**(view-model만): 선택 3개, 합계 4.1GiB → `'3개 · 4.1GB 휴지통으로'`. 선택 0개 → `'선택한 항목 없음'`. percent 95 → level `'danger'`. 기록 500개 → points ≤ 288.
- [ ] **Step 2–4:** FAIL → 구현 → PASS
- [ ] **Step 5:** frontend-design 스킬을 읽고 `render.js` 스타일을 다듬는다(밝은/어두운 모드).
- [ ] **Step 6:** 커밋 `feat: 화면 상태와 렌더링`

---

### Task 10: 앱 연결, 빌드, 게시

**Files:** Create `src/app.js`, `src/index.template.html`, `scripts/build.mjs`, `test/build.test.js`. Modify `package.json`(devDependency `esbuild@0.28.2`)

**Interfaces:**
- Consumes: 앞의 모든 모듈
- Produces: `dist/index.html`

`src/app.js` 흐름:
1. `const desktop = await claude.use('desktop')`. `desktop?.fs`가 없으면 설치·열기 버튼만 보여 준다(`install.state()`: available이면 "앱으로 설치", installed면 "앱 열기", 그 밖에는 안내 한 줄).
2. 아이콘(`app.dock.setIcon`)과 창 옵션(`titleBarStyle:'hiddenInset', width:520, height:760`)을 한 번 설정한다.
3. `permissions.state()`에서 하나라도 `prompt`이면 "권한 허용" 버튼을 보여 주고, 클릭하면 `permissions.request()`를 호출한다. `denied`이면 `permissions.manage()` 버튼과, 할 수 없는 기능을 적은 문구를 보여 준다.
4. 시작: store 로드 → `readUsage` → df 기록 추가 → `evaluateAlerts(…,{isLaunch:true})` → 메시지 `notification.show` → `isDuScanDue`이면 measure → 기록 추가 → classify → render. `tray.set`, `app.dock.setBadge`(90 이상이면 `'94%'`, 아니면 `''`).
5. 루프: `setTimeout(tick, nextIntervalMs(percent))`. tick마다 df 측정, 기록 추가, `evaluateAlerts({isLaunch:false})`, 그래프·트레이 갱신. du는 "다시 스캔" 버튼을 누르거나 `isDuScanDue`일 때만 돈다. 하루 한 번 `compactHistory`.
6. 휴지통 버튼 → `trashSelected` → 결과 표시 → 다시 측정.

`scripts/build.mjs`: esbuild로 `src/app.js`를 `format:'iife'`, `bundle:true`로 묶고, 템플릿의 `<!--APP-->` 자리에 `<script>`로 넣어 `dist/index.html`에 쓴다. 템플릿에는 `<title>Disk Cleaner</title>`과 `<script type="application/json" id="claude-artifacts-manifest">{"permissions":["full-access","notifications","menu-bar"]}</script>`가 들어간다.

- [ ] **Step 1: 실패하는 테스트** `test/build.test.js`: `npm run build`를 실행한 뒤 `dist/index.html`이 `<!DOCTYPE html>`로 시작하고, 매니페스트 JSON의 permissions가 정확히 위 세 개이고, `import ` 구문과 `fs.rm(`·`.rmdir(` 문자열이 없는지 확인한다.
- [ ] **Step 2:** `npm i -D esbuild@0.28.2` 후 `npm test` → FAIL
- [ ] **Step 3:** `app.js`, 템플릿, `build.mjs`를 구현한다.
- [ ] **Step 4:** `npm test` → 전체 PASS
- [ ] **Step 5:** 커밋 `feat: 앱 연결과 빌드`
- [ ] **Step 6: 게시**: `mcp__claude-artifacts__guide`(topic `pages`)를 읽고 → `publish_files`로 `dist/index.html`을 `index.html`로 게시(title `Disk Cleaner`, icon `disk`) → `declare_capabilities`로 `{desktop:{}}`를 선언한다.
- [ ] **Step 7: 수동 확인 (사용자와 함께)**: Claude 앱에서 "Install as app" → 권한 3개 허용 → 확인할 것: 메뉴바 `NN%`, 그래프 갱신, 후보 목록(`~/.npm/_cacache` 등이 체크됨), 예외 추가 후 목록에서 사라짐, `vm_bundles`가 보이지 않음. 휴지통 이동은 **사용자가 고른 작은 항목 하나**로만 시험한다. 실행 시 알림은 `state.json`을 지우고 다시 열어서 확인한다(지금 75%라 90% 알림은 단위 테스트로 대신 검증).
