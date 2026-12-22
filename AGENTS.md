# Design Master 저장소 지침

## 플러그인 버전 관리

- 개발·수정·테스트 중이거나 로컬 커밋만 요청받았을 때는 현재 버전을 유지한다.
- 사용자가 새 변경사항의 푸시를 요청하면 푸시 직전에 버전을 한 번 올린다. 여러 커밋을 함께 푸시해도 한 번만 올리며, 푸시 실패 후 같은 변경을 재시도할 때는 다시 올리지 않는다.
- 버전을 올릴 때는 `package.json`, `.codex-plugin/plugin.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`의 버전을 맞추고 `README.md`의 버전과 ZIP 파일명, `CHANGE_LOG.md`를 갱신한다. 저장소 루트에서 `npm run check`로 검증한 뒤 버전 변경을 커밋에 포함해 푸시한다.
- 태그와 GitHub 릴리즈는 요청받은 경우에만 만든다. 이미 푸시한 커밋을 릴리즈할 때는 해당 버전을 그대로 사용하고 [배포 절차](docs/PACKAGING.md)를 따른다.
