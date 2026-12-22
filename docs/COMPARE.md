# PNG 비교 실행과 수치 해석

두 PNG가 있으면 추가 MCP가 필요 없다. Node.js 20 이상에서 [비교기](../scripts/analysis/compare.mjs)를 사용한다. 아래 예시는 플러그인 루트에서 실행하며 실제 입력 경로와 **존재하지 않는** 결과 폴더를 지정한다. 게임 폴더에서 호출할 때는 스크립트의 절대 경로를 쓴다.

```sh
node scripts/analysis/compare.mjs "front-v1.png" "front-v2.png" --out "review/front-01"
node scripts/analysis/compare.mjs "hud-a.png" "hud-b.png" --out "review/hud-01" --region 200,64,40,32
node scripts/analysis/compare.mjs "shop-a.png" "shop-b.png" --out "review/shop-01" --threshold 4 --matte 1e2731 --contrast eef6ff,1e2731
node scripts/analysis/critique.mjs "option-a.png" "option-b.png" --out "review/blind-01" --reference "ref.png"
```

- `critique.mjs`는 같은 크기의 두 후보와 선택적 참조를 무작위 순서로 나란히 보거나 교환·확대할 수 있는 오프라인 `critique.html`을 만든다. 키보드와 작은 화면도 지원한다. 점수·자동 판정·네트워크 요청은 없다. 파일명과 메타데이터는 제외되지만 픽셀 안의 이름과 워터마크는 미리 가려야 한다.
- [미적 판단](../knowledge/art-styles/critique.md)을 기록하기 전에는 대응표를 열지 않는다. 외부 전달 시 로컬 절대 경로와 파일명이 담긴 `key.json`은 분리하고 HTML만 공유한다. 제작자가 순서를 섞어 본 것은 자체 검수다.

- `report.html`은 기준, 결과, 차이와 나란히 보기를 전환하는 오프라인 보고서다. 원본 파일명과 화면 내용이 들어가므로 외부 공유 전 확인한다. 판정할 때는 원본 크기도 확인한다.
- `metrics.json`에는 원시 수치와 옵션, 경고가 있다. `diff.png`의 주황색은 변경된 픽셀이다. 해상도가 다르면 차이 이미지와 두 프레임 간 수치 비교를 생략한다.
- 한 곳만 바꾸는 작업은 비교 전에 수정 범위를 정한다. `--region x,y,너비,높이`는 PNG 왼쪽 위 (0,0)부터 센 정수 픽셀로, 위 예시는 x=200~239, y=64~95다. `difference.region`에서 영역 안팎의 변경 픽셀 수와 바깥에서 처음 달라진 좌표를 확인한다. 전체 비율이 0.01% 미만이어도 그 지점을 원본 크기로 살핀다.
- [PNG 규격](https://www.w3.org/TR/png-3/) 중 인터레이스 없는 정지 PNG를 지원한다. 입력당 80 MiB 이하, 각 변 16,384px 이하, 총 8,847,360픽셀 이하로 제한한다. 16비트는 상위 8비트만 사용한다. 색상 프로필을 보정하지 않으므로 같은 sRGB 출력으로 준비한다. Node나 호환 파일이 없으면 옆에 놓고 관찰한 차이를 설명한다.

## 수치 읽기

1. **픽셀 변화**. `--matte`(기본 `20242b`)에 합성한 뒤 RGB 중 하나라도 차이가 `--threshold`(기본 12, 허용 0~255)보다 크면 변경으로 센다. `meanAbsoluteChannelDelta`는 전체 채널 차이의 평균이다. 요구한 영역과 그 밖을 나눠 살핀다. 멈춘 장면을 두 번 찍은 차이가 수정 전후와 비슷하다면 애니메이션이나 렌더 잡음을 먼저 통제한다.
2. **실루엣**. `--alpha`(기본 128, 허용 1~255) 이상인 픽셀의 교집합 면적을 합집합 면적으로 나누면 `silhouetteIoU`가 된다. 두 화면이 모두 부분적으로 투명해야 한다. 1은 마스크가 완전히 일치한다는 뜻이다. 불투명 배경, 완전 투명, 해상도 차이에서는 값이 `null`이다. 투명 여백이 있는 UI 패널이나 바닥 그림자는 캐릭터의 실루엣으로 간주하지 않는다.
3. **비율**. `bounds`는 화면 왼쪽 위부터 잰 대상의 위치와 크기다. `widthBandsPx`는 대상마다 위에서 아래로 높이를 10등분하고 각 구간의 평균 너비를 잰다. 두 팔 사이의 빈 곳까지 포함한다. 비율은 각 너비를 해당 대상 높이로 나눠 비교한다. 작은 대상에서 행이 없는 구간은 `null`이다. 겹침은 낮지만 너비가 같다면 우선 위치·자세를 살핀다. 옷자락이나 머리 장식이 윤곽을 가린다면 얼굴만 따로 관찰한다.
4. **색과 대비**. 팔레트는 알파 기준을 통과한 픽셀을 채널별 16단계로 묶은 상위 여섯 그룹의 평균색이다. `--contrast`에는 실제로 맞닿은 최종 sRGB 두 색을 쉼표로 연결해 넘긴다. 자동으로 글자와 배경을 찾지 않는다. 반투명 배경은 글자 아래의 합성 후 바탕과 글자 내부색으로 측정한다. [WCAG 2.2 일반 텍스트 기준](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html)으로 판정할 때 4.5 대 1 경계 근처는 JSON의 반올림 전 값을 쓴다.
