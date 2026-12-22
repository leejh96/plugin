# 웹 요소 하나를 정밀하게 검증하기

[로컬 브라우저 캡처](TOOLS.md)의 단계 배열에 `measure`를 넣는다. 예를 들어 “저장 버튼을 취소 오른쪽 12px에 두고 두 버튼의 중심 높이를 맞춰 줘”라면, 먼저 기대값 없이 측정해 어느 상태에서 얼마나 어긋나는지 확인한다. 버튼의 윤곽과 글자 자체의 광학 중심은 다를 수 있다. 캡처로 글꼴과 아이콘도 확인한다.

```json
[
  {"expect":"저장"},
  {"measure":{"selector":"#save","relativeTo":"#cancel"}},
  {"shot":"before"}
]
```

수정 전후 동일한 폭과 데이터에서 다음과 같은 조건을 시험한다. 다른 상태로 넘어가기 전 인접한 측정을 묶는다. 측정은 그 순간의 값이다. CSS 전환, 글꼴과 데이터 로딩이 끝났는지 확인한 다음 실행한다. 아래 숫자는 이 화면에서 합의한 값으로 바꾼다.

```json
[
  {"expect":"저장"},
  {"measure":{
    "selector":"#save",
    "relativeTo":"#cancel",
    "tolerance":0.25,
    "expect":{
      "gapX":12,"centerY":0,"width":96,"fontSize":"14px",
      "visible":true,"viewport":"inside","clippedByAncestor":false,
      "overflowX":false,"overflowY":false,"pointerHit":"hit","disabled":false
    }
  }},
  {"measure":{"selector":"#cancel","expect":{"visible":true,"pointerHit":"hit"}}},
  {"shot":"aligned"}
]
```

배열을 작업 폴더의 `steps.json`으로 저장하고 플러그인 루트에서 아래처럼 실행한다. 실제 로컬 주소와 **새** 출력 경로를 지정한다. 세로 배치로 바뀌는 폭에서는 기준 요소의 아래쪽 간격 `gapY`와 왼쪽 정렬 `leftDelta` 등으로 조건을 변경한다. 전환 폭의 직전·직후와 긴 번역도 확인한다.

```sh
node scripts/dm.mjs capture http://127.0.0.1:5173/ ../aligned-1366 1366x768 ../steps.json
```

## 측정값 읽기

- `selector`와 선택 사항인 `relativeTo`는 각각 1~200자의 CSS 선택자다. 현재 문서에서 서로 다른 요소를 각각 하나씩 찾아야 한다. 숨겨진 복제본도 개수에 포함한다. iframe 내부, Shadow DOM 내부, 가상 요소나 캔버스 안쪽은 별도 도구로 확인한다.
- `expect`가 없으면 관찰값만 기록한다. 있으면 한 개 이상의 조건을 모두 만족해야 한다. 숫자는 각 차이의 절댓값이 `tolerance` 이하이면 통과한다(기본 0.5 CSS px, 0~4096, 0은 일치). 문자열과 논리값은 정확히 비교한다. 문자열인 `fontSize`에 숫자 오차를 적용하지 않는다.

