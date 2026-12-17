# Ai과제 · THE SWING

배트가 공의 예상 도착 위치로 자동 이동하고, 사용자는 스윙 타이밍에 집중하는 PC용 3D 야구 타격 게임입니다. 2026-12-17 최종 사용자 요청이 PRD/기능명세서의 기존 신체 조준 요구보다 우선합니다. 로우폴리 경기장·NPC 디자인·투구 애니메이션·네 구종·웹캠 크기 조절·ESC·반복 플레이·정적 배포 구조를 유지합니다.

점수·스트라이크·승패·종료 화면·타격 결과 문구는 없습니다. 제공된 V1.0 모델을 유지하며 재학습하지 않았습니다. 실제 웹캠 인식 정확도는 아직 검증하지 않았습니다.

현재 상태는 **기능 개발 종료·사용자 수동 배포 대기**입니다. `main`에 push하면 검증·빌드가 실행되고, 실제 배포는 사용자가 Actions에서 직접 시작합니다.

## 문서 안내

| 문서 | 역할 |
|---|---|
| [PRD](THE_SWING_PRD_V2.1.md) | 현재 제품 목표·기능 범위·제외 사항 |
| [기능명세서](THE_SWING_FUNCTIONAL_SPEC_V1.2.md) | 현재 동작·설정·입력/판정 계약 |
| [수용 검증](docs/ACCEPTANCE.md) | 실행한 검사와 실제 웹캠·배포 미검증 항목 |
| [AI 진단](docs/MOTION_DIAGNOSIS.md) | 모델 점검·문제 원인·남은 한계 |
| [작업 내역](docs/CHANGELOG.md) | 완료한 작업별 목적·변경·검증 설명 |
| [개발 지침](AGENTS.md) / [외부 자원 출처](THIRD_PARTY_NOTICES.md) | 유지보수 규칙·라이선스 |

## 실행과 조작

Node.js 24와 npm을 사용합니다.

```sh
npm ci
npm run dev
```

| 주소 | 용도 |
|---|---|
| <http://127.0.0.1:5173/> | 실제 카메라·AI 게임 |
| <http://127.0.0.1:5173/?dev=1> | 카메라 없이 게임 타격 시험 |
| <http://127.0.0.1:5173/?dev=1&ai=1> | 실제 카메라·AI와 클릭/Enter 입력을 함께 진단 |
| <http://127.0.0.1:5173/?testInput=1> | 카메라·AI를 유지하며 Space 시험 입력 |
| <http://127.0.0.1:5173/ai-test.html> | 기존 독립 AI 비교 페이지 |

- 배트 위치는 모든 모드에서 자동으로 이동합니다. 몸·손목·마우스·방향키로 위치를 조작하지 않습니다.
- 실제 모드는 스윙 동작, 개발 모드는 타격존 클릭·Enter·Space로 타격합니다. 일반 모드 Space는 시작 요청만 합니다.
- ESC는 일시정지/재개, 카메라 아래 −/+는 표시 크기만 바꿉니다. 탭을 떠나면 멈추고 돌아와 ESC로 재개합니다.
- 모델·카메라·첫 추론 워밍업이 준비되어야 실제 모드가 시작합니다. 오류 시 재시도하며 개발 입력으로 자동 대체하지 않습니다.
- 영상은 localhost 또는 HTTPS에서 사용합니다. 권한을 허용하고 웹캠 안에 스윙 팔이 들어오는지 확인하세요. 미리보기는 거울 표시이고 AI 입력은 기본적으로 반전하지 않습니다.

## 구현과 설정

모든 조작·판정·인식·이력 설정은 `public/config/game.json`, 모델 선택은 `public/models/manifest.json`에서 관리합니다.

| 설정 | 현재 값 |
|---|---|
| `game.autoAimDuration` | 릴리스 후 최대 0.4초, 가장 이른 타격 구간 전에 이동 완료 |
| `game.hitWindow` / `collisionRadius` | 도착 전후 0.3초 / 논리 거리 0.48 |
| `game.perfectWindow` / `perfectRadius` | 도착 전후 0.1초 / 논리 거리 0.15 |
| `game.inferenceGrace` | 타격 구간 종료 후 0.6초 |
| `ai.swingThreshold` / `releaseThreshold` | Swing ≥0.75 발생 / Swing <0.45 해제 시작 |
| `ai.releaseDuration` / `cooldown` | 연속 해제 0.3초 / 최소 0.45초 |
| `ai.inputSize` / `maxFps` | 400×400 / 최대 초당 15회, 실제 속도는 장치에 따라 다름 |
| `ai.preprocessing.fit` / `mirror` | contain / false |
| `render.history.duration` / `fadeDuration` | 표본·원형 표시 수명 2.2초 / 마지막 0.8초 페이드 |
| `render.history.opacity` / `trailLength` / `sampleInterval` | 0.55 / 최대 48점 / 0.025초 |
| `render.swingDuration` / `swingAngle` | 0.3초 / 1.8 rad |
| `game.pitchDurations` | 직구 0.85·커브 1.2·슬라이더 1.0·체인지업 1.4초, 기존값 유지 |

