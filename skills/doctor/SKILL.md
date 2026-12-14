---
name: doctor
description: "Design Master 설치, 서버 연결, 브라우저·Blender 시작 실패와 버전 문제를 진단한다. Troubleshoot missing tools and failed MCP handshakes."
---

# 부작용 없는 검사부터

1. [도구 설명](../../docs/TOOLS.md)을 확인한다. 플러그인 루트에서 `node scripts/dm.mjs doctor`로 운영체제, 실행 파일, 설치 영수증을 확인한다. 설치 경로나 사용자명은 공유 로그에서 가린다.
2. 요청된 대상의 파일이 있을 때만 `node scripts/dm.mjs probe playwright` 또는 `node scripts/dm.mjs probe blender`를 호출한다. 패키지 누락은 [설정](../setup/SKILL.md)으로, 지금 쓰는 버전과 잠금 버전 차이는 [업데이트](../update/SKILL.md)로 연결한다.
3. 증상에 맞는 확인 한 가지로 범위를 좁힌다.

| 증상 | 확인 및 대응 |
|---|---|
| CLI를 찾을 수 없음 | 에이전트가 보는 PATH, Node 20+, Windows의 npm 동봉 경로, Blender용 Git과 내장 Python을 확인한다. 절대 경로는 `BLENDER_PATH`, `DM_BROWSER`로 지정할 수 있다. |
| 지정한 앱을 찾지 못함 | `DM_BROWSER`와 `BLENDER_PATH`가 현재 세션에서 가리키는 파일을 확인한다. 명시한 경로가 잘못됐으면 먼저 경로를 정정하고 다시 진단한다. |
| 현재 버전의 설치 손상 | `error`가 캐시 충돌이나 손상을 가리키면 같은 대상에 설치를 반복하지 않는다. 원본을 보존하고 비어 있는 별도 경로에서 재현한다. |
| 설치 후 ready가 거짓 | 최초 실패한 단계와 저장 공간을 확인한다. 이전 버전 폴더와 손상된 폴더를 구별한다. 임의 삭제 없이 새 빈 `DESIGN_MASTER_HOME`으로 격리해 원인을 확인한다. |
| MCP initialize 시간 초과 | 로컬 자식 프로세스와 루프백 소켓이 허용되는지 확인한다. 보안 설정을 끄지 않는다. 연결이 어려우면 로컬 Blender CLI 또는 사용자 제공 화면으로 진행한다. |
| 클릭 후 그대로임 | 이벤트 전달, 실제 버튼 활성 여부와 화면 상태를 확인한다. 포인터 잠금이 필요한 장면은 브라우저 정책도 기록한다. 클릭 전후 캡처와 콘솔 증거가 필요하다. |
| 검은 캔버스 | WebGL 지원, 자산 응답, 셰이더 오류, 로딩 완료 조건을 확인한다. 사진이 저장된 것만으로 실행 성공으로 판단하지 않는다. |

오류를 재현한 원래 작업으로 재검증하고 해결 여부, 바뀐 항목과 그대로 남은 제약을 전달한다.
