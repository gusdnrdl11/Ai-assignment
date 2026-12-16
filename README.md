# Ai과제 · THE SWING

웹캠으로 방망이를 조준하고 스윙하는 PC용 3D 야구 타격 게임입니다. `THE_SWING_PRD_V2.1.md`와 `THE_SWING_FUNCTIONAL_SPEC_V1.2.md`를 기준으로 구현했습니다. 제공된 **Teachable Machine Pose 모델을 V1.0**으로 사용하며 추가 학습이나 재학습은 수행하지 않습니다.

점수·스트라이크·승패·종료 화면 없이 투구가 반복됩니다. 실제 게임 화면에는 관절선, 인식 확률, 목표 위치 예고 및 타격 결과 문구를 표시하지 않습니다.

![THE SWING 개발용 입력 화면](docs/screenshots/game-desktop.png)

## 실행

Node.js 24와 npm이 필요합니다.

```sh
npm ci
npm run dev
```

- 게임: <http://127.0.0.1:5173/>
- 개발용 입력: <http://127.0.0.1:5173/?dev=1>
- 카메라 유지 + Space 시험 입력: <http://127.0.0.1:5173/?testInput=1>
- 게임과 독립된 AI 인식 테스트: <http://127.0.0.1:5173/ai-test.html>
- 프로덕션 빌드: `npm run build`
- 빌드 미리보기: `npm run preview` → <http://127.0.0.1:4173/>

파일을 직접 열지 말고 서버 주소로 접속합니다. 웹캠은 localhost 또는 HTTPS에서 사용하며, 브라우저에서 카메라 권한을 허용합니다. 최신 Chrome 또는 Edge와 WebGL 하드웨어 가속을 권장합니다.

정식 모드는 경기장·실제 모델·웹캠과 첫 추론 워밍업이 모두 준비되면 시작합니다. 로딩 중 Space를 눌러도 준비 전에는 투구하지 않습니다. 카메라나 모델에 오류가 생기면 필요한 안내와 다시 연결 버튼을 표시합니다.

## 조작

| 모드 | 조작 |
|---|---|
| 웹캠 | 양 손목을 화면 안에 두고 손이나 몸을 움직여 연속 조준, 실제 스윙으로 타격 |
| 공통 | ESC: 일시정지/재개, Space: 시작 요청, 카메라 아래 −/+: 표시 크기만 조절 |
| 개발 전용 `?dev=1` | 타격존 위 마우스 또는 방향키: 조준, Space·Enter·타격존 클릭: 스윙 |
| 인식 분리 시험 `?testInput=1` | 카메라·AI를 유지한 채 Space로 명시적인 수동 타격 입력 |

일반 플레이의 Space는 시작 요청입니다. 위 시험 모드에서만 시작 후 Space가 타격 입력이 됩니다. 모델·카메라 실패 시 개발 모드로 자동 전환하지 않습니다. 탭을 떠나면 일시정지되며 돌아온 뒤 ESC로 재개합니다. `?testInput=1`은 마지막 표시 조준점(없으면 중앙)에 새로운 수동 입력 시각을 부여하므로 AI 인식·좌표 만료 문제와 거리·시간 판정을 구별할 수 있습니다. 자동으로 공을 따라 조준하지 않습니다.

웹캠은 거울처럼 표시됩니다. 준비/대기 라벨을 요구하지 않고 스윙이 아닌 유효 상반신 좌표에서 초기 손목 중심과 어깨 폭으로 조준 기준을 잡습니다. 몸 전체 변위를 그대로 반영합니다. 스윙 동안 직전 조준점을 고정하고, 이후 swing 확률 하강과 쿨다운으로 같은 동작의 중복 입력을 막습니다. 현재 손목이 가려져도 높은 스윙 확률은 이벤트가 되지만, 실제 충돌에는 만료되지 않은 직전 조준점이 필요합니다. 재연결 시 기준을 새로 잡고 리소스가 준비되면 복구하며 특정 자세를 기다리지 않습니다.

