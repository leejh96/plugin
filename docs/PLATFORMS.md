# 플랫폼별 관측값 대조

대상 창에서 키보드를 띄운 뒤 입력란이 온전히 보이는지, 앱에 돌아왔을 때 선택과 초점이 유지되는지 확인한다. [검사기](../scripts/analysis/platforms.mjs)는 직접 수집한 관측값을 계획과 비교한다. 기기 조작, 화면 추출, 증거의 출처 인증은 수행하지 않는다.

1. 검사할 상태마다 고유한 `id`와 `expected`를 먼저 적고 계획 사본을 보관한다. 키보드를 옮기기 전과 후, 창 크기를 바꾼 뒤, 화면에 복귀한 뒤를 각각 다른 행으로 둔다.
2. 합성 데이터로 조작한 다음 실제로 확인한 항목만 같은 행의 `observed`에 기록한다. 확인하지 못한 행도 계획에 남긴다. [웹 반복 검사](REPLAY.md)에서 얻은 수치는 해당 브라우저에만 사용한다.
3. 다음 예시를 `platforms.json`으로 저장해 실행한다. 첫 행은 입력란 오른쪽 2단위가 이동식 키보드와 겹친다. 두 번째 행은 창에 복귀한 뒤 초점과 선택이 일치한다.

```json
{
  "version": 1,
  "cases": [
    {
      "id": "floating-keyboard",
      "expected": {
        "environment": "device", "os": "iPadOS 18", "window": [820,1180], "scale": 1, "input": "touch",
        "visible": "title", "keyboard": true, "focus": "title"
      },
      "observed": {
        "environment": "device", "os": "iPadOS 18", "window": [820,1180], "scale": 1, "input": "touch",
        "target": {"id":"title","rect":[32,720,400,48]}, "focus": "title",
        "safeArea": [24,0,20,0], "keyboard": [[430,700,320,240]], "bars": [[0,1104,820,56]]
      }
    },
    {
      "id": "return",
      "expected": {
        "environment": "browser", "os": "Windows 11", "window": [1280,720], "scale": 1.25, "input": "keyboard",
        "focus": "rename", "selection": ["row-2"], "resume": "files"
      },
      "observed": {
        "environment": "browser", "os": "Windows 11", "window": [1280,720], "scale": 1.25, "input": "keyboard",
        "focus": "rename", "selection": ["row-2"], "resume": "files"
      }
    }
  ]
}
```

```sh
node scripts/analysis/platforms.mjs platforms.json
```

## 입력 기준

- 계획과 관측에 각각 환경 다섯 항목을 적는다. `environment`는 네이티브 실기기 `device`, 시뮬레이터·에뮬레이터 `simulator`, 웹 `browser` 중 하나다. 휴대폰 크기로 연 브라우저도 `browser`다. `os`는 운영체제와 버전, `window`는 실제 창의 [너비, 높이], `scale`은 검사할 배율(125%면 1.25), `input`은 입력 방식이다. 배율의 종류와 단위, 앱 빌드, 브라우저 종류와 버전, 조작 절차는 별도로 기록한다.
- 계획에는 최소 한 가지 검사를 지정한다. `focus`는 초점을 받은 요소 ID 또는 초점이 없을 때 `null`, `selection`은 순서를 무시하는 중복 없는 ID 배열, `resume`은 복귀할 화면이나 위치 ID다. 복귀에 실패하면 관측에 `null`을 기록한다. ID에는 실제 이름이나 내용 대신 테스트용 기호를 쓴다.
- 가림을 확인할 때는 `visible`에 보여야 하는 요소 ID, `keyboard`에 화면 키보드가 보여야 하는지 여부를 함께 지정한다. 관측에는 `target`(찾지 못하면 `null`), `safeArea`(위·오른쪽·아래·왼쪽에서 제외할 거리), `keyboard`와 `bars`(키보드와 고정 막대 등 대상을 가릴 수 있는 영역의 사각형 배열)를 모두 기록한다. 실제로 없을 때만 빈 배열을 쓴다.
- 창 왼쪽 위를 원점으로 모든 사각형을 [왼쪽, 위, 너비, 높이]로 적는다. 창과 같은 단위로 환산하고 대상은 잘리기 전 전체 크기를 사용한다. 분할 키보드는 양쪽을 따로 적는다. 안전 영역 밖으로 나가거나 장애물과 면적이 겹치면 실패한다. 가장자리끼리 닿아도 통과한다. 입력한 사각형 밖의 가림, 스크롤 컨테이너의 잘림, 실제 터치 가능 여부는 별도 확인한다.

## 결과 읽기

예시의 첫 행은 `failed`에 `keyboardOverlap`이 나온다. 키보드를 오른쪽으로 옮긴 뒤 실제 왼쪽 좌표가 432라면 경계만 닿아 통과한다. 결과의 `cases`는 입력 순서대로 환경 종류와 판정만 보여 준다. 원문이나 경로는 출력하지 않는다.

- 종료 0은 계획한 검사가 모두 통과한 `passed`다.
- 종료 1에서 `missing`은 빠진 관측, `mismatched`는 계획과 다른 환경 조건이다. 환경이 맞지 않거나 빠지면 해당 행은 `unverified`다. 일치한 환경에서 확인한 실패는 `failed`에 남기며 다른 미검증 항목이 있어도 미통과를 우선한다.
- 종료 2는 입력 오류다. UTF-8 JSON 일반 파일 하나(최대 512 KiB, 링크 제외), 1~128행을 사용한다. 중복 키·행 ID, 알 수 없는 필드, 잘못된 좌표는 수정한 뒤 다시 검사한다.
