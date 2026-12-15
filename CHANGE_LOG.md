# Design Master 변경 이력

## [0.14.0] - 2026-12-15

### Summary

Codex에서 Design Master를 설치하면 Blender Lab과 Playwright가 플러그인의 MCP 서버로 등록됩니다.

### Changes

- `design-master-blender`와 `design-master-playwright` 도구를 Codex에서 직접 호출할 수 있습니다. 처음 사용하는 PC에서는 서버 패키지를 별도로 설치합니다.
- Blender는 장면을 처음 요청할 때 백그라운드에서 실행됩니다. 같은 연결에서는 장면을 재사용하며, 15분 동안 요청이 없으면 종료됩니다. 계속 작업할 장면은 파일에 저장하세요.
