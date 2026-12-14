# Blender 에셋 검수

이 도구는 로컬 Blender의 별도 백그라운드 프로세스에서 검수한다. 이미 열려 있는 Blender 창이나 MCP 연결이 필요하지 않다. Blender 5.3.0의 기본 설정과 내장 glTF 확장으로 Windows에서 실행했다. 설치가 필요한 경우 플러그인의 설치 절차를 먼저 확인한다.

## 처음 실행

아래 명령은 플러그인 루트 기준이다. 설치된 Blender 실행 파일이 PATH에 없으면 PowerShell에서 줄 맨 앞의 `blender`를 `& 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'`로 바꾼다. macOS의 일반적인 실행 파일은 `/Applications/Blender.app/Contents/MacOS/Blender`다. 쓰기 가능한 작업 폴더에 새 이름을 정하고, 플러그인 설치 폴더 외부에서 작업할 때는 스크립트의 절대 경로를 쓴다.

```sh
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python examples/blender/ice-base.py -- --out ../demo/ice.blend
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/blender/review.py -- --input ../demo/ice.blend --out ../demo/check --size 768 --max-triangles 30000 --max-texture 1024 --export-glb
```

첫 줄은 외부 에셋 없이 빙하 위의 연구 기지를 생성한다. 두 번째 줄의 입력은 검수할 로컬 파일로 바꿔도 된다. 예제의 30,000개와 1,024px은 예시 예산이다. 5.3.0에서 이 장면은 7,352개 삼각형과 11개 재질, 28개 메시로 측정됐다.

- `--input`은 신뢰할 수 있는 .blend 또는 .glb 파일로 한정한다. 스크립트 자동 실행을 꺼도 외부 파일 참조, 네이티브 파서, 과도한 자원 사용까지 격리되지는 않는다. 출처가 불분명한 파일을 실행하거나 불러오지 않는다.
- `--out`은 예제 생성 시 새 .blend 파일, 검수 시 존재하지 않는 디렉터리다. 기존 결과는 덮어쓰지 않는다. 생성이나 검수 실패 후 재시도할 때도 새 이름을 지정한다.
- `--size`는 한 변 픽셀 수로 128~2048 사이에서 지정한다. 기본은 512다. `--no-render`로 이미지를 생략한다.
- `--max-triangles`와 `--max-texture`는 각각 삼각형 합과 이미지의 가장 긴 변에 적용한다. 지정하지 않은 예산은 검사하지 않는다. 경계값은 허용한다.
- `--export-glb`는 원본을 저장하지 않고 검수용 `asset.glb`를 만든다. 새 장면에서 다시 읽어 구조를 비교한다. 기본 내보내기 설정이 프로젝트의 독자적인 변환, 베이킹, 압축 옵션을 대신하지 않는다.

<a id="detail"></a>

## 얼굴·의상 등 부위 확대

기존 전신 4방향 검사에 `--detail X Y Z WIDTH`를 더하면 같은 점을 중심으로 0°, 좌우 40°·80°와 정면 단색을 촬영한다. 아래 값은 예시다. 원본을 보존하고 비교할 파일마다 새 출력 폴더를 쓴다.

```sh
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/blender/review.py -- --input ../skin.glb --out ../detail-01 --size 512 --detail 0 -0.1 1.5 0.48 --detail-hide eyes
```

1. 가져온 Blender 장면에서 부위 중심의 월드 좌표와 양쪽 끝을 담는 정사영 폭을 잰다. `report.json`의 `source.bounds`는 전체 범위다. 모델이 원점에 서 있다고 가정하지 않는다. 예를 들어 높이가 1.7이고 눈이 바닥에서 1.5에 있다면 모자 끝이 아닌 눈과 입 사이를 겨냥한다. 정면은 −Y, 위는 +Z다. 양의 각도는 카메라가 +X 쪽으로 이동한다.
2. `--detail-hide`에는 `source.parts`에 있는 보이는 메시의 정확한 이름을 쓴다. 별도 물체가 여러 개면 반복하고, 얼굴에 눈이 그려졌다면 옵션을 뺀다. 전신과 회전 확대컷은 전부 표시한다. 주 시점의 `detail-isolated.png`, 단색 `detail-clay.png`와 선택한 대비 배경 컷에서는 지정한 물체를 숨긴다. 단색은 투명 재질도 불투명하게 보여 줄 수 있다.
3. `report.json`의 `detail.shots`에서 각도와 파일명을 확인한다. 중심이 전체 범위를 벗어나거나, 숨길 메시가 없거나, 완전히 투명한 컷이 생기면 실패한다. 다른 부위가 찍히거나 일부가 잘린 경우는 직접 확인한다. `--no-render`와 함께 쓸 수 없다.
4. `passed`는 실행한 기술 검사의 결과다. `detail.visual_review`는 `required`로 남는다. [얼굴과 의상 검수](../knowledge/3d/character-surface.md)로 실제 이미지를 보고 별도 판정한다. `--export-glb`를 함께 쓰면 촬영 대상은 입력 모델이다. 최종 반출본은 그 파일을 다시 `--input`으로 지정한다.

### 뒷머리나 옷 사이가 비어 보일 때

예시는 머리 뒤쪽을 폭 0.3으로 확대하고 안쪽 메시 `Scalp`를 숨겨 대조한다. 실제 파일의 좌표와 이름을 먼저 확인한다.

```sh
blender --background --factory-startup --disable-autoexec --python-exit-code 1 --python scripts/blender/review.py -- --input ../skin.glb --out ../rear-01 --size 512 --detail 0 0.1 1.5 0.3 --detail-angle 180 0 --detail-orbit --detail-hide Scalp --scan-gaps
```

