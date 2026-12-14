---
name: sprite-baking
description: "3D 모델에서 2D·2.5D용 방향별 투명 스프라이트 시트와 발밑 피벗을 만들거나 방향을 바꿀 때 발생하는 크기·접지 오차를 검증한다. Bake a static GLB to a directional sprite atlas in Blender."
---

# 3D 모델에서 방향별 스프라이트 만들기

플레이 카메라의 고도, 보이는 캐릭터 높이, 정면 축과 방향 순서를 확인한다. 카메라가 수평면에서 45° 돌아 있다고 해서 고도도 45°인 것은 아니다. 게임에서 카메라 고도가 크게 바뀌면 대표 고도별 시트를 비교한다. 애니메이션이 필요하면 [동작별 프레임 설계](../sprite-design/SKILL.md)로 접촉 시각과 모든 자세를 포괄하는 공통 구도를 먼저 정한다.

## 정적 GLB를 실제로 굽기

신뢰할 수 있는 원본을 읽고 결과는 새 폴더로 보낸다. 명령은 플러그인 루트 기준이다. [Blender 기본 CLI](../../docs/BLENDER.md)만 사용한다. 앱이 없다면 [설정](../setup/SKILL.md)에서 필요한 시점에만 설치 범위를 안내한다.

```sh
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/blender/bake.py -- --input examples/ranger/asset.glb --out ../ranger-views --directions 8 --elevation 24 --size 192 --padding 6
```

- [베이킹 도구](../../scripts/blender/bake.py)는 4·8방향 정지 자세를 지원한다. 내보낼 자세가 정해졌으면 별도 복제본에 변형을 적용한다. 리그·애니메이션·모프·인스턴스가 남은 모델은 이 경로에서 거부한다. 모든 방향에 카메라 기준으로 고정된 주광과 보조광을 쓴다. 조명이 구워지므로 [게임 조명](../hybrid-rendering/SKILL.md)을 다시 곱할 때 재질이 이중으로 어두워지는지 본다.
- `--elevation`은 수평을 0으로 하는 고도 0~60도, `--size`는 정사각형 한 칸 64~512px, `--padding`은 칸 안쪽의 최소 투명 여백 2px~한 변의 1/4이다. 배경을 따로 지우거나 칸마다 확대하지 않는다. 출력은 `atlas.png`와 `atlas.json`이다. 정상 종료와 두 파일을 모두 확인한다.
- 기본 정면은 Blender로 읽은 뒤 −Y, 위는 +Z다. 회전축은 가장 낮은 높이에서 모델 높이의 0.1% 이내에 있는 정점들의 바닥 경계 중심 `foot`이다. 긴 장비나 떠 있는 포즈에서는 게임의 실제 발 기준점과 다른지 대조한다.

## 구운 시트로 혼합 장면 미리보기

출력된 두 파일을 사용해 [미리보기 도구](../../scripts/hybrid/pack.mjs)로 독립된 장면을 만든다. Node.js 20 이상과 브라우저만 있으면 된다. 마지막 인자는 아직 없는 새 폴더다.

```sh
node scripts/hybrid/pack.mjs ../ranger-views/atlas.json ../ranger-views/atlas.png --preview ../ranger-preview
```

생성된 `index.html`을 열고 로봇 대신 새 모델이 보이는지 확인한다. 앞쪽과 뒤쪽, 카메라 한 바퀴, 방향별 버튼과 발 기준점을 확인한다. 예제는 시트의 고도를 따르고 키를 장면 기준 2.05에 맞춘다. 이는 캐릭터 시각 점검용이다. 수평에 가까운 시트는 지면이 좁게 보이므로 접지는 실제 게임 카메라에서도 확인한다. 실제 월드 크기와 충돌체는 별도로 보존한다.

## 엔진에서 확인하기

1. [예제 시트](../../examples/hybrid/ranger.png)와 [메타데이터](../../examples/hybrid/ranger.json)의 `frames`는 좌상단부터 행 우선이다. 각 `x,y,w,h`는 픽셀, `angle`은 정면 0°, 화면 오른쪽 90°, 후면 180°, 왼쪽 270°다. 고정된 세계 방향과 카메라 기준 방향을 구분하고 회전 경계를 왕복한다.
2. `pivot`은 각 칸의 좌상단에서 발 기준점까지의 픽셀 오프셋이다. 화면 좌표에서 Y가 아래로 증가하면 그림의 좌상단은 `발 화면 좌표 − pivot × 표시 배율`이다. `orthoScale`은 한 칸 전체의 직교 투영 폭이며 `height`는 모델 높이다. 카메라를 정면으로 보는 정사각형 [빌보드](../billboard-design/SKILL.md)는 같은 세계 단위로 `orthoScale`에 배치 배율을 곱해 크기를 맞춘다.
3. 밝은 배경과 어두운 배경에서 시트를 다시 불러오고 모든 방향을 같은 지면점에 표시한다. 그림의 최하단 픽셀은 위에서 내려다볼 때 발끝 때문에 달라질 수 있다. 피벗 위치, 머리 크기, 좌우 장식 방향, 투명 테두리와 [인접 칸 번짐](../../knowledge/2d/atlas.md)을 확인한다. 예제처럼 8방향이면 0→45→90도에서 얼굴이 오른쪽으로 돌아가는지 살핀다.