## 프로젝트 구조

```text
index.html
src/
  main.js                 준비·루프·일시정지·오류 복구·자원 수명 관리
  config.js               런타임 설정 읽기
  style.css               전체 화면·웹캠·9분할 타격존
  game/
    engine.js             DOM/AI와 독립된 상태·게임 시간·타격 판정
    trajectory.js         좌표 변환·4구종·일반/정확한 타격 궤적
  input/
    aim.js                관절 품질 검사·고정 기준점·연속 조준
    swing.js              확률 → 중복 없는 단일 스윙 이벤트
    controller.js         관절 조준·스윙 이벤트와 게임의 연결
    camera.js             MediaDevices 연결·해제
    developer.js          명시적인 개발용 마우스/키보드 입력
  ai/model.js             학습 모델과 PoseNet 로딩·한 번의 Pose 추론 재사용
  ai/preprocessing.js     비율·크롭·반전과 원본 관절 좌표 역변환
  ai/diagnostics.js       모델·확률·지연·타격 입력 콘솔 진단
  ai-test.js, ai-test.css 독립 AI 인식 비교 페이지
  render/scene.js         Three.js 경기장·로봇·방망이·공
public/
  config/game.json        인식·감도·판정·시간 설정
  models/
    manifest.json         현재 모델 버전·경로·전처리·원본 SHA256
    v1.0/                 제공받은 model.json, metadata.json, weights.bin
    posenet/              동일 사이트에서 제공하는 공식 PoseNet 기본 가중치
scripts/
  prepare-model.mjs       학습된 Export를 변경 없이 버전 폴더로 복사
  fetch-posenet.mjs       공식 PoseNet 기본 가중치 다운로드(개발 준비용)
  verify-model.mjs        배포 대상 모델 SHA256 검증
tests/
  *.test.js              순수 게임·조준·스윙·연결 단위 테스트
  browser/               Playwright 실제 브라우저 테스트
  fixtures/              출처를 명시한 정지 이미지 실행 검증 표본
docs/ACCEPTANCE.md         수용 기준과 검증 결과·실기 확인 항목
docs/MOTION_DIAGNOSIS.md   인식 실패 원인·실제 측정·변경 근거
ai-test.html              독립 테스트 진입점
.github/workflows/pages.yml
AGENTS.md                 이후 개발·유지보수 지침
```

기존 원본 학습 데이터와 `my-pose-model/`은 수정하지 않습니다. 대용량 원본 데이터와 원본 모델 폴더는 Git에서 제외하며 배포에 필요한 모델 복사본과 소규모 테스트 표본만 포함합니다.

## AI 입력과 게임 판정의 경계

1. 모델 어댑터가 원본 영상의 비율을 보존해 고정 크기 캔버스로 구성합니다. 미리보기 크기 조절은 이 입력에 영향을 주지 않습니다.
2. **동일한 PoseNet 추론 한 번**에서 관절 좌표와 특징 벡터를 얻습니다. 제공된 분류기가 특징 벡터로 `non_swing`과 `swing` 확률을 출력합니다.
3. 조준은 신뢰도 높은 손목·어깨와 고정 초기 기준점으로 계산합니다. 스윙 잠금 상태가 아니면 불확실한 분류에서도 유효 좌표를 갱신합니다. 최신 어깨 위치를 매번 빼서 몸 전체 움직임을 제거하지 않습니다. 하체 관절은 앱의 입력 조건이 아닙니다.
4. 최초 고확률 스윙은 준비 자세 없이 이벤트가 됩니다. 이후에는 swing 확률 하강·인식 임계값·쿨다운으로 한 동작당 한 번만 생성합니다. 잘못된 분류 벡터나 일시적 추적 실패로 재무장하지 않습니다. 현재 관절 품질과 분류 이벤트 자격을 분리합니다.
5. 게임은 촬영 프레임의 **게임 시각**, 공 ID, 이벤트 ID, 직전 유효 조준점으로 시간과 거리를 판정합니다. AI가 목표 위치나 타격 결과를 결정하지 않습니다.

