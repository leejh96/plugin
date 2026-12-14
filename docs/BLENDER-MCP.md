# Blender MCP 사용법

캐릭터 제작, 셰이더 실험처럼 Blender에서 장면을 편집할 때 사용한다. 기존 모델을 네 방향에서 렌더링하고 검사할 때는 [백그라운드 렌더링 도구](BLENDER.md)를 단독으로 실행할 수도 있다.

## 처음 쓸 때

플러그인 루트에서 아래 순서로 진행한다. 시작할 때는 다운로드도 서버 실행도 없다.

```sh
node scripts/dm.mjs doctor blender
node scripts/dm.mjs setup blender
```

1. Node.js 20 이상, Git, [Blender 5.1 이상](https://www.blender.org/download/)과 Blender에 포함된 Python 및 pip가 필요하다. Windows는 Program Files와 로컬 Programs, macOS는 시스템 및 사용자 Applications를 확인한다. 별도 경로라면 `BLENDER_PATH`를 Blender 실행 파일의 절대 경로로 설정한다. macOS에서는 앱 번들 안의 `Contents/MacOS/Blender`까지 지정한다.
2. Blender 앱이 없다면 `node scripts/dm.mjs install-app blender`로 설치 계획을 확인한다. 사용자가 설치에 동의한 경우에만 끝에 `--yes`를 추가한다. OS 패키지 관리자가 없는 경우 공식 배포판으로 설치한다.
3. 설치 위치와 권한을 확인하고 동의를 받은 뒤 `node scripts/dm.mjs setup blender --yes`를 실행한다. [Blender Lab v1.0.3](https://projects.blender.org/lab/blender_mcp/src/tag/v1.0.3)의 서버와 애드온을 함께 내려받는다. Git 커밋 `2cea8d566dde07fbac28a61d698909d69724e853`을 대조하고 [고정된 의존성](../integrations/blender/requirements.txt)에 기록된 SHA-256과 일치하는 Python wheel만 설치한다. 서버는 GPL-3.0-or-later이며 소스와 라이선스가 함께 캐시에 남는다.
4. `node scripts/dm.mjs probe blender`로 임시 Blender 장면을 열고 버전 응답을 확인한다. doctor의 ready는 설치 파일 상태를 뜻한다. 이 응답을 받기 전에는 연결이 확인되지 않았다.

설치 기본 위치는 사용자 홈의 `.design-master` 아래다. `DESIGN_MASTER_HOME`으로 신뢰하는 사용자 전용 절대 경로를 지정할 수 있다. 임시 폴더에서 설치가 성공했을 때만 해당 버전 캐시를 공개한다. 다른 버전과 사용자가 이미 설정한 Blender 환경은 유지한다.

## 장면을 만들어 저장하기

아래 Python 예제를 작업자가 검토한 파일 `prototype.py`로 저장한다. 출력 위치로 비어 있는 새 폴더 이름을 지정한다. 파일을 생성하기 전 이름이 같은 파일이 있는지 검사한다.

```python
from pathlib import Path
import bpy

output = Path("prototype.blend").resolve()
if output.exists():
    raise FileExistsError(output)
cube = bpy.context.object
cube.name = "Station blockout"
cube.scale = (2.5, 1.75, 1.2)
bpy.ops.wm.save_as_mainfile(filepath=str(output))
result = {"object": cube.name, "file": str(output)}
```

```sh
node scripts/dm.mjs scene blender prototype.py new-output --execute
```

한 번의 scene 호출은 새 장면에서 시작한다. MCP가 반환할 JSON 객체를 `result`에 지정하고 모델을 파일로 저장한다. 출력 폴더에는 모델과 `response.json`이 생긴다. 영구 보관할 파일의 존재와 응답의 status를 모두 확인한다. 다음 호출에서 이어서 편집하려면 작업 복사본의 절대 경로를 스크립트에서 열어야 한다. 실시간 편집 중인 Blender 장면에는 접근하지 않는다.

## 동작 방식과 보안

- MCP 서버는 공식 `blmcp`를 표준 입출력으로 실행한다. [세션 실행기](../integrations/blender/session.py)가 별도 사용자 설정 경로와 기본 장면을 준비한다. [애드온 실행기](../integrations/blender/addon.py)는 Blender Lab 애드온을 해당 프로세스에만 로드한다. 별도 애드온을 영구 활성화할 필요가 없다.
- 애드온은 OS가 선택한 임시 포트에서 `127.0.0.1`에만 바인딩한다. 연결 인증을 제공하지 않으므로 신뢰하지 않는 다른 로컬 사용자가 있는 기기에서 실행하지 않는다. 서버 종료 또는 15분간 장면 요청이 없을 때 애드온을 종료한다. 오래 열린 MCP 클라이언트는 유휴 종료 후 재연결한다.
- [공식 보안 안내](https://www.blender.org/lab/mcp-server/)처럼 임의 Python 코드는 사용자의 권한으로 실행된다. 별도 장면과 설정 경로는 파일 시스템 접근까지 격리하지 않는다. 신뢰할 수 있는 입력만 사용하고 불확실하면 민감한 자료가 없는 별도 가상 머신에서 검토한다. 기존 파일을 수정하는 작업은 복사본에서 진행한다.
- 직접 호스트 연결이 필요하면 `node scripts/dm.mjs config blender`로 설정 내용을 확인한다. 호스트에 영구 등록하면 호스트가 먼저 기동할 수 있다. 필요 시에만 쓰려면 기본 CLI 흐름을 유지한다.
- 백그라운드 모드는 UI 조작과 대화형 지연 응답을 지원하지 않는다. Blender 창이 필요한 작업은 해당 세션에서 검증했다고 보고하지 않는다.

## 진단과 재현

- Blender 경로나 Git이 올바른지, 공식 Git 저장소와 PyPI 접근이 가능한지 확인한다. 인증서 오류나 해시 불일치가 있으면 설치를 중단한다. 손상된 캐시는 자동으로 덮어쓰지 않는다. 기존 캐시를 보존한 채 새 DESIGN_MASTER_HOME을 지정하면 재설치할 수 있다.
- 로컬 소켓이나 Blender 자식 프로세스가 제한된 환경에서 초기화가 지연되면 실행 권한을 확인하고, 허용된 환경에서만 다시 시도한다.
- Windows x64와 Blender 5.3에서 공식 MCP를 설치하고, 임시 장면의 이름 변경과 목록 조회, 다음 세션의 초기화를 확인했다. macOS 14 Apple Silicon은 CPython 3.13용 wheel 38개의 다운로드와 해시를 확인했다. 실기기 기동은 미검증이다. [Intel Mac은 Blender 5부터 공식 지원이 종료](https://forum.blender.org/t/deprecation-and-removal-of-macos-intel-builds-in-blender-5-0/38835)되어 이 MCP 구성에서 제외한다.
- 설치를 마친 뒤 `DM_TEST_BLENDER_HOME`을 doctor에 표시된 home 경로로 지정하고 `node --test tests/blender-mcp.test.mjs`를 실행하면 실연동 테스트가 추가된다. 지정하지 않으면 네트워크와 Blender를 사용하지 않는 두 개의 환경 검사만 실행한다.
