import './style.css';
import { loadConfig } from './config.js';
import { GameEngine } from './game/engine.js';
import { StadiumScene } from './render/scene.js';
import { Camera } from './input/camera.js';
import { MotionController, validPose } from './input/controller.js';
import { DeveloperInput } from './input/developer.js';

const $ = id => document.getElementById(id);
const developer = new URLSearchParams(location.search).get('dev') === '1';

function status(title, detail, retry = false) {
  $('status-overlay').hidden = false;
  $('status-title').textContent = title;
  $('status-detail').textContent = detail;
  $('retry').hidden = !retry;
  $('loading-mark').hidden = retry;
}

async function bootstrap() {
  const config = await loadConfig();
  let scene;
  const engine = new GameEngine(config.game, { releasePosition: () => scene.getReleasePosition() });
  scene = new StadiumScene($('stadium'), config);
  const motion = new MotionController(config, engine);
  const devInput = developer ? new DeveloperInput($('strike-zone'), engine, config) : null;
  const camera = developer ? null : new Camera($('camera'), () => disconnect());
  let model = null;
  let needsModelReload = false;
  let disposed = false;
  let epoch = 0;
  let settingUp = false;
  let inference = null;
  let inferenceStarted = 0;
  let nextInference = 0;
  let ready = false;
  let recovering = false;
  let recoveryFrames = 0;
  let resumeAfterRecovery = false;
  let error = false;
  let raf = 0;
  let lastWallTime = performance.now();
  let cameraWidth = 208;

  const aim = () => developer ? devInput.snapshot() : motion.aim.snapshot();
  const resize = () => {
    const zoneRect = $('strike-zone').getBoundingClientRect();
    scene.resize({ zoneRect, width: innerWidth, height: innerHeight });
  };
  const observer = new ResizeObserver(resize);
  observer.observe($('strike-zone'));
  window.addEventListener('resize', resize);
  resize();

  function pause(reason) {
    if (engine.state !== 'PAUSED') engine.pause(reason);
    epoch++;
    motion.reset();
    devInput?.reset();
    $('pause-overlay').hidden = error || engine.state !== 'PAUSED';
  }

  function disconnect() {
    if (disposed || error) return;
    resumeAfterRecovery = engine.state !== 'PAUSED';
    error = true;
    ready = false;
    recovering = false;
    camera?.stop();
    pause('camera');
    status('카메라 연결이 끊겼어요', '카메라를 확인한 뒤 다시 연결해 주세요.', true);
  }

  async function setup() {
    if (settingUp || disposed) return;
    // A timed-out WebGL call cannot be cancelled safely in the same context.
    if (error && inference) { location.reload(); return; }
    settingUp = true;
    $('retry').disabled = true;
    status('경기장을 준비하고 있어요', developer ? '개발용 입력을 준비하고 있습니다.' : '카메라 연결을 허용해 주세요.');
    try {
      if (!developer) {
        const results = await Promise.allSettled([
          (async () => {
            if (needsModelReload) { model?.dispose(); model = null; needsModelReload = false; }
            if (!model?.model) {
              const { PoseModel } = await import('./ai/model.js');
              model = new PoseModel(config.ai);
              await model.load();
            }
          })(),
          camera.stream?.active ? Promise.resolve() : camera.connect(),
        ]);
        if (disposed) { model?.dispose(); return; }
        const failed = results.findIndex(result => result.status === 'rejected');
        if (failed >= 0) {
          const issue = results[failed].reason;
          if (developer) console.error(issue);
          const message = failed === 0 ? '모델을 불러오지 못했어요' : '카메라를 연결하지 못했어요';
          const help = failed === 0 ? '연결 상태를 확인한 뒤 다시 시도해 주세요.' : issue.name === 'NotAllowedError' ? '브라우저에서 카메라 권한을 허용한 뒤 다시 연결해 주세요.' : issue.name === 'NotFoundError' ? '사용할 수 있는 카메라가 있는지 확인해 주세요.' : '다른 앱의 카메라 사용을 확인한 뒤 다시 연결해 주세요.';
          error = true;
          ready = false;
          status(message, help, true);
          return;
        }
        if (!camera.stream?.active || !camera.stream.getVideoTracks().some(track => track.readyState === 'live')) {
          error = true;
          ready = false;
          status('카메라 연결이 끊겼어요', '카메라를 확인한 뒤 다시 연결해 주세요.', true);
          return;
        }
        const video = $('camera');
        document.querySelector('.camera-frame').style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
      }
      ready = true;
      error = false;
      epoch++;
      engine.setReady(true);
      if (engine.state === 'PAUSED' && camera) {
        motion.reset({ calibration: true });
        recoveryFrames = 0;
        recovering = true;
        status('카메라를 다시 맞추고 있어요', '움직임이 확인되면 이어서 진행합니다.');
      } else {
        $('status-overlay').hidden = true;
      }
      lastWallTime = performance.now();
      if (document.hidden) pause('visibility');
    } catch (issue) {
      error = true;
      ready = false;
      status('게임을 준비하지 못했어요', '연결 상태를 확인한 뒤 다시 시도해 주세요.', true);
      if (developer) console.error(issue);
    } finally {
      settingUp = false;
      $('retry').disabled = false;
    }
  }

  function infer(wallTime) {
    if (developer || !ready || error || !model?.model || inference || wallTime < nextInference || (engine.state === 'PAUSED' && !recovering)) return;
    if ($('camera').readyState < 2) return;
    const frame = { frameTime: engine.time, pitchId: engine.pitch?.id };
    const capturedEpoch = epoch;
    inferenceStarted = wallTime;
    nextInference = wallTime + 1000 / config.ai.maxFps;
    inference = model.predict($('camera')).then(prediction => {
      if (disposed || capturedEpoch !== epoch || !ready || error) return;
      if (recovering) {
        const valid = validPose(prediction.pose, config.input.jointConfidence);
        recoveryFrames = valid && prediction.nonSwing >= config.ai.releaseThreshold ? recoveryFrames + 1 : 0;
        if (recoveryFrames >= config.ai.releaseFrames) {
          motion.aim.update(prediction.pose, engine.time);
          recovering = false;
          epoch++;
          if (resumeAfterRecovery && !document.hidden) engine.resume();
          $('status-overlay').hidden = true;
          $('pause-overlay').hidden = engine.state !== 'PAUSED';
        }
      } else if (engine.state !== 'PAUSED') motion.process(prediction, frame);
    }).catch(issue => {
      if (disposed || capturedEpoch !== epoch) return;
      resumeAfterRecovery = engine.state !== 'PAUSED';
      error = true;
      ready = false;
      needsModelReload = true;
      pause('model');
      status('움직임 인식을 다시 연결해 주세요', '잠시 후 다시 연결해 주세요.', true);
      if (developer) console.error(issue);
    }).finally(() => { inference = null; });
  }

  const keydown = event => {
    if (event.repeat) return;
    if (event.code === 'Space' && !/INPUT|BUTTON|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) { event.preventDefault(); engine.requestStart(); }
    if (event.code !== 'Escape' || !ready || error || recovering) return;
    event.preventDefault();
    if (engine.state === 'PAUSED') {
      epoch++;
      motion.reset();
      devInput?.reset();
      engine.resume();
      $('pause-overlay').hidden = true;
      lastWallTime = performance.now();
    } else pause('user');
  };
  const visibility = () => { if (document.hidden && ready && !error) pause('visibility'); };
  const smaller = () => { cameraWidth = Math.max(126, cameraWidth - 24); document.documentElement.style.setProperty('--camera-width', `${cameraWidth}px`); };
  const larger = () => { cameraWidth = Math.min(304, cameraWidth + 24); document.documentElement.style.setProperty('--camera-width', `${cameraWidth}px`); };
  window.addEventListener('keydown', keydown);
  document.addEventListener('visibilitychange', visibility);
  $('retry').addEventListener('click', setup);
  $('camera-smaller').addEventListener('click', smaller);
  $('camera-larger').addEventListener('click', larger);

  function loop(wallTime) {
    if (disposed) return;
    const delta = Math.max(0, (wallTime - lastWallTime) / 1000);
    lastWallTime = wallTime;
    engine.tick(delta);
    devInput?.tick(delta);
    if (inference && !error && wallTime - inferenceStarted > config.ai.inferenceTimeout * 1000) {
      resumeAfterRecovery = engine.state !== 'PAUSED';
      error = true;
      ready = false;
      pause('model');
      status('움직임 인식이 지연되고 있어요', '잠시 후 다시 연결해 주세요.', true);
    }
    infer(wallTime);
    scene.update(engine, aim());
    raf = requestAnimationFrame(loop);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    epoch++;
    cancelAnimationFrame(raf);
    camera?.dispose();
    devInput?.dispose();
    observer.disconnect();
    window.removeEventListener('resize', resize);
    window.removeEventListener('keydown', keydown);
    document.removeEventListener('visibilitychange', visibility);
    $('retry').removeEventListener('click', setup);
    $('camera-smaller').removeEventListener('click', smaller);
    $('camera-larger').removeEventListener('click', larger);
    if (inference) inference.finally(() => model?.dispose()); else model?.dispose();
    scene.dispose();
    window.removeEventListener('pagehide', dispose);
  }
  window.addEventListener('pagehide', dispose);

  if (developer) {
    document.body.classList.add('dev');
    $('dev-label').hidden = false;
    window.__swingDev = { engine, scene, input: devInput, motion, config, dispose, resize, pause, snapshot: () => ({ time: engine.time, state: engine.state, pitch: engine.pitch, aim: aim(), metrics: scene.metrics }) };
  }
  engine.requestStart();
  raf = requestAnimationFrame(loop);
  await setup();
}

bootstrap().catch(issue => {
  status('경기장을 열지 못했어요', '최신 브라우저에서 하드웨어 가속을 확인하고 다시 열어 주세요.', true);
  $('retry').addEventListener('click', () => location.reload(), { once: true });
  if (developer) console.error(issue);
});