공의 타격 평면은 가로·세로 3인 정사각형이며 논리 좌표는 0~1입니다. 같은 좌표 변환을 궤적·충돌·방망이·화면 투영에 사용하므로 칸 경계를 넘어도 허용 거리 이내면 타격할 수 있습니다. 9개 칸은 투구 목표 선정용이며 조준을 칸 중심으로 스냅하지 않습니다.

비동기 결과는 입력을 취득한 시각과 공 ID를 유지합니다. 결과 수신 시각으로 타격 시점을 대체하거나 지연을 두 번 빼지 않습니다. 무효 스윙은 현재 투구를 종료하지 않습니다. 유예가 지난 미판정 공만 실패가 확정됩니다. 일시정지 이전 결과는 폐기합니다.

웹캠 프레임과 관절 좌표는 메모리에서만 처리하며 저장·서버 전송하지 않습니다. TensorFlow.js 런타임, 분류기, PoseNet 기본 가중치를 정적 사이트에서 함께 제공하므로 추론에 외부 AI 서비스가 필요하지 않습니다.

## 설정

`public/config/game.json`을 수정하면 게임 코드를 변경하지 않고 조정할 수 있습니다.

| 설정 | 기본값 |
|---|---|
| `ai.swingThreshold` / `releaseThreshold` / `releaseFrames` | swing ≥ 0.75 / swing ≤ 0.45 / 2회 |
| `ai.cooldown` | 0.25초 |
| `input.jointConfidence` / `emaAlpha` | 0.5 / 0.35 |
| `input.sensitivityX` / `sensitivityY` | 각 0.5: 초기 어깨 폭 ±1에서 전체 범위 |
| `input.mirror` | true: 미러 미리보기와 조준 방향 일치 |
| `game.aimMaxAge`, `input.aimMaxAge` | 0.65초 |
| `game.hitWindow` / `collisionRadius` | ±0.20초 / 논리 거리 0.17 |
| `game.perfectWindow` / `perfectRadius` | ±0.06초 / 논리 거리 약 0.0667 |
| `game.inferenceGrace` | 타격 구간 종료 후 0.60초 |
| `game.pitchDurations` | 직구 0.85, 커브 1.2, 슬라이더 1.0, 체인지업 1.4초 |
| `ai.inputSize` / `maxFps` | 400 / 최대 초당 15회 |
| `ai.preprocessing.fit` / `mirror` | contain / false: 원본 범위 유지·추론 반전 없음 |
| `ai.diagnostics.enabled` / `intervalMs` | true / 500ms: 개발자 콘솔에만 출력 |

거리 값은 0~1 논리 평면 기준입니다. 만료 설정을 바꾸면 입력과 게임의 `aimMaxAge`를 함께 조정합니다. 모션 후속 수정에서 느린 추론에 맞춰 허용치를 넓혔으나 실제 PC에 맞춘 초기 튜닝값입니다. `releaseThreshold`는 이전 non_swing 확률과 달리 **swing의 하강 기준**입니다. 구종별 비행 시간·궤적과 정확한 타격 기준은 유지했습니다.

설정·모델 선택 JSON은 브라우저 캐시를 사용하지 않고 읽습니다. GitHub Pages의 기본 캐시 때문에 이전 임계값이나 모델 경로가 남지 않도록 하며, 변경 뒤에는 페이지를 새로 고칩니다.

## 모델 교체

V1.0 원본의 실제 클래스 이름은 `non_swing`, `swing`입니다. 클래스 순서가 아니라 이름으로 확률을 대응합니다. `model.json`의 가중치 참조와 원본 metadata를 보존합니다.

현재와 호환되는 학습 완료 **Teachable Machine Pose** Export를 준비한 다음:

```sh
node scripts/prepare-model.mjs "새로운_모델_폴더" v1.1
npm run verify:model
npm run test:browser
npm run build
```

