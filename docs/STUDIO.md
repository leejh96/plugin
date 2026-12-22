# 여러 브라우저에서 실행 화면 비교하기

같은 프로젝트에서 목록·상세·완료 화면을 수집하면 [반복 표현](PATTERNS.md)과 [공통 디자인 규칙 후보](TOKENS.md)를 함께 볼 수 있다. 시안과 구현을 비교할 때는 브라우저와 조건별로 기준을 따로 남긴다. 기존 프로젝트는 [승인 기록](PROFILE.md)과 보존할 영역을 먼저 확인한다.

## 로컬 검사

Node.js 20 이상, [준비된 Playwright](TOOLS.md)와 선택한 브라우저가 필요하다. 브라우저를 내려받거나 사용할 수 없는 엔진을 다른 엔진으로 대체하지 않는다. 아래 예시는 로컬 앱의 같은 경로를 두 환경에서 연다. `studio.json`에 저장하고 대상 선택자를 바꾼다.

```json
{
  "version": 1,
  "cases": [
    { "id":"wide", "browser":"chrome", "size":"1280x850",
      "targets":[{"id":"title","selector":"h1"},{"id":"save","selector":"#save"}] },
    { "id":"phone", "browser":"edge", "size":"390x844", "touch":true, "scale":2,
      "scheme":"dark", "motion":"reduce", "locale":"ko-KR",
      "targets":[{"id":"title","selector":"h1"},{"id":"save","selector":"#save"}] }
  ]
}
```

```sh
node scripts/analysis/studio.mjs http://127.0.0.1:3000/edit studio.json baseline
node scripts/analysis/studio.mjs http://127.0.0.1:3001/edit studio.json candidate baseline/frames.json
```

1. 첫 실행의 `index.html`에서 실제 화면과 기준을 검토한다. `frames.json`은 비교 후보이며 사용자 승인을 증명하지 않는다. 기준을 고정할 때는 계획과 파일을 [보존 목록](BASELINE.md)에 넣을 수 있다.
2. 같은 경로에서 구현본을 제공하고 새 폴더로 두 번째 명령을 실행한다. 주소와 포트는 바꿀 수 있다. ID, 경로·쿼리·해시, 환경, 준비 조건, 대상 목록과 순서가 같은지 대조한다. 브라우저의 실제 버전은 결과에서 별도로 확인한다.
3. [구현 차이](PARITY.md)에서 기준값과 관측값을 대조한다. 승인된 예외가 있을 때만 해당 행에 `"compare":{"exceptions":[{"id":"save","field":"height","approved":48,"reason":"touch-size"}]}`처럼 명시한다. 48에서 다시 달라지면 예외가 아니다. 허용 오차와 승인 근거는 실행 계획과 함께 보관한다. Figma에서 내보낸 로컬 FRAME은 [별도 변환 예제](PARITY.md)를 쓴다.
4. 유사한 화면이라도 목록의 반복이 비교를 돕는지, 안내와 배지가 행동을 밀어냈는지 실제 크기로 본다. [대안 실험](../knowledge/art-styles/alternatives.md)과 [익명 판단 근거](JUDGMENT.md)로 선택을 확인한다. 캡처에는 입력이 없으므로 조작은 [반복 검사](REPLAY.md)와 실제 앱에서 확인한다.

## 조건

- 계획은 256 KiB 이하의 UTF-8 JSON, 1~32개 조건이다. `id`는 영문 소문자로 시작하는 소문자·숫자·밑줄·하이픈 1~32자다. 예약된 장치명 및 summary, frames, system, patterns는 사용할 수 없다. `path`를 주면 기본 주소의 경로 대신 같은 출처의 /로 시작하는 경로를 쓴다. `ready`는 화면이 안정된 뒤 나타나는 고유 CSS 선택자다. 생략하면 문서와 글꼴 로드까지 기다린다.
- 브라우저 이름은 시스템 Chrome과 Edge의 `chrome`, `edge`, Playwright에 준비된 `chromium`, `firefox`, `webkit`이다. 각 조건은 새 컨텍스트에서 시작하며 기존 계정이나 쿠키를 가져오지 않는다.
- `size`는 너비 240~4096, 높이 200~4096 CSS px이다. `scale`은 1~3의 장치 픽셀 비율이며 실제 픽셀 수 상한은 1,600만이다. 캡처는 CSS px로 저장한다. 기본값은 `locale: "ko-KR"`, `touch: false`, `scale: 1`, `scheme: "light"`, `motion: "no-preference"`다. 언어 설정만으로 번역문이 생성되지는 않는다. 긴 번역은 실제 리소스 또는 합성 경로로 준비한다.
- `targets`를 생략하면 화면 분석만 수행한다. 모든 조건에 대상이 있고 모든 측정이 완전한 최초 실행에서만 `frames.json`을 남긴다. 기준 파일은 4 MiB 이하다. 화면 일부를 확인할 수 없으면 해당 상태의 캡처와 별도 관찰을 사용한다.

## 판정과 한계

`summary.json`에 조건별 환경·관찰 순번·가로 넘침, 보이는 영역에서 로드되지 않은 HTML 이미지 수와 대조 내역을 남긴다. `system.json`과 `patterns.json`의 화면 번호는 관찰에 성공한 순서다. 조건 ID별 JSON과 PNG를 함께 본다. 원격 의존성이 차단되거나 일부 조건만 수집됐다면 해당 결과를 정상 디자인의 기준으로 삼지 않는다.

| 종료 코드 | 의미 |
|---|---|
| 0 | captured. 요청한 수집이 끝나고 지정한 대조에서 미해결 차이가 없었다. 시각 품질과 사용성은 별도 검토한다. |
| 1 | failed. 문서 가로 넘침 또는 명시한 비교에 불일치가 있다. 다른 조건의 미검증도 확인한다. |
| 2 | 입력이나 실행 환경, 파일 기록을 확인한다. 남은 출력이 있으면 새 경로를 쓴다. |
| 3 | unverified. 브라우저 미설치, 로딩·관측 실패, 설정 불일치, 차단, 측정 불가 등이 있다. |

격리한 로컬 시험 앱에만 사용한다. 요청 가로채기에서 같은 출처의 GET·HEAD만 허용하고 리디렉션·WebSocket·서비스 워커를 제한한다. 완전한 네트워크 격리나 부작용 차단을 보장하지 않는다. 앱이 구동될 때의 저장·외부 연결 여부도 먼저 확인한다. 경로·쿼리에 비밀값을 넣지 않는다. 화면 원문과 로컬 보고서, 식별자·해시 등은 필요한 범위에만 공유한다.

CSS 배경 이미지, 동적 캔버스, 다른 프레임과 가려진 요소는 이미지와 직접 조작으로 대조한다. 움직이는 화면은 테스트 상태에서 시간을 고정한다. 에뮬레이션은 iOS Safari, 실제 터치·키보드·디스플레이, 낭독기 확인을 대신하지 않는다. 실제 기기 근거는 [플랫폼 검사](PLATFORMS.md)에 나눠 기록한다.
