# 설치와 실행

스킬만 쓸 때 다운로드할 프로그램은 없다. 아래 명령은 이 플러그인 폴더 기준이며 Node.js 20 이상을 쓴다. 게임에서 실행할 때는 스크립트의 절대 경로를 인용하면 입력과 출력은 게임 폴더 기준이 된다. 설치 위치와 별개로 결과는 쓰기 가능한 새 폴더에 남긴다.

## 첫 사용

운영 중인 프로젝트에는 [승인 이력](PROFILE.md), [보호 파일 대조](BASELINE.md), [세션별 동일 조건 검사](REPLAY.md)를 필요에 따라 적용한다. 사람의 평가를 받을 때는 [오프라인 평가표](FEEDBACK.md)를 사용한다. 기초 탐색만으로 프로젝트에 파일을 만들지 않는다.

디자인 작업에 따라 [여러 조건에서 시안 비교](DIRECTIONS.md), [문구·장식의 반복 위치 확인](INVENTORY.md), [수정 요청별 일괄 검사](BATCH.md)를 고른다. PNG 검사는 Node.js만 필요하며 웹에서 실제 조작과 표시 상태를 확인할 때 Playwright를 쓴다.

```sh
node scripts/dm.mjs doctor
node scripts/dm.mjs setup playwright
node scripts/dm.mjs setup blender
```

위 세 명령은 설치하지 않는다. `ready`는 파일 상태다. 아래에서 **해당 작업에 필요한 한쪽만** 사용자가 동의했을 때 설치하고 실제 연결을 확인한다. `--yes`는 확인을 대신하는 옵션이므로 사용자 동의를 받은 경우에만 쓴다.

계획에 `blocked: true`가 있으면 경로나 손상 문제부터 확인한다. 이때 `requiresConsent: false`는 실행할 설치가 없다는 뜻이다. `update`의 `otherCaches`(미설치 시 `state.otherCaches`)에는 다른 설치 후보의 폴더 이름만 표시한다. 실제 사용 중인 버전은 연결 결과로 확인한다.

| 목적 | 승인한 설치 | 연결 확인 |
|---|---|---|
| 로컬 게임 캡처 | `node scripts/dm.mjs setup playwright --yes` | `node scripts/dm.mjs probe playwright` |
| 새 Blender 장면 편집 | `node scripts/dm.mjs setup blender --yes` | `node scripts/dm.mjs probe blender` |

`DESIGN_MASTER_HOME` 기본값은 홈 폴더의 `.design-master`다. 공개 쓰기 권한이 없는 개인 전용 위치를 쓴다. 경로를 변경할 때는 절대 경로로 지정한다. 게임 저장소에 캐시를 놓지 않는다.