이 명령은 새 버전 폴더를 만들고 `public/models/manifest.json`의 경로를 변경합니다. 기존 버전 폴더가 있으면 덮어쓰지 않고 중단합니다. 이전 manifest를 별도로 보관하면 그 경로와 해시로 복원해 되돌릴 수 있습니다. `v1.0` 대신 새 버전을 사용하세요. 검증 명령은 현재 manifest가 선택한 분류기와 PoseNet·참조 가중치를 검사합니다.

- 라벨 이름이 바뀌면 `public/config/game.json`의 `ai.classes`를 metadata의 실제 이름으로 맞춥니다.
- 입력 방향·맞춤 방식은 `ai.preprocessing`이 manifest 기본값보다 우선합니다. 기본값은 원본 비율·전체 범위를 유지하는 contain과 반전 없음입니다. 비교용 cover는 중앙 크롭, stretch는 늘리기입니다. 관절은 역변환으로 원본 영상 기준으로 복원한 후 조준용 미러를 한 번 적용합니다. metadata에는 학습 당시 반전·크롭이 없어 일치를 단정할 수 없습니다.
- PoseNet 구조·해상도·배율이 달라지면 그 metadata와 호환되는 기본 가중치도 함께 제공하고 manifest의 `poseNetModel` 경로를 갱신합니다. 게임 판정 코드에는 변경이 필요하지 않습니다.
- 다른 형식의 이미지 분류기, TFLite 모델 또는 임의 관절 모델을 이 어댑터에 바로 넣을 수는 없습니다. 현재 Export와 호환되는 Pose 모델 교체가 지원 범위입니다.
- 원본 학습 데이터에는 연속 유사 프레임과 임시 라벨이 포함될 수 있습니다. 정지 이미지에서 확률이 나오는 것과 실제 웹캠에서 조준·복귀를 스윙으로 오인식하지 않는 것은 별도 검증입니다. 재학습은 이 개발 범위에 포함하지 않습니다.

## 테스트

```sh
npm run verify:model
npm test
npm run test:browser
npm run build
```

Windows에서는 설치된 Edge를 사용합니다. 다른 환경에서는 먼저 다음을 실행합니다.

```sh
npx playwright install --with-deps chromium
```

브라우저 테스트는 가상 카메라를 사용합니다. 실제 사용자 웹캠 영상을 수집하거나 저장하지 않습니다. 실제 V1.0 가중치를 불러와 정지 표본으로 17개 관절과 두 클래스 확률을 계산하고 반복 추론 후 텐서 수를 검사하는 테스트도 포함합니다. 그 테스트는 모델 정확도 점수가 아닙니다.

브라우저 검사는 개발 서버 외에 프로덕션 빌드를 만든 뒤 `http://127.0.0.1:4173/Ai-assignment/`에서도 실제 모델을 실행합니다. 테스트 동안 5173·4173 포트를 사용합니다. 배포 빌드의 첫 추론은 로딩 단계에서 워밍업하므로 초기 GPU 준비 시간이 게임 중 추론 타임아웃으로 처리되지 않습니다.

상세 실행 결과와 수용 기준의 검증 범위는 [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)에 기록합니다. 선택 기능인 효과음·결과별 NPC 반응은 구현 범위에서 생략했습니다.

기준 버전 `46c64d7`은 **단위 77개·브라우저 12개** 및 원격 배포 검사를 통과했습니다. 후속 AI 수정의 결과는 [모션 진단 보고서](docs/MOTION_DIAGNOSIS.md)에 구분해 기록합니다. 실제 사람이 웹캠으로 조준·스윙하는 정확도와 물리 장치 탈착 검사는 별도로 남아 있습니다.

후속 수정 검증: **단위 93개 통과**, 브라우저 전체 22개 및 실제 모델 독립 페이지 1개 추가 실행 통과(총 23개 확인). V1.0 가중치와 경기장·NPC·투구 코드·기존 화면 파일은 유지했습니다.

