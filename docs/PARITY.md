# 승인 시안과 웹 구현의 차이 확인

시안과 구현에서 같은 역할의 요소에 같은 `id`를 붙인다. 로컬 테스트 데이터, 화면 상태, 뷰포트, 언어, 테마, 스크롤 위치와 폰트 로딩을 맞춘다. ID와 예외 사유는 결과에 남으므로 개인정보 대신 `title`, `compact-layout` 같은 공개 가능한 코드로 정한다. 선택자와 Figma 원본은 로컬에 보관한다.

## Studio 결과나 로컬 FRAME 비교

플러그인 루트에서 아래 예제를 `compare-local.mjs`로 저장해 `node compare-local.mjs`로 실행한다. `actual.json`은 Studio가 기록한 한 화면의 측정 JSON(`frame` 포함), `selected.json`은 승인된 Figma FRAME 노드 자체다. 두 파일 모두 검토한 로컬 파일로 준비한다. Figma 파일 전체를 읽거나 API에 접속할 필요가 없다.

```js
import { readFileSync, statSync } from 'node:fs'
import { figmaFrame, compareFrames } from './scripts/analysis/parity.mjs'
function read(path) {
  const info = statSync(path)
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error('Expected a small local file')
  try { return JSON.parse(readFileSync(path, 'utf8')) }
  catch { throw Error('Invalid local JSON') }
}
const reference = figmaFrame(read('selected.json'), [{ id: 'title', nodeId: '1:2' }])
const result = compareFrames(reference, read('actual.json').frame, {
  tolerance: { position: 1, size: 1, color: 0, style: 0 },
  exceptions: [{ id: 'title', field: 'x', approved: 24, reason: 'compact-layout' }],
})
console.log(JSON.stringify(result, null, 2))
if (result.status !== 'passed') process.exitCode = 1
```

승인본도 Studio 결과라면 `const reference = read('approved.json').frame`으로 바꾼다. 직접 Playwright에서 수집할 때는 [분석 모듈](../scripts/analysis/parity.mjs)의 `validateTargets`, `sampleFrame`, `validateFrame`을 가져와 다음처럼 호출한다.

```js
const targets = validateTargets([{ id: 'title', selector: 'h1' }])
await page.evaluate(() => document.fonts.ready.then(() => true))
const actual = validateFrame(await page.evaluate(sampleFrame, targets))
```

## 무엇을 판정하는가

- `{width,height,elements}`의 뷰포트 크기는 각 1~16384 CSS px이다. 요소 1~128개에 고유 ID(정규화된 NFC 문자·숫자·점·밑줄·하이픈 1~64자)를 쓴다. 선택자는 각각 고유한 CSS 선택자 1~200자로 현재 문서에서 하나씩 찾는다. 다른 선택자가 같은 요소를 가리키면 관련 항목을 모두 미검증으로 남긴다.
- 요소의 필수 필드는 `id,x,y,width,height`다. 화면 왼쪽 위 기준으로 변환 후 외접 사각형을 측정한다. 위치는 `position`, 크기와 뷰포트(`$frame`)는 `size`, `fontSize,lineHeight,letterSpacing,radius`는 `style`의 허용오차 이내면 일치한다. 각각 0~4096 CSS px이고 위 예시가 기본값이다. `color,backgroundColor`는 8비트 RGBA 네 채널 중 최대 절대차로 비교한다(`color` 오차 0~254). `opacity,fontWeight,fontStyle,fontFamily` 및 문자열 `lineHeight`는 정확히 일치해야 한다.
- 승인본에 기재한 필드만 비교한다. 첫 CSS 글꼴 이름은 소문자로 바꿔 SHA-256으로 기록한다. 이름을 추측해 대조할 수 있으므로 해시도 보호한다. 실제 렌더링된 대체 글꼴, 가림, 배경 합성, 그림자, 테두리, 화면 밖 요소와 애니메이션은 캡처로 확인한다.
- `checked`는 비교 가능한 필드 수다. `differences`에서 수치의 `delta`는 실제값에서 승인값을 뺀 값이다. 승인 ID가 구현에 없으면 `missing`, 구현에서만 측정된 ID는 `extra`다. 매핑하지 않은 DOM 전체를 자동 검사하지 않는다.
- 예외는 최대 256개로 ID와 필드별로 하나씩 등록한다. 실제값이 `approved`와 정확히 일치한 차이만 `exceptions`로 분리한다. 사유는 ID와 같은 형식의 필수 코드다. 누락은 `approved: false`, 추가는 `approved: true`를 쓴다. 미검증은 예외 처리할 수 없다.
- 차이가 있으면 `failed`, 차이가 없고 알 수 없는 항목이 남으면 `unverified`, 그 외에는 `passed`다. 모든 상태에서 `unverified` 배열도 확인한다. 잘못된 선택자, 복수 일치, 숨김, 불명확한 매핑과 `null` 필드는 검증에 성공한 것으로 보지 않는다.

## Figma 입력 범위

[REST 노드](https://developers.figma.com/docs/rest-api/file-node-types/)에서 선택한 `FRAME`(노드 조회 응답은 `nodes[frameId].document`)과 자손의 `absoluteBoundingBox`를 사용한다. 중첩 깊이에 관계없이 루트의 절대 위치를 한 번만 빼고 1단위를 1 CSS px로 본다. 원점이나 화면 크기가 없으면 입력을 거부한다. 트리는 1만 노드, 자손 깊이 64까지 읽으며 노드 ID와 매핑은 중복할 수 없다. 명시한 노드가 없으면 기준 미검증이다.

`FRAME, RECTANGLE, INSTANCE, COMPONENT`는 배경과 균일한 모서리 반경을, `TEXT`는 글자색과 [문자 스타일](https://developers.figma.com/docs/rest-api/file-property-types/)을 읽는다. 보이는 일반 혼합 단색 채우기 하나만 RGBA로 변환한다. 빈 채우기 배열은 투명으로 처리한다. 회전, 지원하지 않는 노드, 혼합 서체, 여러 채우기, 그라데이션, 일부 CSS 색 공간은 해당 관측을 미검증으로 남긴다. 부모의 부분 투명도는 합성하지 않는다. 이름·문구·선택자·Figma 노드 ID는 비교 결과에 넣지 않는다.
