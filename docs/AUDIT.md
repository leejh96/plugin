# 반복되는 컴포넌트와 기존 디자인 대조

[어떤 항목을 검사할지](../skills/product-review/SKILL.md) 먼저 정한다. 이 도구는 로컬 웹 페이지의 현재 문서에서 요소 묶음 하나를 한 단계로 검사한다. 개별 위치·상대 거리와 특정 스타일 값은 [요소 측정](DOM.md), 브라우저 밖에서 수집한 좌표는 [플랫폼 검사](PLATFORMS.md), 계산 결과·차트·재시도는 [분야별 결과 검사](OUTCOMES.md)로 보완한다.

## 적용 예

같은 주문 화면에서 승인된 일반 버튼 하나와 새로 만든 일반 버튼 두 개를 나란히 비교하는 예다. 기준과 후보는 테마·역할·밀도·상태가 같아야 한다. 아래를 `checks.json`으로 두고 실제 선택자와 개수, 크기, 여백을 제품 기준에 맞춘다. 예시 수치는 이 시험에만 쓴다.

```json
{
  "version": 1,
  "cases": [
    {"id":"toolbar","size":"1280x840","steps":[
      {"audit":{"selector":".tools button","count":2,"minHeight":44,"minWidth":44,
        "axis":"row","gap":12,"align":"center","tolerance":0.5,
        "hit":true,"fit":true,"inside":true,"state":{"disabled":false},
        "reference":"#approved","match":["fontFamily","fontSize","color","height","borderTopLeftRadius"]}},
      {"audit":{"selector":".tools button .label","count":2,"minFont":16,"minContrast":4.5}}
    ]}
  ]
}
```

```sh
node scripts/analysis/replay.mjs http://localhost:3000/order checks.json toolbar-run
```

[반복 검사](REPLAY.md)의 새 출력 경로·입력 허용 규칙이 적용된다. 단일 캡처의 단계 배열에도 `audit`를 넣을 수 있다. 측정 실패 후에는 이웃 진단과 캡처만 이어지고 다음 입력을 실행하지 않는다. 입력이 있는 계획의 후속 조건도 보류한다. 탭 이동 뒤 초점과 선택은 서로 다른 조건으로 검사한다.

## 설정과 한계

| 필드 | 의미 |
|---|---|
| `selector`, `count` | 필수 CSS 선택자와 예상 개수 1~64. 숨겨진 요소까지 개수에 넣는다. 각각 화면에 일부라도 표시돼야 한다. 긴 목록은 스크롤한 뒤 보이는 구간을 명시해 검사한다. |
| `inside`, `hit`, `fit` | 필요한 항목만 true로 설정한다. 뷰포트와 조상 영역 안에 있는지, 보이는 부분의 중앙이 해당 요소나 자손에 닿는지, 내용의 스크롤 크기가 내부 크기 안에 드는지 확인한다. 스크롤 영역과 의도한 말줄임에는 fit을 일괄 적용하지 않는다. |
| `minWidth`, `minHeight`, `minFont` | 화면상 경계 상자와 계산된 글자 크기의 하한. 단위는 CSS px. 실제 터치 영역과 아이콘 그림을 구분한다. |
| `axis`, `align`, `gap`, `minGap` | 한 줄 row는 왼쪽부터, 한 열 column은 위부터 문서 순서로 검사한다. align은 첫 요소와 수직 또는 수평 방향의 start·center·end 중 한 선을 대조한다. 이웃 간 간격은 gap의 지정값 또는 minGap의 하한 중 하나만 쓴다. 여러 행은 나눠서 지정한다. |
| `reference`, `match` | 화면에 보이는 별도 기준 하나와 일치해야 하는 속성 목록. [계산 스타일](../scripts/analysis/dom.mjs)의 styleKeys, fontFamily, borderTopWidth, borderTopColor, borderTopStyle, width, height를 지원한다. 실제 글꼴 대체, 아이콘 모양과 인지된 균형은 [마감 검수](../knowledge/ui/finish.md)로 본다. |
| `tolerance` | gap·align·비교한 너비와 높이에만 적용한다. 기본 0.5, 허용 범위 0~4px. 최소값과 스타일 비교는 완화하지 않는다. |
| `state` | 요청한 boolean 상태를 모두 비교한다. focused와 disabled, ARIA의 selected·pressed·expanded·invalid·checked·required를 지원한다. 네이티브 옵션의 선택, 체크박스·라디오의 체크, 입력 필수 속성도 읽는다. 명시되지 않은 ARIA 상태를 임의로 false로 해석하지 않는다. 혼합 상태는 별도로 확인한다. 연결된 컨트롤이 있는 label을 지정하면 표시·크기는 라벨에서, 상태는 연결된 컨트롤에서 확인한다. 예컨대 투명한 라디오를 감싼 보기 네 개는 라벨을 선택자로 지정하고 선택 전 checked가 모두 false인지, 선택 후 해당 라벨에서만 true인지 확인한다. 라벨을 실제로 눌러 값과 표시가 함께 바뀌는지도 검증한다. |
| `minContrast` | 배경과 글자의 상대 휘도 대비 하한 1~21. 자식 요소 없는 텍스트의 불투명 sRGB 단색에 한한다. 해석할 수 없는 배경·효과는 contrastUnknown으로 자동 통과를 막는다. |

DOM 관측만으로 겹친 다른 레이어, 의사 요소, 동영상, 실제 글리프 색과 굵기, 키보드 활성화, 보조기기 낭독을 증명할 수 없다. 명암은 실제 출력에서도 확인한다. CSS 상자가 없는 요소·가상 목록·캔버스·프레임 내부는 직접 조작과 출력물로 따로 검토한다.

## 실패를 읽고 고치기

`capture.json`의 measurements에서 type이 audit인 행을 본다. count는 관측 개수, failures의 item은 DOM 순서 1부터, rule은 불일치한 항목이다. actual은 크기·최소 대비·간격의 관측값 또는 정렬·기준 크기의 차이다. 이 기록은 선택자, 폰트 이름, 원문을 출력하지 않는다. 화면 이미지와 콘솔에는 원문이 남을 수 있다.

예컨대 두 번째 버튼에서 height와 align이 동시에 실패하면 먼저 해당 변형의 높이가 달라진 원인을 확인한다. 높이를 복구한 뒤 같은 검사와 좁은 폭의 줄바꿈, 첫 버튼의 초점, 비활성 상태를 다시 본다. 공유 스타일이 기준과 후보를 동시에 바꿀 수 있으므로 승인본의 고정 수치나 변경 전 캡처도 함께 대조한다.
