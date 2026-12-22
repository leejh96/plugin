---
name: mobile-design
description: "iOS·Android 네이티브, Flutter, React Native 앱의 터치 UI, 키보드 가림, 화면 전환과 태블릿 적응을 설계하거나 고친다. Native mobile app design."
---

# 손으로 입력해도 작업 맥락이 남는 앱

기기명보다 **현재 앱 창의 가용 영역, 글자 배율, 입력 수단**을 확인한다. 웹뷰와 앱이 섞이면 내비게이션 바, 스크롤, 키보드 회피를 각각 어느 계층이 담당하는지 추적한다. 브라우저 안의 모바일 사이트는 웹 레이아웃부터 본다.

## 한 손에서 두 창까지

- 자주 쓰는 조작과 해당 조작이 바꾸는 내용을 가깝게 놓는다. 파괴적 조작은 연타 경로에서 분리한다. 고정 바를 쓰면 목록 끝의 항목과 오류까지 바 위로 스크롤할 수 있어야 한다.
- 좁을 때 목록 → 상세를 오가고 넓을 때 나란히 보여 주는 화면이라면 두 영역에 필요한 최소 폭과 구분선·여백을 합쳐 전환점을 찾는다. [Android의 목록·상세 사례](https://developer.android.com/develop/ui/compose/layouts/adaptive/list-detail)는 Compose 구현 참고용이다. 지원 폭 경계 양쪽에서 선택 ID, 목록의 첫 가시 항목, 상세 입력값과 뒤로 가기 목적지를 비교한다.
- 글자가 커질 때는 보조 값을 아래로 옮겨 읽는 순서를 보존한다. 기호와 수치의 단위를 같은 덩어리에 둔다. 한 줄 말줄임으로 이름이 같아지는 항목은 보조 식별자를 남긴다. [화면 구성](../../knowledge/ui/visual.md)과 [문구](../../knowledge/ui/copy.md)를 실제 번역으로 확인한다.

다음 항목 일부가 보여 스크롤을 예측할 수 있다면 ‘아래로 스크롤하세요’는 뺀다. 숨은 제스처를 외워야 하는 작업은 조작 가능한 버튼으로도 제공한다.

## 키보드가 마지막 입력칸이나 제출을 가릴 때

열기 전·조합 중·오류 직후·닫은 뒤에 같은 창 좌표로 입력칸, 오류, 하단 버튼, 가시 영역, 키보드의 사각형을 겹쳐 본다. 떠 있는 키보드는 가로 겹침도 본다. 예컨대 화면 아래에 붙은 전폭 키보드가 y=530에서 시작하고 버튼이 y=494~542라면 버튼 하단 12단위가 가려진다. 이 값을 고정 여백으로 더하지 말고 상위 창이 이미 줄었는지 확인한다.

| 구현 | 먼저 추적할 곳 |
| --- | --- |
| iOS UIKit | [키보드 레이아웃 가이드](https://developer.apple.com/documentation/uikit/adjusting-your-layout-with-keyboard-layout-guide)에 붙인 제약과 안전 영역 제약이 동시에 같은 바를 밀어내는지 본다. 분리·이동한 키보드에서도 점검한다. |
| Android Compose | [인셋 처리](https://developer.android.com/develop/ui/compose/system/insets-ui)에서 바깥의 시스템 여백, 안쪽의 `imePadding()`, 수동 패딩의 적용 위치를 비교한다. |
| Flutter | 제출 바가 `Scaffold.body` 안에 있는지, 별도 하단 바나 오버레이에 있는지 찾는다. 키보드 열기 전후에 [Scaffold의 크기 조정](https://api.flutter.dev/flutter/material/Scaffold/resizeToAvoidBottomInset.html) 설정, 상위와 제출 바 위치의 [하단 인셋](https://api.flutter.dev/flutter/widgets/MediaQuery/viewInsetsOf.html)(`MediaQuery.viewInsetsOf(context).bottom`), 본문 높이, 바 하단 좌표를 함께 기록한다. 본문만 줄어든 경우와 이미 이동한 바에 패딩이 더해진 경우를 구분한다. |
| React Native | [KeyboardAvoidingView](https://reactnative.dev/docs/keyboardavoidingview)의 `behavior`, 헤더 기준 오프셋, 창 자체의 리사이즈를 OS별로 확인한다. |

가용 영역 보정을 한 계층에 맡기고 그 안에서 포커스된 필드와 오류가 드러나는 만큼만 스크롤한다. 한글 조합 확정이 제출로도 처리되거나 키보드를 내린 뒤 빈 띠가 남지 않는지 재현한다.

## 입력과 복귀 확인

아이콘 윤곽과 실제 터치 범위를 각각 표시하고 중앙·이웃과 맞닿는 가장자리·스크롤 시작점에서 어느 동작이 실행됐는지 확인한다. 밀기 전용 동작에는 같은 권한의 버튼 경로를 둔다. 시트 닫기, 시스템 뒤로 가기, 앱 복귀 때 초안과 초점이 기존 정책을 따르는지 본다. VoiceOver·TalkBack으로 이름, 선택 상태, 오류와 복귀 순서를 확인한다.

[Android·iOS 복귀 실험](../../knowledge/product/platforms.md)에서 시스템 동작을 끝까지 실행한 경우와 중간에 취소한 경우를 나눠 본다. 복귀 직후 첫 입력이 어디에 들어가는지 확인한다. 앱 안 웹뷰에서만 문제가 나면 같은 페이지를 외부 브라우저에서 열고 앱이 처리한 입력과 여백을 분리한다.

[공통 검수 기준](../../knowledge/review.md)에 따라 창 크기와 단위, OS·앱 버전, 실제 입력 경로를 남긴다. 브라우저 축소 화면은 배치 예측에 쓴다. 에뮬레이터 결과는 해당 환경으로 한정하고 실기기 터치, 시스템 제스처, 실제 낭독을 확인하지 못했다면 각각 미검증으로 둔다.