타격 평면은 가로·세로 3이며 논리 좌표는 0~1입니다. 거리는 칸 ID가 아닌 실제 같은 평면 좌표로 계산합니다. 일반 반경 0.48은 월드 거리 1.44에 해당합니다. 실제 NPC의 높은 릴리스에서 낮은 커브를 300ms 늦게 쳤을 때의 거리 약 0.4612도 허용하도록 조정했습니다. 정확한 타격은 시간·거리 두 조건을 모두 만족해야 합니다.

자동 조준은 실제 투구 경로의 예상 도착 좌표까지 부드럽게 이동할 뿐 타격하지 않습니다. 유효한 사용자 입력이 있을 때만 스윙 애니메이션과 판정이 실행됩니다. 촬영 시각·pitchId·epoch로 판정하고, 지연된 타격은 화면에 보이는 현재 공 위치에서 외야 궤적을 시작해 되감기를 막습니다. 이른/늦은 타이밍으로 속도·높이·방향·이동 거리를 바꾸며 세부 값은 `game.hitPhysics`에 있습니다. 유예 종료 시 기존 통과 연출도 끝났으면 MISS를 거쳐 즉시 정리할 수 있습니다.

실제 경로의 잔상과 도착/타격 위치의 공 크기 원형 표시는 성공·실패 모두 적용됩니다. 새 투구에서 이전 이력을 초기화하고 하나의 궤적 버퍼와 원형 표시를 재사용합니다. 예전 `input` 조준 설정과 `src/input/aim.js`는 게임의 활성 입력 경로에서 사용하지 않습니다.

## AI 점검

현재 활성 모델의 실제 클래스는 **`non_swing`, `swing` 두 개**입니다. metadata의 이름으로 Swing을 찾아 연결하므로 `Swing`, `Others`나 기존 3클래스 모델의 배열 순서에 의존하지 않습니다. 나머지 클래스의 합계는 진단에만 사용합니다. 대기·준비·관절 품질·신체 조준을 게임 조건으로 사용하지 않습니다.

Swing 확률이 기준을 넘으면 최초 입력부터 한 번 발생합니다. 다시 입력하려면 해제 확률 미만이 연속 유지되고 쿨다운도 지나야 합니다. 잠깐의 확률 하강·잘못된 벡터·이전 공/일시정지의 비동기 결과로 재무장하지 않습니다. AI 상태와 무관하게 자동 투구는 이어집니다. 카메라/모델 자원 자체의 오류는 기존 오류 복구 절차를 사용합니다.

개발자 콘솔에서 `[THE SWING]`으로 필터링하세요. `?dev=1&ai=1`에서는 다음도 확인할 수 있습니다.

```js
window.__swingDev.snapshot().ai
window.__swingDev.diagnostics.latest
```

모델 로딩·실제 라벨·원본/입력 크기·전처리·Swing 확률·FPS·추론 단계 시간·수집/완료 시각·공 도착 시각 차이·게이트 이유·타격 함수의 수락/거절 사유를 제공합니다. 영상·원시 관절 좌표는 저장하거나 외부로 전송하지 않습니다. 웹캠은 640×480을 요청하며 실제 협상 해상도는 진단에서 확인합니다. 모델 입력은 미리보기 크기와 독립된 400×400 contain입니다. 학습 크롭/반전은 metadata에 없어 일치를 단정하지 않습니다.

실제 웹캠 Swing 확률이 낮은 원인은 모델 학습 분포·촬영 범위·전처리일 수 있으며 현재 검증으로 해결했다고 판단할 수 없습니다. 상세 근거는 [MOTION_DIAGNOSIS.md](docs/MOTION_DIAGNOSIS.md)를 참고하세요.

## 새로운 모델 교체

사용자가 직접 학습·검증한 호환 Teachable Machine **Pose** Export의 `model.json`, `metadata.json`, `weights.bin`을 새 폴더에 준비합니다. 클래스는 `Swing`, `Others`입니다.

```sh
node scripts/prepare-model.mjs "새로운_모델_폴더" v1.1
npm run verify:model
npm run test:browser
npm run build
```

스크립트는 파일 바이트를 보존해 `public/models/v1.1/`에 복사하고 manifest의 경로·라벨·해시를 갱신합니다. 기존 버전 폴더는 덮어쓰지 않습니다. 현재 `swing` 설정은 대소문자를 구분하지 않아 새 `Swing`과 연결되며 `Others` 설정은 필요하지 않습니다. 다른 이름을 쓰면 `ai.classes.swing`과 준비 명령의 네 번째 인자를 해당 이름으로 맞춥니다.

