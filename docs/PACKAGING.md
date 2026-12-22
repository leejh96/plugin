# 설치 파일 만들기와 확인

## 배포 담당자

원본 저장소나 Codex·Claude Code용 ZIP을 푼 폴더에서 Node.js 20 이상으로 실행한다. Antigravity용 ZIP에는 호스트별 개발 도구를 넣지 않는다.

```sh
npm run check
npm run package -- out/release
```

출력은 새 폴더여야 한다. 릴리스 버전이 다르거나 필요한 파일과 문서 링크가 빠지면 원인을 고치고 새 경로를 사용한다. 빌드 명령은 설치·업로드를 하지 않는다.

- `design-master-<버전>.zip`에는 Codex와 Claude Code용 마켓플레이스, `install.cmd`와 개발 검사가 들어 있다. 빈 폴더에 풀고 [설치 안내](../README.md)를 따른다.
- `design-master-antigravity-<버전>.zip`에는 같은 스킬, 지식, 제작 도구, 두 MCP 실행기와 전용 `plugin.json`, `mcp_config.json`이 들어 있다. Codex·Claude 설치 파일, 해당 호스트 설정에 의존하는 검사, 패키지 생성기는 제외한다.
- `SHA256SUMS.txt`에 두 ZIP의 SHA-256이 있다. Windows에서는 `Get-FileHash -Algorithm SHA256 -LiteralPath <파일>`로 신뢰한 경로에서 받은 값과 비교한다. 체크섬만으로 배포자를 인증할 수는 없다.

`scripts/package.mjs`의 파일 목록과 연결된 스킬·지식 문서만 수집한다. 새 실행 파일·문서·테스트가 추가되면 해당 목록과 참조 링크를 확인한다. 동일한 입력 바이트에서는 파일 순서·시각·압축기 차이가 없도록 고정 날짜와 무압축 ZIP을 사용한다. 원본 경로, 수정 시각, 사용자 설정, 설치 캐시, 예제 프로젝트를 수집하지 않는다. 포함하기로 한 파일에 개인 정보가 없는지, 공개할 권한이 있는지도 별도로 검토한다.

## Antigravity 설치

신뢰할 수 있는 Antigravity용 ZIP을 빈 `design-master` 폴더에 풀고 그 상위 폴더에서 실행한다. `design-master/plugin.json`이 있는지 먼저 확인한다. Windows에서는 앱과 해당 MCP 세션을 종료해 설치 폴더 잠금을 피한다. 이전 설치와 로컬 변경은 업데이트 전에 따로 보관한다.

```sh
agy plugin validate "./design-master" --strict
agy plugin install "./design-master"
agy plugin list
```

[공식 플러그인 제작 안내](https://antigravity.google/docs/build-plugins/)의 `${PLUGIN_ROOT}`를 MCP 작업 폴더로 쓴다. 특정 사용자의 절대 경로를 저장하지 않는다. [설치 안내](https://antigravity.google/docs/plugins/)와 설치된 CLI의 도움말을 함께 확인한다. 새 세션에서 버전, 스킬 목록과 서버 2개를 확인하고 필요한 서버만 [연결 진단](TOOLS.md)을 실행한다. 목록 노출과 실제 연결 성공을 구분한다.

## 배포판 검증

- 사용 중인 프로필과 분리한 환경에서 두 ZIP을 각기 다른 폴더에 푼다. Codex·Claude Code 묶음에서 `npm run check`와 `npm run test:hosts`를 실행한다. 이 묶음에서 다시 만든 두 ZIP의 체크섬도 원본과 같아야 한다.
- Antigravity 묶음에서 `npm test`를 실행한다. `agy plugin validate`와 설치 전후 `agy plugin list --json`으로 설치 위치·버전·스킬 이름·서버 목록을 대조한다. 개발 저장소의 [실행 검증](TESTING.md)과 배포본 경로의 도구 실행을 구분해 기록한다.
