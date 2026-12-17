import './style.css';
import { loadConfig } from './config.js';
import { GameEngine } from './game/engine.js';
import { StadiumScene } from './render/scene.js';
import { Camera } from './input/camera.js';
import { MotionController } from './input/controller.js';
import { DeveloperInput } from './input/developer.js';
import { DiagnosticLogger } from './ai/diagnostics.js';

const $ = id => document.getElementById(id);
const developer = new URLSearchParams(location.search).get('dev') === '1';
const useAI = !developer || new URLSearchParams(location.search).get('ai') === '1';
const testSpace = developer || new URLSearchParams(location.search).get('testInput') === '1';

function status(title, detail, retry = false) {
  $('status-overlay').hidden = false;
  $('status-title').textContent = title;
  $('status-detail').textContent = detail;
  $('retry').hidden = !retry;
  $('loading-mark').hidden = retry;
}

async function bootstrap() {
  const config = await loadConfig();
  const diagnostics = new DiagnosticLogger({ ...config.ai.diagnostics, tag: developer ? 'dev' : 'game' });
  let scene;
  const engine = new GameEngine(config.game, { releasePosition: () => scene.getReleasePosition() });
  scene = new StadiumScene($('stadium'), config);
  const motion = new MotionController(config, engine);
  const devInput = developer ? new DeveloperInput($('strike-zone'), engine, config, event => diagnostics.event(event)) : null;
  const camera = useAI ? new Camera($('camera'), () => disconnect()) : null;
  let model = null;
  let needsModelReload = false;
  let disposed = false;
  let epoch = 0;
  let settingUp = false;
  let inference = null;
  let inferenceStarted = 0;
  let nextInference = 0;
  let ready = false;
  let lastCaptureWallTime = null;
  let keyboardSequence = 0;
  let lastKeyboardSwing = -Infinity;
  let resumeAfterRecovery = false;
  let error = false;
  let raf = 0;
  let lastWallTime = performance.now();
  let cameraWidth = 208;

  const aim = () => engine.aimPosition();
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
      if (useAI) {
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
          console.error('[THE SWING][setup:error]', issue);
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
        // Resources, not a required preparation/waiting pose, control recovery.
        if (resumeAfterRecovery && !document.hidden) engine.resume();
      }
      $('status-overlay').hidden = true;
      $('pause-overlay').hidden = engine.state !== 'PAUSED';
      if (model) diagnostics.modelReady(model);
      if (config.ai.diagnostics?.enabled) console.info('[THE SWING][input-policy]', { swingThreshold: config.ai.swingThreshold, releaseSwingThreshold: config.ai.releaseThreshold, releaseDurationMs: config.ai.releaseDuration * 1000, cooldownMs: config.ai.cooldown * 1000, autoAim: true, inferenceGraceMs: config.game.inferenceGrace * 1000, hitWindowMs: config.game.hitWindow * 1000, perfectWindowMs: config.game.perfectWindow * 1000, collisionRadius: config.game.collisionRadius, testSpace });
      lastWallTime = performance.now();
      if (document.hidden) pause('visibility');
    } catch (issue) {
      error = true;
      ready = false;
      status('게임을 준비하지 못했어요', '연결 상태를 확인한 뒤 다시 시도해 주세요.', true);
      console.error('[THE SWING][setup:error]', issue);
    } finally {
      settingUp = false;
      $('retry').disabled = false;
    }
  }

  function infer(wallTime) {
    if (!useAI || !ready || error || !model?.model || inference || wallTime < nextInference || engine.state === 'PAUSED') return;
    if ($('camera').readyState < 2) return;
    const captureWallTime = performance.now();
    const frameIntervalMs = lastCaptureWallTime === null ? null : captureWallTime - lastCaptureWallTime;
    lastCaptureWallTime = captureWallTime;
    const frame = { frameTime: engine.time, pitchId: engine.pitch?.id, inputEpoch: engine.inputEpoch };
    const arrivalTime = engine.pitch?.arrivalTime;
    const capturedEpoch = epoch;
    inferenceStarted = captureWallTime;
    nextInference = wallTime + 1000 / config.ai.maxFps;
    inference = model.predict($('camera')).then(prediction => {
      if (disposed) return;
      const timing = { frameTime: frame.frameTime, resultTime: engine.time, pitchId: frame.pitchId, currentPitchId: engine.pitch?.id, arrivalTime, swingArrivalOffsetMs: Number.isFinite(arrivalTime) ? (frame.frameTime - arrivalTime) * 1000 : null, captureWallTimeMs: captureWallTime, completedWallTimeMs: performance.now(), frameIntervalMs, measuredInferenceMs: performance.now() - captureWallTime };
      if (capturedEpoch !== epoch || !ready || error || engine.state === 'PAUSED') {
        diagnostics.sample(prediction, { ...timing, eventEmitted: false, dropReason: 'stale-or-paused-frame' });
        return;
      }
      motion.process(prediction, frame);
      diagnostics.sample(prediction, { ...timing, ...motion.lastDiagnostic });
      if (motion.lastDiagnostic?.eventEmitted) diagnostics.event({ source: 'ai', ...timing, ...motion.lastDiagnostic });
    }).catch(issue => {
      if (disposed || capturedEpoch !== epoch) return;
      resumeAfterRecovery = engine.state !== 'PAUSED';
      error = true;
      ready = false;
      needsModelReload = true;
      pause('model');
      status('움직임 인식을 다시 연결해 주세요', '잠시 후 다시 연결해 주세요.', true);
      console.error('[THE SWING][inference:error]', issue);
    }).finally(() => { inference = null; });
  }

  const keydown = event => {
    if (event.repeat) return;
    if (event.code === 'Space' && !/INPUT|BUTTON|SELECT|TEXTAREA/.test(document.activeElement?.tagName)) {
      event.preventDefault();
      if (!engine.started) engine.requestStart();
      else if (testSpace && ready && !error && engine.state !== 'PAUSED') {
        if (developer) devInput.swing('space');
        else if (engine.time - lastKeyboardSwing >= config.ai.cooldown) {
          lastKeyboardSwing = engine.time;
          const swingId = `test-space-${++keyboardSequence}`;
          const result = engine.swing({ id: swingId, pitchId: engine.pitch?.id, frameTime: engine.time, resultTime: engine.time, inputEpoch: engine.inputEpoch });
          diagnostics.event({ source: 'test-space', swingId, frameTime: engine.time, eventEmitted: true, hitAccepted: result.accepted, hitReason: result.reason, autoAim: true });
        }
      }
    }
    if (event.code !== 'Escape' || !ready || error) return;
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
    if (inference && !error && performance.now() - inferenceStarted > config.ai.inferenceTimeout * 1000) {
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
    window.__swingDev = { engine, scene, input: devInput, motion, diagnostics, config, dispose, resize, pause, snapshot: () => ({ time: engine.time, state: engine.state, pitch: engine.pitch, aim: aim(), metrics: scene.metrics, ai: { enabled: useAI, loaded: Boolean(model?.model), labels: model?.metadata?.labels, preprocessing: model?.preprocessing, inputSize: config.ai.inputSize, cameraWidth: $('camera').videoWidth, cameraHeight: $('camera').videoHeight, lastDiagnostic: motion.lastDiagnostic, latest: diagnostics.latest } }) };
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