- `--detail-angle AZ EL`은 주 시점의 방위각과 고도(도)다. 기본은 정면 `0 0`, 후면은 `180 0`이다. 고도는 −90°보다 크고 90°보다 작아야 한다. 기본 정면은 `detail-front.png`, 바꾼 주 시점은 `detail-main.png`다.
- `--detail-orbit`은 주 시점에서 좌우 120°·160°와 반대편을 추가해 둘레 10방향을 촬영하고 주 방위각에서 고도 +35°·−35°도 찍는다. `--frame N`은 장면의 한 프레임을 선택한다. 다른 자세는 출력 폴더를 바꿔 반복하고 코드로 움직이는 캐릭터는 엔진에서 확인한다.
- `--scan-gaps`는 주 시점에만 적용한다. 조명은 유지하고 청록색 배경을 쓴 `detail-contrast.png`와 `detail.gap_scan.visible`을 추가한다. `--detail-hide`를 쓰면 대비 컷에서 해당 메시를 숨기고 `isolated` 수치도 추가한다. 다른 각도를 수치로 보려면 그 각도를 주 시점으로 잡는다.

| 보고서 항목 | 해석 |
|---|---|
| `enclosed_count`, `enclosed_pixels`, `largest_enclosed` | 광선이 아무 면에도 닿지 않고 상하좌우로 이어진 빈 영역 중 화면 테두리와 떨어진 영역의 수, 총 픽셀 수, 큰 영역 최대 8개의 범위다. 좌상단이 (0, 0)이고 검사 격자 한 변은 최대 512다. |
| `max_depth_step` | 인접한 두 광선이 처음 만난 표면까지의 거리 차 중 최댓값과 격자 위치다. 안쪽에 가려진 틈이나 정상적인 단차일 수 있다. 단위는 Blender 장면 기준이다. |
| `boundary_edges`, `back_facing_hits` | 물체별로 위치가 같은 정점을 합친 뒤 한 면만 쓰는 모서리 중 중점이 확대 폭 크기의 월드축 정육면체 안에 든 수와, 처음 뒷면에 닿은 광선 수다. |

광선은 재질 투명도와 뒷면 제거를 무시한다. 미실체화 인스턴스, 격자보다 작은 구멍, 화면 끝으로 이어진 틈은 놓칠 수 있다. 수치는 확인할 위치를 알려 준다. [부품별 진단](../knowledge/3d/character-surface.md)과 최종 재질을 함께 보고 의도한 여백을 보존한다.

## 결과 읽기

`report.json`에서 `passed`와 `errors`를 먼저 보고, `source`와 `reimport`의 치수, 삼각형, 메시별 UV 레이어 수, 재질, 이미지 크기, 뼈, 액션 프레임 범위를 대조한다. 예산 초과, 사라진 이미지, 내보내기 오류, 재임포트 후 삼각형 수 변화, 한 축의 크기가 1%와 0.0001 Blender 단위를 모두 초과해 달라진 경우 실패한다. 뼈대·액션·이미지 텍스처·재질은 해당 범주가 통째로 사라진 경우를 감지한다. 일부만 누락된 항목, 본 이름, 스킨 가중치, 애니메이션 루프, 피벗, 재질의 시각적 일치는 별도로 검토한다.

검사 실패 시 명령은 0이 아닌 종료 코드를 반환한다. 오류 후 남은 GLB는 배포하지 않는다. 입력 검사에서 실패하면 보고서가 없을 수 있다. 뷰어의 디스크 썸네일 캐시가 차단된 환경에서는 .blend 저장 중 썸네일 경고가 뜰 수 있으므로 파일 재개방 결과도 함께 확인한다.

측정 대상은 현재 프레임의 활성 뷰 레이어에서 보이고 렌더가 허용된 평가 메시다. 두께가 있는 곡선과 입체 글자에서 평가한 메시도 포함한다. `source.parts[].object_type`으로 원본 유형을 확인한다. 모디파이어의 뷰포트 설정과 내보내기 설정에 따라 값이 달라질 수 있다. `unmeasured_objects`, 미실체화 인스턴스(`instances`), 비활성 컬렉션과 메시 이외의 표현을 별도로 검토한다. 인스턴스가 감지되면 삼각형 제한 검사는 실패한다. 이미지 목록은 재질 노드에서 참조한 이미지 단위이며 미연결 노드를 포함할 수 있다. 액션은 파일 내 데이터 기준이고 재생 가능한 클립 수와 다를 수 있다. 드로콜과 프레임 시간은 게임 엔진에서 별도로 측정한다.

렌더는 Cycles CPU와 새 조명을 사용하며 투명 배경의 `front.png`(−Y), `side.png`(+X), `back.png`(+Y), `three-quarter.png`를 만든다. +Z가 위다. 원본 내 네 시점은 같은 정사영 배율을 공유한다. 모델별로 자동 맞춤하므로 다른 파일 사이의 실제 크기 변화는 `dimensions`와 `ortho_scale`도 확인한다. 검수용 조명이 실제 게임 셰이더와 조명을 재현하지는 않는다.

## 실제 Blender로 회귀 테스트

Node.js와 Blender가 모두 준비된 환경에서 실행한다. 출력 디렉터리의 상위 폴더는 존재해야 하고 마지막 디렉터리는 새 이름이어야 한다.

```sh
node scripts/blender/smoke.mjs blender ../blender-smoke-01
```

두 번째 인자 `blender`는 실행 파일 경로로 대체할 수 있다. 네 시점의 해상도와 서로 다른 이미지, GLB 재임포트, 원본 및 결과물 재사용 거부, 곡선 포함 삼각형 경계값과 초과, 컬렉션 복제 감지, 텍스처 초과, 뼈·액션 측정을 검사하고 생성물을 남긴다.