| 기대값 | 의미 |
|---|---|
| `x`, `y`, `right`, `bottom`, `width`, `height` | 화면 왼쪽 위를 기준으로 변환 후 테두리를 포함한 외접 사각형의 좌표·크기. 레이아웃 상자가 없는 경우 `null`로 기록되며 숫자 조건에 실패한다. |
| `gapX`, `gapY` | 대상 왼쪽 − 기준 오른쪽, 대상 위쪽 − 기준 아래쪽. 각각 오른쪽·아래쪽 배치에 쓴다. 음수 하나로 두 요소의 겹침을 단정하지 않는다. |
| `centerX`, `centerY`, `leftDelta`, `rightDelta`, `topDelta`, `bottomDelta` | 대상의 중심 또는 가장자리 − 기준의 같은 위치. 간격과 정렬에는 `relativeTo`가 필요하다. 양쪽 모두 상자가 있어야 하며 기준 요소가 실제로 보이는지는 따로 측정한다. |
| `viewport`, `visible`, `clippedByAncestor` | 외접 상자의 화면 위치(`inside`·`partial`·`outside`), 투명도 0·숨김 여부와 화면 및 조상 클리핑을 고려한 가시 영역 유무, 조상에 의한 잘림 여부. 완전히 덮인 버튼도 가시 영역이 있을 수 있다. |
| `pointerHit`, `focused`, `disabled` | 가시 중앙의 포인터 적중(`hit`는 자신 또는 자손, `occluded`는 다른 요소, `unmeasured`는 측정 불가), 현재 초점 여부, `:disabled` 또는 직접 설정된 `aria-disabled=true` 여부. 실제 입력 처리도 별도로 시험한다. |
| `overflowX`, `overflowY` | 정수로 반올림된 스크롤 크기가 해당 축의 내부 크기보다 큰지. 의도한 스크롤과 잘림은 구별하고 인라인 글자나 1px 미만 차이는 확대해서 확인한다. |
| 계산 스타일 문자열 | `color`, `backgroundColor`, `opacity`, `fontSize`, `fontWeight`, `lineHeight`, `letterSpacing`, `textAlign`, `display`, `rowGap`, `columnGap`, `paddingTop`, `paddingRight`, `paddingBottom`, `paddingLeft`, `borderTopLeftRadius`, `borderTopRightRadius`, `borderBottomLeftRadius`, `borderBottomRightRadius`. 실제 브라우저 반환 형식을 쓴다. 예를 들어 `"rgb(20, 30, 40)"`과 `"#141e28"`은 일치하지 않는다. |

각 샷의 `controlSample`은 보이는 `button`, `[role=button]`, `a[href]`만 대상으로 한다. 라디오·체크박스·입력창 등은 이 개수에서 빠진다. `focus.inSample=false`여도 초점과 조작 상태는 `measure`로 별도 확인한다.

## 실패 근거와 주의점

`capture.json`의 `measurements`에서 전체 단계 번호(1부터), `status`(`measured` 관찰만, `passed` 조건 통과, `failed` 실패), `actual` 및 실패한 필드 `failures`나 선택자 오류 `error`를 확인한다. 선택자 오류는 문법 오류·누락·복수 일치·같은 요소·상자 부재를 구분한다. 측정 실패 후 이어지는 측정과 사진은 계속 남기고, 다음 조작이나 대기 전에 멈춘다. 이때 `final.png`는 중단 시점의 화면이며 CLI는 실패로 종료한다. 문법상 잘못된 단계 형식은 브라우저 실행 전에 거부된다. 브라우저 자체 오류나 탐색 실패에서는 결과 파일이 없을 수 있다.

측정 항목에는 선택자, 텍스트, 입력값을 복사하지 않는다. 기대값은 기록하므로 민감한 내용을 넣지 않는다. 캡처 이미지, 콘솔, 브라우저 기록은 별도로 보호하고 격리된 로컬 데이터만 사용한다. 조상 잘림은 축 정렬과 양의 배율을 가정하고 포인터는 중앙 한 점만 본다. 회전, 마스크, 반투명 레이어, `pointer-events`, 가장자리 가림과 실제 글자 모양은 [화면 검수](../knowledge/ui/playtest.md)를 병행한다.

- 일반적인 `translate`, `will-change: transform`, `display: contents`, 최상단 레이어의 팝오버와 모달을 구분한다. `overflow: clip`은 기본 패딩 상자에서 확장한 단일 길이 `overflow-clip-margin`을 고려한다. 다른 기준 상자·축별 지정·루트 스크롤 특례는 직접 확인한다. 확장 영역에 그림이 보이더라도 중앙 포인터가 적중하지 않을 수 있다.
- 폼 필드 이름이 `parentElement`, `matches` 등과 겹치면 기본 DOM 속성으로 측정한다. 측정 또는 문구 가리기 단계가 있는 세션은 Playwright의 자동 접근성 스냅샷을 끈다. 접근성 트리는 별도로 확인한다. 특히 `name="getAttribute"`는 Playwright의 선택자 클릭 자체를 막을 수 있다. 좌표 클릭은 실제 위치를 확인하고 별도 사례로 기록하며 선택자 클릭이 성공했다고 보고하지 않는다.