PoseNet 구조·해상도·배율이 다르면 호환 기본 가중치도 별도 제공하고 manifest의 `poseNetModel`을 맞춥니다. 추론 전처리는 `ai.preprocessing`에서 맞추세요. 원본 학습 폴더와 기존 V1.0은 삭제하거나 수정하지 않습니다. 새 모델의 실제 로딩·출력·반복 텐서 수·사람 웹캠 인식은 교체 후 다시 검증해야 합니다.

## 검증

작업별 설명과 관련 파일은 [작업 내역](docs/CHANGELOG.md), 자동·수동·미실행 구분은 [수용 검증](docs/ACCEPTANCE.md)을 참고하세요.

```sh
npm ci
npm run verify:model
npm test
npm run test:browser
npm run build
```

2026-12-17 기능 개선 단계에서 **단위 98개·브라우저 26개·모델 해시·빌드 통과**, 이후 배포 준비 단계에서 **하위 경로 브라우저 검사 2개 추가 통과**를 확인했습니다. Windows Playwright는 설치된 Edge를 사용합니다. 다른 환경에서는 먼저 `npx playwright install --with-deps chromium`을 실행합니다. 브라우저 테스트는 가상 카메라·제어된 확률과 실제 V1.0 정지 이미지 추론을 구분합니다. 실제 모델로 17개 관절·두 확률·반복 텐서 수를 확인했으며 사람의 동작 정확도 점수가 아닙니다.

직접 확인할 항목은 실제 웹캠 스윙/복귀의 한 동작 한 입력, 촬영 범위·장치별 FPS/지연, 관대한 타격의 체감, 일반/정확한 타구 차이, 늦은 타격·잔상/원형 표시, ESC와 카메라 크기 조절입니다. 특히 아주 늦은 추론 결과는 공이 카메라 뒤로 지난 뒤 처리될 수 있어 실제 PC에서 유예·임계값을 조정해야 합니다. 되감기는 방지했지만 실제 장치에서의 연출/인식 튜닝은 남아 있습니다.

## 배포

개발 서버는 `/`, 빌드·미리보기의 기본 base는 `/Ai-assignment/`입니다. `npm run build` 후 `npm run preview`를 실행하고 <http://127.0.0.1:4173/Ai-assignment/>에서 확인합니다. Actions는 `configure-pages`가 제공한 실제 `base_path`를 `VITE_BASE_PATH`로 전달하므로 저장소 경로 또는 커스텀 도메인에 맞춰 빌드합니다.

1. GitHub 저장소의 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 설정합니다.
2. 검토한 변경사항을 `main`에 push합니다. 검증 → 빌드 → `dist` 모델/PoseNet 해시 검사 → 아티팩트 업로드까지 실행하며, **deploy 작업은 건너뜁니다**.
3. 사용자가 배포할 시점에 **Actions → Validate and manually deploy THE SWING → Run workflow → Branch: main**을 직접 실행합니다. 검증·빌드를 다시 통과한 뒤 Pages에 배포합니다. 워크플로 파일은 [.github/workflows/pages.yml](.github/workflows/pages.yml)입니다.
4. 배포 성공 후 <https://gusdnrdl11.github.io/Ai-assignment/>에 접속합니다. Pages의 **Enforce HTTPS**를 확인하고 카메라 권한을 허용합니다. HTTPS에서는 브라우저 내부의 기존 카메라·AI 로직을 사용하며 별도 서버나 키는 필요하지 않습니다.

배포 준비 검증: `npm run build` 성공, public 정적 자원 **11개**가 `dist`에 동일한 바이트로 복사됨, V1.0의 model/metadata/weights와 PoseNet 참조 가중치 SHA256 일치. 하위 경로의 실제 모델·가상 카메라와 기존 진단 페이지 브라우저 검사 **2개 통과**. 경기장은 코드로 생성하며 별도 그래픽/효과음 파일 참조는 없습니다. 배포 준비·문서 정리 단계에서는 게임·디자인·모델을 수정하지 않았습니다. 현재 릴리스의 원격 배포와 실제 HTTPS 실사용 검증은 사용자에게 남아 있습니다.

실제 HTTPS 사이트의 카메라 권한·AI 추론·정적 자원 404 여부는 배포 후 직접 확인해야 합니다. 학습 데이터·node_modules·캐시·인증 정보는 커밋하지 않습니다. 설정 근거: [Vite GitHub Pages 안내](https://vite.dev/guide/static-deploy.html#github-pages), [configure-pages 출력 정의](https://github.com/actions/configure-pages/blob/main/action.yml).

라이브러리·기본 가중치·테스트 표본 출처는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)를 따릅니다.