## AI 문제 분리 검사

`ai-test.html`에서 모델을 불러온 뒤 카메라를 연결하거나 로컬 이미지를 선택합니다. 원본 영상과 **실제로 추론한 캔버스**, metadata 라벨, 확률, 이벤트·차단 사유, 평균/p95 추론 시간을 확인합니다. 카메라 없이도 로컬 이미지를 분석할 수 있습니다. 반전·contain/cover/stretch·임계값 변경은 해당 페이지에서만 적용되며 게임 설정 파일을 덮어쓰지 않습니다.

Chrome/Edge 개발자 콘솔을 열고 `[THE SWING]`으로 필터링합니다.

- `model-ready`: 실제 클래스, 모델 경로, 전처리·백엔드·로딩/워밍업.
- `sample`: swing/nonSwing 확률, 원본·입력 크기, 추론/프레임 간격, 상반신 신뢰도, 조준 갱신·게이트·프레임 폐기 사유.
- `hit-input`: AI 또는 시험 키의 이벤트 발생 여부와 `hitAccepted`/`hitReason`.

확률이 낮거나 대기에서 높으면 전처리·촬영 범위·모델 학습 분포를 확인합니다. 확률은 높지만 이벤트가 없으면 `gateReason`/`dropReason`, 이벤트가 있지만 맞지 않으면 `invalid-aim`, `stale-aim`, `outside-window`, `outside-radius`, `late-result`를 확인합니다. 원인과 측정 한계는 [상세 보고서](docs/MOTION_DIAGNOSIS.md)에 기록했습니다. 영상·원시 관절 좌표는 콘솔이나 서버에 저장하지 않습니다.

## GitHub Pages

Vite `base: './'`를 사용하므로 저장소 이름이 바뀌어도 하위 경로에서 정적 자원을 읽습니다. `main`에 push하면 워크플로가 모델 검사·단위 테스트·브라우저 테스트·빌드를 수행하고 `dist/`를 Pages에 배포합니다.

저장소: [gusdnrdl11/Ai-assignment](https://github.com/gusdnrdl11/Ai-assignment). 설명과 이 README에는 **Ai과제**를 표시합니다.

배포 주소는 <https://gusdnrdl11.github.io/Ai-assignment/>이며 [GitHub Actions 실행](https://github.com/gusdnrdl11/Ai-assignment/actions/workflows/pages.yml)이 성공한 뒤 접속할 수 있습니다. Pages의 Source는 **GitHub Actions**를 사용합니다. 웹캠은 배포된 HTTPS 페이지에서 권한을 허용해 사용합니다.

## 문제 해결

- 카메라 거부: 주소 표시줄의 사이트 권한을 허용한 뒤 다시 연결합니다.
- 장치 없음/사용 중: 연결과 다른 앱의 점유를 확인합니다. 실제 연결 해제 시 게임은 멈추고, 재연결 후 리소스 준비가 끝나면 특정 자세 없이 복구합니다. 사용자가 직접 멈췄던 상태는 유지합니다.
- 일시적인 관절 미검출: 마지막 방망이 위치는 보이지만 오래된 조준점으로는 타격하지 않습니다. 투구는 계속됩니다.
- 모델 로딩 실패: 배포된 manifest·model·metadata·참조 bin·PoseNet 파일의 경로를 확인하고 `npm run verify:model`을 실행합니다.
- 추론이 오래 멈춤: 다시 연결은 이전 추론과 겹치지 않도록 페이지를 다시 열어 WebGL 문맥을 초기화할 수 있습니다.
- 투영/화면 문제: 최신 WebGL 브라우저와 하드웨어 가속을 확인합니다. 창 크기와 웹캠 표시 크기는 AI 좌표계를 변경하지 않습니다.

라이브러리·기본 가중치·테스트 이미지의 출처는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 기록했습니다. 이후 작업 지침은 [AGENTS.md](AGENTS.md)를 따릅니다.
