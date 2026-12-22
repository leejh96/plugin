# 개발과 유지보수

## 설계 기준

플러그인 루트 한 곳을 [Codex 로컬 마켓플레이스](https://developers.openai.com/codex/plugins/build)와 [Claude Code 로컬 마켓플레이스](https://code.claude.com/docs/en/plugin-marketplaces)가 함께 가리킨다. 대상 호스트에서 실제로 설치를 검증한 `.codex-plugin/plugin.json` 및 `.claude-plugin/plugin.json`을 쓴다. 설치 시 실행되는 훅은 두지 않는다. Codex에 등록한 두 서버와 CLI는 같은 실행 설정을 사용한다. Blender Lab의 버전을 갱신할 때는 `blmcp.tools_helpers.connection.get_connection_params`가 장면 요청마다 호출되는지 검증한다.

[GameDev Agent Skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills)의 분야별 분리와 [Blender Game Skills](https://github.com/majidmanzarpour/blender-game-skills)의 실루엣 비교 방식을 조사했다. 이 프로젝트의 지침과 코드는 직접 작성했다. Blender는 임시 세션으로 동작하는 [Blender Lab](https://www.blender.org/lab/mcp-server/) 공식 서버를, 브라우저는 [Microsoft Playwright MCP](https://github.com/microsoft/playwright-mcp)를 사용한다. 두 프로그램의 소스와 실행 바이너리는 기본 배포에 포함하지 않는다. 설치 후 해당 패키지에 포함된 라이선스가 적용된다.

## 스킬을 추가할 때

1. 실제 사용자가 할 말, 인접 스킬을 써야 하는 말, 사용자에게 전달할 결과를 먼저 정한다. 매번 로드되는 설명은 호출 조건에 집중한다.
2. 한 문장으로 판단 기준을 적고, 의도를 바꿀 수 있는 예외와 실패 사례를 넣는다. 옛 참고 이미지와 현재 구현이 다르면 출처와 범위를 확인한다.
3. 새 지식에 원문 링크, 사용한 개념과 적용 한계를 남긴다. 호스트 문법, 셰이더 버전과 디자인 가설을 구분한다. 외부 에셋을 자동으로 추가하지 않는다.
4. 같은 입력과 동일 카메라로 변경 전후를 비교한다. 측정 가능한 도구는 경계값·잘못된 입력·원본 보존을 테스트하고, 디자인 방향은 처음 보는 사람에게 구체적인 과제를 주고 검토한다.

## 업데이트와 복구

- `package.json`과 양쪽 플러그인 및 Claude 마켓플레이스의 버전을 함께 갱신한다. [클라이언트](../scripts/mcp-client.mjs)와 호스트 테스트는 패키지 버전을 직접 읽는다.
- Playwright 버전을 바꿀 때는 전용 폴더의 manifest와 lock을 함께 바꾸고, 단계별 입력과 출력 구조를 확인한다. 새 버전의 브라우저 도구 이름과 응답 형태는 달라질 수 있다.
- Blender 릴리스는 태그와 커밋을 함께 확인하고 OS별 내장 Python과 wheel 해시를 검증한다. 애드온의 임시 포트 전달과 종료도 테스트한다. 캐시에 직접 패치하지 않는다.
- [테스트](TESTING.md) 후 호스트에서 로컬 플러그인을 다시 설치하고 새 세션에서 스킬 수를 확인한다. 이전 배포 폴더를 유지하면 이전 버전의 설정과 의존성으로 돌아갈 수 있다. 사용자 설정을 초기화하지 않는다.
- 캐시·게임 캡처·팀 프로젝트·자격 증명은 배포하지 않는다. 공개 배포 전 사용 권한과 제3자 라이선스를 확인한다.
