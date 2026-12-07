# Disk Cleaner

macOS 디스크 사용량을 감시하다가 90%와 95%를 넘으면 알리고, 지워도 되는 파일을 골라 **휴지통으로** 옮겨 주는 앱입니다. 휴지통 비우기는 직접 합니다.

Claude 데스크톱 앱의 아티팩트(`desktop` capability)로 동작합니다. Claude에서 "Install as app"으로 설치하면 Dock, 메뉴 막대, 알림을 쓰는 앱이 됩니다.

## 기능
- 주 디스크와 USB로 연결한 디스크 감시(네트워크 볼륨은 제외), 디스크마다 사용률 도넛
- 24시간 사용률 그래프, 사용량 급증 알림, 메뉴 막대에 가장 높은 사용률
- 폴더 크기 트리맵: 블록을 눌러 고르고, 한 번 더 눌러 폴더 안으로
- 정리 후보: 추천 정리(다시 만들어지는 캐시 등)와 확인 필요, 예외 폴더, 최소 크기 기준
- 삭제하지 않고 휴지통으로만 옮김

## 요구 사항
- macOS
- Claude 데스크톱 앱(아티팩트를 앱으로 설치할 수 있는 계정)
- 권한: 전체 접근(df, du 실행과 휴지통 이동), 알림, 메뉴 막대, overlay(팝오버를 아이콘 아래에 띄울 포인터 위치)

## 설치
1. [Releases](../../releases)에서 `disk-cleaner-v<버전>.zip`을 받아 풀고, 같이 올라온 `.sha256`으로 확인합니다.
   ```bash
   shasum -a 256 -c disk-cleaner-v1.2.2.zip.sha256
   ```
2. Claude에서 `index.html`을 아티팩트로 게시하고 `desktop` capability를 선언합니다. 페이지 안의 매니페스트가 권한(`full-access`, `notifications`, `menu-bar`, `overlay`)을 밝힙니다.
3. 아티팩트 메뉴에서 **Install as app**을 누르고, 처음 실행할 때 권한을 허용합니다.

같은 아티팩트에 새 버전을 게시하면 설치한 앱이 자동으로 업데이트됩니다.

## 개발
```bash
npm install
npm test          # 단위 테스트(node --test)
npm run build     # dist/index.html 한 파일로 빌드
npm run package   # release/disk-cleaner-v<버전>.zip 과 .sha256
```

- `src/core`: 순수 로직(규칙, 경로, 알림, 크기 트리)
- `src/platform`: 명령 실행(df, du, find, diskutil), 저장소(`~/.disk-cleaner`), 휴지통 이동
- `src/app`: 감시 루프와 시작 흐름
- `src/ui`: 화면(view-model, 도넛, 트리맵, 스타일)
- `data/default-rules.json`: 정리 후보 규칙

## 버전
배포할 때마다 버전을 올립니다. `src/version.js`, `package.json`, `CHANGELOG.md`, git 태그(`v<버전>`)를 같이 맞춥니다. `npm run package`는 이 셋이 맞지 않으면 멈춥니다.