- Playwright는 [Microsoft의 MCP 패키지](https://github.com/microsoft/playwright-mcp)를 플러그인 안의 [잠금 파일](../integrations/playwright/package-lock.json)로 고정한다. npm이 포함된 Node.js 환경에서 임시 폴더에 `npm ci --ignore-scripts`를 실행한다. 설치된 Chrome, Edge 또는 `DM_BROWSER`가 가리키는 신뢰하는 Chromium 계열 실행 파일을 사용한다. 브라우저가 없으면 [Playwright Chromium](https://playwright.dev/docs/browsers)을 준비한다. 이때 브라우저 바이너리는 Playwright의 별도 캐시에 저장될 수 있다. 직접 지정한 경로가 잘못됐으면 먼저 경로를 고친다.
- Blender 앱(5.1 이상)이 없을 때 `node scripts/dm.mjs install-app blender`가 실행할 명령을 보여 준다. 별도 동의 후 `--yes`를 붙이면 Windows winget 또는 Apple Silicon macOS Homebrew로 앱 설치를 요청한다. 시스템 설치 권한과 패키지 관리자가 없다면 [공식 다운로드](https://www.blender.org/download/)를 이용한다. Git, 내장 Python·pip 필요. [공식 서버, 임시 애드온 및 권한 안내](BLENDER-MCP.md)를 확인한다.
- `update <대상>`은 현재 플러그인에서 지정한 버전으로의 전환 계획을 보여 준다. `--yes`를 붙여도 설치된 동일 버전은 다시 받지 않는다. 이전 버전의 설치를 삭제하지 않는다. 설치 도중 중단하면 남은 임시 폴더를 정상 버전으로 인식하지 않는다. 충돌 시 사용자 파일을 보존하고 새 빈 캐시 경로로 테스트한다. 시스템 앱 설치 실패 및 제3자 캐시 변경은 자동 롤백 대상이 아니다.

## 두 MCP를 연결하는 방식

Codex는 `.mcp.json`에서 `design-master-blender`와 `design-master-playwright`를 읽는다. [실행기](../scripts/launch-mcp.mjs)는 기존 설치를 확인해 표준 입출력으로 연결한다. 설치 파일이 없으면 해당 서버만 연결되지 않는다. 위 절차에 따라 준비한 뒤 새 세션에서 확인한다.

Antigravity 전용 묶음에는 `mcp_config.json`을 포함한다. [배포 안내](PACKAGING.md)에서 호스트에 맞는 파일과 경로를 확인한다. 전역 설정에 두 서버를 다시 추가하지 않는다. 기존 CLI도 [표준 입출력 클라이언트](../scripts/mcp-client.mjs)로 독립된 세션을 시작한다. CLI와 Codex의 열린 장면이나 브라우저 상태는 공유되지 않는다. 직접 호출한 브라우저의 기본 출력 위치는 시스템 임시 폴더의 세션별 하위 폴더다.

## 웹 앱과 게임 화면에서 입력하고 결과 확인하기

사용자가 신뢰하는 로컬 개발 서버와 테스트용 세이브를 쓴다. 플레이 환경에 로그인하거나 실제 계정에 영향을 주는 작업은 수행하지 않는다. 서비스는 합성 데이터로 준비한 로컬 앱에서 검사한다. 메일 발송·결제·게시·실제 수강 기록 변경을 연결하지 않는다. Playwright의 독립 컨텍스트는 기존 브라우저 로그인과 저장을 분리하지만, 서버 자체가 외부로 요청을 보내지 않도록 보장하지는 않는다. 개발 서버의 외부 연동도 먼저 확인한다.

```sh
node scripts/dm.mjs capture "http://127.0.0.1:5173/" ../test-run 1366x768 ../steps.json
```

해상도와 단계 파일은 생략할 수 있다. 아래처럼 해당 게임에 맞춘 JSON 배열을 쓴다. “탐험 시작”은 예제 문구다.

```json
[
  {"expect":"탐험 시작"},
  {"shot":"before"},
  {"select":"#start-play-btn"},
  {"wait":1},
  {"key":"Escape"},
  {"expect":"계속하기"}
]
```

- `select`는 현재 페이지에서 유일한 요소를 클릭한다. 캔버스라면 `{"click":[420,300]}`처럼 화면 좌표를 쓴다. `wait`는 초 단위다. 가능한 경우 `expect`로 다음 상태의 텍스트를 기다린다. 포인터 잠금, 사운드, 이동감은 캡처만으로 입증되지 않는다.
- 허용하는 시작 주소는 HTTP(S) 루프백이다. 한 번에 한 URL, 최대 60단계, 240×200~4096×4096. 입력 파일은 읽어보고 실행한다. 자동 이동·외부 자산을 가두는 네트워크 샌드박스는 아니다.
- 출력은 단계별 PNG, `final.png`, `capture.json`과 Playwright가 만든 로컬 기록이다. 화면 크기, 캔버스와 버튼 위치, 눌린 버튼 순서, 가로 넘침 후보, 콘솔 오류를 확인한다. 버튼 박스와 그림은 다를 수 있고 캔버스 내부 UI는 직접 관찰해야 한다. 로그와 캡처에는 민감한 데이터가 들어갈 수 있어 필요한 결과만 검토 후 공유한다.
- [설명 가리기](COPY.md)의 `copy`는 지정한 보조문을 잠시 가리고 원본·가림·복원 세 장을 저장한다.
- [요소 측정](DOM.md)의 `measure`는 한 요소의 실제 간격·크기·포인터 적중·상태 등을 확인한다. 여러 항목을 연달아 두면 한 화면에서 실패를 함께 수집한다. 실패한 뒤에는 추가 조작을 건너뛴다.
- 클릭 자체를 성공 기준으로 쓰지 않는다. 예를 들어 시작 버튼 클릭 후 타이틀이 사라지고 HUD가 보이는지 확인한다. `capture`의 종료 코드 0은 캡처 성공만 뜻한다. 콘솔 오류 및 결과 이미지를 별도로 확인한다. 실패 후 같은 이름으로 덮어쓰지 않는다.

## 디자인 검수

- [웹 시안과 구현 대조](STUDIO.md)로 로컬 화면을 여러 브라우저와 크기에서 열고, 공통 스타일과 반복 구도를 찾아 [승인된 요소](PARITY.md)와 비교한다.
- [익명 시안의 판단 근거](JUDGMENT.md)에서 먼저 본 대상과 예상 행동, 대안별로 얻고 잃은 점을 확인한다.

[제품 검수](../skills/product-review/SKILL.md)에서는 [컴포넌트·기준 비교](AUDIT.md), [플랫폼별 가림·복귀](PLATFORMS.md), [분야별 작업 결과](OUTCOMES.md)를 구분한다. 웹은 캡처 단계로 실행하고 다른 환경과 실제 업무 결과는 수집한 관측값을 대조한다.

- [정밀 수정](../skills/precision-edit/SKILL.md) 중 여러 위치가 지정되면 [영역별 검사](REGIONS.md)로 수정 누락과 변경 범위 밖의 픽셀을 확인한다.

- `node scripts/project/inspect.mjs "<대상 프로젝트 폴더>"`로 기술·디자인 제약을 찾아 [프로젝트 분석](../skills/project-analysis/SKILL.md)을 따른다.
- `node scripts/analysis/compare.mjs before.png after.png --out ../comparison`으로 [시안 비교](../skills/visual-comparison/SKILL.md)를 수행한다. `report.html`을 열어 눈으로 확인한다. 한 부분만 수정한다면 `--region 200,64,40,32`처럼 왼쪽 위 좌표와 폭·높이를 지정해 다른 위치가 바뀌었는지도 본다. 동일한 카메라·화면 크기·배경·상태를 맞춘다. 두 이미지의 차이는 개선 여부를 의미하지 않는다.
- Blender 편집은 [저장할 장면 만들기](BLENDER-MCP.md), 검증은 [네 방향 렌더와 GLB 내보내기](BLENDER.md)를 따른다. 실제 플레이 시점과 렌더링 예산은 게임에서 별도로 측정한다.
