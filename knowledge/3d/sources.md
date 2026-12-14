# 원전과 적용 범위

아래 자료는 기능을 구현하거나 의심스러운 결과를 다시 확인할 때 펼친다. 다른 엔진의 개념을 빌려도 좌표계, 기본 단위, 축, 매개변수 이름은 현재 프로젝트에서 확인한다. 각 스킬의 예제 수치는 실험 시작점이다.

## 형태, 동작, 부착

- [Blender · Weight Paint Options](https://docs.blender.org/manual/en/5.3/sculpt_paint/weight_paint/tool_settings/options.html)에서 뼈 사이 영향도와 자동 정규화가 어떻게 작동하는지 확인한다. 팔꿈치가 찌그러지면 영향을 주는 뼈와 가중치를 따로 조사한다.
- [Blender · Motion Paths](https://docs.blender.org/manual/en/latest/animation/motion_paths.html)로 발, 손, 꼬리의 궤적을 확인한다. 포즈를 바꾼 뒤에는 경로 계산을 갱신한다.
- [Epic · Skeletal Mesh Sockets](https://dev.epicgames.com/documentation/en-us/unreal-engine/skeletal-mesh-sockets-in-unreal-engine)는 장착점과 뼈 사이의 기준을 정할 때 쓴다. 다른 엔진에서는 이에 대응하는 로컬 변환과 빈 노드를 찾는다.
- [Epic · Vehicle Art Setup](https://dev.epicgames.com/documentation/en-us/unreal-engine/vehicle-art-setup-in-unreal-engine)은 바퀴 중심과 회전축, 움직이는 부품의 변형 분리를 검토하는 자료다. 우주선은 프로젝트의 추진축과 도킹 기준을 우선한다.

## 환경, 공간, 카메라

- [Unity · Creative Core Prototyping](https://learn.unity.com/project/creative-core-prototyping)에서 단순한 모형으로 먼저 공간을 시험하는 과정을 참고한다. 이동 제약은 실제 플레이어 컨트롤러로 확인한다.
- [Blender · Cameras](https://docs.blender.org/manual/en/latest/render/cameras.html?highlight=lens+type)는 원근, 직교, 렌즈와 시야각을 맞출 때 쓴다.
- [Three.js · InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html)에서 반복 물체의 배치와 경계 부피 갱신을 확인한다. 잔디가 카메라 각도에 따라 통째로 사라지면 변환과 움직임을 포함한 경계부터 확인한다.

## 빛, 표면, 셰이더

- [W3C · 상대 휘도](https://www.w3.org/TR/WCAG22/#dfn-relative-luminance)와 [대비율](https://www.w3.org/TR/WCAG22/#dfn-contrast-ratio)의 식은 sRGB 화면의 두 지점을 비교할 때 쓴다. 이 계산만으로 움직이는 게임 전체의 접근성을 판정할 수는 없다.
- [Three.js · Color Management](https://threejs.org/manual/pages/color-management.html)는 색상 데이터와 수치 데이터의 구분, 조명 계산과 화면 출력 변환을 확인하는 기준이다.
- [Blender · glTF 2.0](https://docs.blender.org/manual/en/latest/addons/scene_gltf2.html)에서 지원하는 재질 구성, 거칠기와 금속성 채널, 애니메이션 전송 범위를 확인한다.
- [Three.js · ShaderMaterial](https://threejs.org/docs/pages/ShaderMaterial.html)은 WebGL 사용자 셰이더가 받는 기본 속성과 갱신하는 입력값을 확인할 때 쓴다.
- [Three.js · WebGLRenderer](https://threejs.org/docs/pages/WebGLRenderer.html)에서 출력 색 공간, 톤 매핑, 여러 렌더 패스의 통계 집계 범위를 확인한다.

## 연출과 접근성

- [Microsoft · Xbox Accessibility Guideline 117](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/117)은 카메라와 화면의 비자발적 움직임을 줄이고 중요한 정보를 남기는 방법을 다룬다.
- [Microsoft · Xbox Accessibility Guideline 118](https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/118)은 번쩍임과 반복 무늬를 검토하는 기준이다. 화면 녹화나 정지 이미지 몇 장만으로 광과민성 안전을 판정하지 않는다.
