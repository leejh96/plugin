# Design Master

Codex와 Claude Code에서 게임의 시각적 방향을 잡고, 캐릭터·환경·UI를 만들고, 실제 게임 화면을 검수하는 로컬 플러그인입니다. 현재 소스 버전은 **0.15.1**입니다. 두 호스트가 48개 스킬을 공유합니다.

[사용 도구](docs/TOOLS.md) · [실행 검증](docs/TESTING.md)

## 설치하기

[Design Master 0.15.1 설치 ZIP](https://github.com/leejh96/plugin/releases/download/v0.15.1/design-master-0.15.1.zip) · [SHA-256 체크섬](https://github.com/leejh96/plugin/releases/download/v0.15.1/SHA256SUMS.txt) · [변경 이력](CHANGE_LOG.md)

이전 버전의 파일이 섞이지 않도록 ZIP을 빈 폴더에 풀고 `install.cmd`가 있는 폴더에서 터미널을 엽니다. Windows에서는 `install.cmd`를 실행해 Codex, Claude Code 또는 둘 다 선택할 수 있습니다. 해당 CLI가 먼저 설치되어 있어야 합니다.

플러그인 폴더에서 사용하는 호스트의 명령만 실행합니다. 팀에 전달할 때는 숨김 파일 `.mcp.json`과 폴더 `.agents`, `.codex-plugin`, `.claude-plugin`을 포함한 디렉터리 전체를 복사하세요. 설치 원본 폴더는 계속 유지합니다. 별도의 `npm install`은 필요 없습니다.

**Codex**

```sh
codex plugin marketplace add .
codex plugin add design-master@design-master-local
```

Codex 플러그인 상세에서 `design-master-blender`와 `design-master-playwright`를 확인할 수 있습니다. 전역 설정에 중복 등록할 필요가 없습니다. 처음 사용하는 PC에서는 [서버별 설치와 진단](docs/TOOLS.md)을 진행하세요.

**Claude Code**

```sh
claude plugin marketplace add ./
claude plugin install design-master@design-master-local
```

설치 후 새 세션에서 시작합니다. 설치를 유지하지 않고 Claude Code에서 한 세션만 사용하려면 `claude --plugin-dir .`을 사용할 수 있습니다.

## 처음에는 이렇게 요청하세요

| 원하는 일 | 요청 예시 |
|---|---|
| 디자인 방향 정하기 | “Design Master로 눈보라 속에서 찾기 쉬운 연구 기지 시안 세 가지를 같은 카메라에서 보여줘. 하나를 추천해 줘.” |
| 화면 분석 | “지금 첨부한 플레이 화면에서 처음 5초에 어디를 봐야 할지 헷갈려. 수정 없이 원인만 짚어줘.” |
| 캐릭터 제작 | “우리 모델 비율에 맞춰 극지 탐사 로봇을 만들어 줘. 원본과 GLB, 정면과 측면 비교를 남겨 줘.” |
| [원본 대조와 3D 뷰어](knowledge/3d/character-match.md) | “정면 사진과 4면도를 참고해서 눈 모양과 턱선을 맞춰 줘. 수정 전후를 비교하고 최종 캐릭터는 HTML에서 직접 돌려 보고 싶어.” |
| [자연 환경 제작·검수](knowledge/3d/living-environment.md) | “우리 숲 행성의 느낌을 살려 3D 호숫가를 만들어 줘. 나무가 다 자라거나 바람이 불어도 길이 트여 있는지, 저사양에서도 계절이 느껴지는지 확인해 줘.” |
| [캐릭터 검수](knowledge/3d/character-surface.md) | “눈가와 입을 원본과 비교하고 뒷머리 틈도 확인해 줘. 걸을 때 모자 밑이나 옷 사이가 비는지도 봐 줘.” |
| 화면 문구 줄이기 | “강화 화면에서 빼도 되는 글을 찾아줘. 재료가 부족할 때와 강화가 끝난 뒤도 봐줘.” |
| UI 검수 | “로컬 게임의 가방이 비었을 때와 가득 찼을 때를 비교해 줘. 작은 화면과 긴 번역도 확인해 줘.” |
| 2.5D 장면 | “2D 탐사대원이 3D 기둥을 돌아가게 해줘. 방향을 돌려도 발이 고정되고 뒤에서는 가려지는지 확인해 줘.” |
| 2.5D 베이킹 | “이 GLB의 정지 포즈를 8방향 PNG와 공통 발 기준점이 담긴 JSON으로 만들어 줘.” |
| 2D 아트 | “16픽셀 타일에서 눈과 얼음 경계가 움직일 때 떨려. 어긋나는 타일과 샘플링 설정을 찾아줘.” |

어디서부터 시작할지 모르면 [아트 디렉터](skills/art-director/SKILL.md)를 선택하세요. Claude Code에서는 `/design-master:art-director`로 부를 수 있습니다. Codex에서는 스킬 목록에서 `art-director`를 선택합니다. 스킬 이름만으로 결정하기 어려우면 게임 폴더와 원하는 결과를 알려 주세요.

## 검수와 완성도 기준

운영용 스킬(`doctor`, `setup`, `update`)을 제외한 45개 디자인 스킬은 [공통 검수 기준](knowledge/review.md)으로 연결됩니다. 작업 전에 플레이 과제·의도·유지할 특징·통과 조건을 고정하고, 최종 출력물을 직접 열어 반례부터 찾습니다. 각 조건은 통과·미통과·미검증·해당 없음으로 판정하며, 수정 뒤에는 영향받은 기존 통과 항목을 재검증 전 미검증으로 되돌려 동일 조건과 인접 회귀를 다시 확인합니다. 기능은 맞지만 산만하거나 개성 없는 화면은 [UI 시각 완성도](knowledge/ui/visual.md)에서, 정식 검토 절차와 보고서는 [디자인 검토](skills/design-review/SKILL.md)와 [검토 보고서 양식](templates/reports/review.md)에서 찾을 수 있습니다.

## 화면 문구 줄이기

메뉴·HUD·튜토리얼을 만들거나 검수할 때 [문구 검수 기준](knowledge/ui/copy.md)을 적용합니다. 문장을 가려도 같은 행동을 할 수 있으면 뺍니다. 비용과 복구 불가 경고는 결정 전에, 부족한 재료는 막힌 버튼 옆에 보여 줍니다.

## 2.5D로 시작하기

[2.5D 디자인](skills/2-5d-design/SKILL.md)은 이동 방식과 화면 표현을 확인하고 필요한 스킬을 연결합니다. Claude Code에서는 `/design-master:2-5d-design`으로, Codex에서는 `2-5d-design` 스킬을 선택해 시작합니다.

- 마을을 짓고 건물을 선택할 때 [등각 투영](skills/isometric-design/SKILL.md)과 [깊이 정렬](skills/depth-sorting/SKILL.md)을 사용합니다.
- 3D 공간에 그림을 놓을 때 [빌보드](skills/billboard-design/SKILL.md)와 [혼합 렌더링](skills/hybrid-rendering/SKILL.md)으로 크기·방향·가림·그림자를 맞춥니다.
- [스프라이트 베이킹](skills/sprite-baking/SKILL.md)으로 모델에서 방향별 시트를 만들 수 있습니다. 이미 구운 시트는 Blender 없이 확인할 수 있습니다.
- [횡스크롤](skills/side-scroller-design/SKILL.md)은 실제 이동면과 배경의 시차, 점프 거리와 카메라 경계를 함께 점검합니다.

직접 만든 캐릭터를 시험하려면 [방향별 시트 만들기](skills/sprite-baking/SKILL.md)의 두 명령을 사용합니다. 정적 GLB에서 PNG와 JSON을 만들고, `--preview`로 내 모델의 방향과 발 기준점을 확인할 수 있습니다.

## 무엇이 설치되나요

기본 설치에는 스킬, 지식, 제작 도구, 두 MCP 연동 모듈과 버전 잠금 정보가 포함됩니다. Codex는 등록한 서버를 시작할 수 있습니다. 외부 패키지는 자동으로 설치하지 않습니다. 프로젝트 분석과 이미지 비교 등 로컬 스크립트에는 Node.js 20 이상이 필요합니다.

- 읽기·기획·제공된 자료 검토는 추가 MCP 없이 진행합니다. 컨셉 이미지는 호스트의 생성 도구와 프로젝트의 에셋 규칙에 따릅니다. 해당 도구가 없을 때는 벡터 시안이나 단순 형태 모델을 이용합니다.
- 실제 웹 게임 조작에는 Playwright MCP와 브라우저를 씁니다. 기존 Chrome·Edge를 찾고 필요할 때만 Chromium을 받습니다.
- 3D 세션 작업에는 Blender 5.1 이상과 Git이 필요합니다. Blender Lab의 MCP 서버와 애드온을 전용 캐시에 설치하고, 작업할 때마다 별도 백그라운드 장면에서만 엽니다. 기존 Blender 창을 편집하지 않습니다.
- 설치가 필요할 때 대상과 범위를 설명하고 동의 후 진행합니다. 도구가 없어도 독립적인 디자인 작업은 계속할 수 있습니다. Codex에서 MCP 도구를 직접 호출할 수 있습니다. Blender 장면은 처음 사용할 때 별도 프로세스에서 열립니다.

[설치·진단·사용법](docs/TOOLS.md) · [Blender MCP 실행 권한과 한계](docs/BLENDER-MCP.md) · [에셋 렌더 및 GLB 검수](docs/BLENDER.md)

## 구성과 확장

- [프로젝트 분석](skills/project-analysis/SKILL.md)은 기존 지침, 스타일, 언어, 에셋과 성능 예산의 단서를 찾습니다. [브리프](templates/project/brief.md)는 새 문서를 원할 때만 사용합니다.
- [공통 검수](knowledge/review.md), [기초 원리](knowledge/fundamentals/index.md), [화풍 비교](knowledge/art-styles/index.md), [표현 기법](knowledge/techniques/index.md), [UI 시각](knowledge/ui/visual.md), [UI 검수](knowledge/ui/playtest.md), [2D](knowledge/2d/art.md), [2.5D](knowledge/2.5d/scene.md), [3D](knowledge/3d/evidence.md)를 필요할 때 읽습니다.
- [디자인 검토](skills/design-review/SKILL.md)는 관찰, 추정과 권장 수정을 구분합니다. [PNG 비교](skills/visual-comparison/SKILL.md)는 차이 이미지와 실루엣 측정값을 담은 로컬 HTML을 만듭니다.
- 분야를 추가할 때 `skills/<이름>/SKILL.md`에 호출 조건과 작업 판단을, `knowledge/`에 재사용할 근거·실패 조건을 작성합니다. 아트 디렉터에 연결하고 `npm run check`로 검사합니다. 버전, 호스트 설정 및 재검증 방법은 [개발 안내](docs/DEVELOPMENT.md)에 있습니다.

검증한 플랫폼은 Windows x64입니다. Apple Silicon macOS의 실제 호스트·Blender·브라우저 실행은 추가 확인이 필요합니다. 공식 플러그인 스토어 등록과 공개 라이선스 지정은 하지 않았습니다.
