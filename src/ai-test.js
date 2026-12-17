import './ai-test.css';
import { loadConfig } from './config.js';
import { PoseModel } from './ai/model.js';
import { DiagnosticLogger } from './ai/diagnostics.js';
import { Camera } from './input/camera.js';
import { SwingGate, validClassifierProbabilities } from './input/swing.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'load-model', 'connect-camera', 'stop', 'status', 'image-file', 'analyze-image', 'reset-settings',
  'fit', 'mirror', 'swing-threshold', 'release-threshold', 'release-duration', 'cooldown',
  'raw-video', 'raw-image', 'raw-placeholder', 'model-input', 'model-placeholder',
  'source-state', 'source-size', 'model-input-size', 'preprocessing-state', 'settings-state',
  'swing-value', 'non-swing-value', 'swing-bar', 'non-swing-bar', 'event-count', 'gate-state', 'gate-reason',
  'inference-time', 'stage-time', 'frame-interval', 'timing-stats', 'sample-count',
  'model-version', 'model-labels', 'model-path', 'pose-path', 'backend',
].map(id => [id, byId(id)]));
const settings = ['fit', 'mirror', 'swing-threshold', 'release-threshold', 'release-duration', 'cooldown'];
const joints = ['leftShoulder', 'rightShoulder', 'leftWrist', 'rightWrist'];
const listeners = new AbortController();
const logger = new DiagnosticLogger({ enabled: true, intervalMs: 1000, tag: 'AI test' });
const camera = new Camera(ui['raw-video'], () => stop('카메라 연결이 끊겼습니다. 다시 연결해 주세요.', true));
const timings = [];
let config;
let model = null;
let modelLoading = false;
let cameraConnecting = false;
let cameraRunning = false;
let disposed = false;
let epoch = 0;
let sourceEpoch = 0;
let cameraEpoch = 0;
let modelAwaitingDisposal = null;
let raf = null;
let inFlight = false;
let lastStarted = -Infinity;
let lastFrameTime = null;
let image = null;
let imageUrl = null;
let imageRequested = false;
let mode = 'idle';
let gate = null;
let eventCount = 0;

function listen(target, event, callback) {
  target.addEventListener(event, callback, { signal: listeners.signal });
}

function status(message, error = false) {
  ui.status.textContent = message;
  ui.status.dataset.error = String(error);
}

function updateButtons() {
  ui['load-model'].disabled = !config || modelLoading || Boolean(model) || disposed;
  ui['load-model'].textContent = modelLoading ? '모델 준비 중…' : model ? '모델 준비 완료' : '모델 불러오기';
  ui['connect-camera'].disabled = !config || cameraConnecting || cameraRunning || disposed;
  ui['connect-camera'].textContent = cameraConnecting ? '카메라 연결 중…' : '카메라 연결';
  ui.stop.disabled = disposed || !(cameraRunning || cameraConnecting || inFlight || imageRequested);
  ui['analyze-image'].disabled = disposed || !model || !image;
}

function resetGate() {
  if (!config) return;
  gate = new SwingGate({ ...config.ai,
    swingThreshold: Number(ui['swing-threshold'].value),
    releaseThreshold: Number(ui['release-threshold'].value),
    releaseDuration: Number(ui['release-duration'].value) / 1000,
    cooldown: Number(ui.cooldown.value) / 1000,
  });
  eventCount = 0;
  ui['event-count'].textContent = '0';
  ui['gate-state'].textContent = '새 입력 대기';
  ui['gate-reason'].textContent = '—';
  timings.length = 0;
  lastFrameTime = null;
  ui['timing-stats'].textContent = '—';
  ui['sample-count'].textContent = '0';
}

function showPreprocessing(preprocessing) {
  if (!preprocessing) return;
  ui['preprocessing-state'].textContent = `${preprocessing.fit} · 좌우 반전 ${preprocessing.mirror ? '켜짐' : '꺼짐'} · 배경 ${preprocessing.background || preprocessing.padding || '#000000'}`;
}

function populateSettings() {
  const preprocessing = model?.preprocessing || config.ai.preprocessing || {};
  ui.fit.value = preprocessing.fit || 'contain';
  ui.mirror.checked = Boolean(preprocessing.mirror);
  ui['swing-threshold'].value = config.ai.swingThreshold;
  ui['release-threshold'].value = config.ai.releaseThreshold;
  ui['release-duration'].value = config.ai.releaseDuration * 1000;
  ui.cooldown.value = config.ai.cooldown * 1000;
  showPreprocessing({ ...preprocessing, fit: ui.fit.value, mirror: ui.mirror.checked });
}

function invalidate() {
  epoch += 1;
  imageRequested = false;
  if (raf !== null) cancelAnimationFrame(raf);
  raf = null;
  lastStarted = -Infinity;
  lastFrameTime = null;
}

function stop(message = '입력과 추론을 중지했습니다. 모델은 이미지 비교에 계속 사용할 수 있습니다.', error = false) {
  invalidate();
  sourceEpoch += 1;
  cameraEpoch += 1;
  cameraRunning = false;
  camera.stop();
  mode = 'idle';
  ui['source-state'].textContent = '중지됨';
  status(message, error);
  updateButtons();
}

function modelInfo() {
  const manifest = model.manifest;
  ui['model-version'].textContent = `${manifest.name || 'Pose model'} / ${manifest.version}`;
  ui['model-labels'].textContent = model.metadata.labels.join(' → ');
  ui['model-path'].textContent = new URL(import.meta.env.BASE_URL + manifest.directory + 'model.json', window.location.href).pathname;
  ui['pose-path'].textContent = new URL(import.meta.env.BASE_URL + manifest.poseNetModel, window.location.href).pathname;
  ui.backend.textContent = model.tf?.getBackend() || '첫 추론 후 표시';
  showPreprocessing(model.preprocessing);
}

async function loadModel() {
  if (disposed || model || modelLoading || !config) return;
  modelLoading = true;
  updateButtons();
  status('모델과 실제 가중치를 불러오고 있습니다.');
  const loadingModel = new PoseModel(config.ai);
  try {
    await loadingModel.load();
    if (disposed) { loadingModel.dispose(); return; }
    model = loadingModel;
    model.setPreprocessing({ fit: ui.fit.value, mirror: ui.mirror.checked });
    modelInfo();
    logger.modelReady(model);
    status(cameraRunning ? '카메라 추론 중입니다.' : '모델 준비 완료. 카메라를 연결하거나 로컬 이미지를 분석하세요.');
    queueCameraFrame();
  } catch (error) {
    loadingModel.dispose();
    if (!disposed) status(`모델 로딩 실패: ${error.message}`, true);
  } finally {
    modelLoading = false;
    if (!disposed) updateButtons();
  }
}

async function connectCamera() {
  if (disposed || cameraRunning || cameraConnecting || !config) return;
  invalidate();
  sourceEpoch += 1;
  const connectionEpoch = ++cameraEpoch;
  cameraConnecting = true;
  mode = 'camera';
  ui['raw-image'].hidden = true;
  ui['raw-video'].hidden = false;
  resetGate();
  updateButtons();
  status('카메라 권한과 연결을 확인하고 있습니다.');
  try {
    await camera.connect();
    if (disposed || connectionEpoch !== cameraEpoch) { camera.stop(); return; }
    cameraRunning = true;
    ui['raw-placeholder'].hidden = true;
    ui['source-state'].textContent = '웹캠';
    ui['source-size'].textContent = `${ui['raw-video'].videoWidth} × ${ui['raw-video'].videoHeight}`;
    status(model ? '카메라 추론 중입니다.' : '카메라 연결 완료. 모델을 불러오면 추론이 시작됩니다.');
    queueCameraFrame();
  } catch (error) {
    if (!disposed && connectionEpoch === cameraEpoch) stop(`카메라 연결 실패: ${error.message}`, true);
  } finally {
    cameraConnecting = false;
    if (!disposed) updateButtons();
  }
}

function queueCameraFrame() {
  if (!disposed && cameraRunning && model && raf === null) raf = requestAnimationFrame(cameraFrame);
}

function cameraFrame(now) {
  raf = null;
  if (disposed || !cameraRunning || !model) return;
  if (inFlight || now - lastStarted < 1000 / config.ai.maxFps || ui['raw-video'].readyState < 2) {
    queueCameraFrame();
    return;
  }
  lastStarted = now;
  void infer(ui['raw-video'], 'camera');
}

function number(value, digits = 1) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function renderPrediction(prediction, frameTime, elapsedMs, source) {
  const diagnostic = prediction.diagnostics || {};
  const intervalMs = lastFrameTime === null ? null : (frameTime - lastFrameTime) * 1000;
  lastFrameTime = frameTime;
  const inferenceMs = Number.isFinite(diagnostic.inferenceMs) ? diagnostic.inferenceMs : elapsedMs;
  timings.push(inferenceMs);
  if (timings.length > 120) timings.shift();
  const sorted = [...timings].sort((a, b) => a - b);
  const mean = timings.reduce((total, value) => total + value, 0) / timings.length;
  const p95 = sorted[Math.ceil(sorted.length * .95) - 1];
  ui['inference-time'].textContent = `${number(inferenceMs)} ms`;
  ui['stage-time'].textContent = `${number(diagnostic.poseMs)} / ${number(diagnostic.classifierMs)} ms`;
  ui['frame-interval'].textContent = source === 'image' ? '정지 이미지' : intervalMs === null ? '첫 프레임' : `${number(intervalMs)} ms`;
  ui['timing-stats'].textContent = `${number(mean)} / ${number(p95)} ms`;
  ui['sample-count'].textContent = String(timings.length);
  ui.backend.textContent = diagnostic.backend || model.tf?.getBackend() || '알 수 없음';
  for (const [key, probability] of [['swing', prediction.swing], ['non-swing', prediction.nonSwing]]) {
    ui[`${key}-value`].textContent = Number.isFinite(probability) ? `${(probability * 100).toFixed(2)}%` : '—';
    ui[`${key}-bar`].value = Number.isFinite(probability) ? probability : 0;
  }
  for (const part of joints) {
    const point = prediction.pose?.keypoints?.find(point => point.part === part);
    byId(`joint-${part}`).textContent = Number.isFinite(point?.score) ? `${(point.score * 100).toFixed(1)}%` : '미검출';
  }
  // Recognition is independent of aiming confidence and game collision rules.
  const valid = prediction.classifierValid !== false && validClassifierProbabilities(prediction.swing, prediction.nonSwing);
  const output = gate.update({ swing: prediction.swing, nonSwing: prediction.nonSwing, valid, frameTime });
  if (output.triggered) {
    eventCount += 1;
    logger.event({ type: 'swing', eventCount, frameTime, source, gate: output });
  }
  ui['event-count'].textContent = String(eventCount);
  ui['gate-state'].textContent = output.triggered ? '새 스윙 이벤트' : output.armed ? '발생 가능' : output.latched ? '스윙 유지 · 재발생 잠금' : '해제·쿨다운 대기';
  ui['gate-reason'].textContent = output.reason || '대기';
  logger.sample(prediction, { source, frameIntervalMs: intervalMs, gate: output });
  const input = model.canvas;
  if (input?.width && input?.height) {
    ui['model-input'].width = input.width;
    ui['model-input'].height = input.height;
    ui['model-input'].getContext('2d').drawImage(input, 0, 0);
    ui['model-input'].hidden = false;
    ui['model-placeholder'].hidden = true;
    ui['model-input-size'].textContent = `${input.width} × ${input.height}`;
  }
  if (diagnostic.sourceWidth && diagnostic.sourceHeight) ui['source-size'].textContent = `${diagnostic.sourceWidth} × ${diagnostic.sourceHeight}`;
  showPreprocessing(diagnostic.preprocessing || model.preprocessing);
}

async function infer(source, sourceKind) {
  if (disposed || inFlight || !model) return;
  inFlight = true;
  const inferenceEpoch = epoch;
  const startedAt = performance.now();
  const frameTime = startedAt / 1000;
  updateButtons();
  try {
    const prediction = await model.predict(source);
    if (disposed || inferenceEpoch !== epoch) return;
    renderPrediction(prediction, frameTime, performance.now() - startedAt, sourceKind);
    if (sourceKind === 'image') status('이미지 분석 완료. 전처리를 바꾸면 같은 이미지를 다시 비교합니다.');
  } catch (error) {
    if (!disposed && inferenceEpoch === epoch) stop(`추론 실패: ${error.message}`, true);
  } finally {
    inFlight = false;
    if (modelAwaitingDisposal) {
      modelAwaitingDisposal.dispose();
      modelAwaitingDisposal = null;
    }
    if (!disposed) {
      updateButtons();
      if (imageRequested) runRequestedImage();
      else queueCameraFrame();
    }
  }
}

async function chooseImage() {
  const file = ui['image-file'].files?.[0];
  if (!file || disposed) return;
  stop('로컬 이미지를 준비하고 있습니다.');
  const imageEpoch = sourceEpoch;
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  image = null;
  imageUrl = URL.createObjectURL(file);
  const loadingUrl = imageUrl;
  const selected = new Image();
  selected.src = loadingUrl;
  try {
    await selected.decode();
    if (disposed || sourceEpoch !== imageEpoch) return;
    image = selected;
    mode = 'image';
    ui['raw-image'].src = loadingUrl;
    ui['raw-image'].hidden = false;
    ui['raw-video'].hidden = true;
    ui['raw-placeholder'].hidden = true;
    ui['source-state'].textContent = '로컬 이미지';
    ui['source-size'].textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
    resetGate();
    status(model ? '이미지 준비 완료. 이미지 분석을 누르세요.' : '이미지 준비 완료. 먼저 모델을 불러오세요.');
  } catch {
    if (!disposed && sourceEpoch === imageEpoch) status('이미지를 읽지 못했습니다. 지원되는 이미지 파일을 선택해 주세요.', true);
  } finally {
    if (!disposed) updateButtons();
  }
}

function requestImage() {
  if (disposed || !image || !model) return;
  if (mode !== 'image' || cameraRunning || cameraConnecting) {
    stop('이미지를 분석하고 있습니다.');
    mode = 'image';
    ui['raw-video'].hidden = true;
    ui['raw-image'].hidden = false;
    ui['source-state'].textContent = '로컬 이미지';
    resetGate();
  }
  imageRequested = true;
  runRequestedImage();
}

function runRequestedImage() {
  if (!imageRequested || inFlight || disposed || !model || !image) return;
  imageRequested = false;
  status('이미지를 분석하고 있습니다.');
  void infer(image, 'image');
}

function applySettings() {
  if (!config || disposed) return;
  const controls = ['swing-threshold', 'release-threshold', 'release-duration', 'cooldown'];
  if (!controls.every(id => ui[id].value !== '' && ui[id].checkValidity()) || Number(ui['release-threshold'].value) >= Number(ui['swing-threshold'].value)) {
    ui['settings-state'].textContent = '값을 확인하세요. 해제 확률은 스윙 발생 확률보다 낮아야 합니다.';
    return;
  }
  invalidate();
  model?.setPreprocessing({ fit: ui.fit.value, mirror: ui.mirror.checked });
  resetGate();
  showPreprocessing(model?.preprocessing || { fit: ui.fit.value, mirror: ui.mirror.checked });
  ui['settings-state'].textContent = '테스트 설정 적용됨 · 게임 설정 파일에는 저장하지 않습니다.';
  if (mode === 'image' && image && model) requestImage();
  else queueCameraFrame();
}

function resetSettings() {
  if (!config || disposed) return;
  if (model) model.setPreprocessing({ fit: config.ai.preprocessing?.fit || 'contain', mirror: Boolean(config.ai.preprocessing?.mirror) });
  populateSettings();
  applySettings();
  ui['settings-state'].textContent = '현재 게임의 설정값으로 복원했습니다. 변경은 이 페이지에만 적용됩니다.';
}

function dispose() {
  if (disposed) return;
  stop('페이지를 종료했습니다.');
  disposed = true;
  camera.dispose();
  listeners.abort();
  if (imageUrl) URL.revokeObjectURL(imageUrl);
  imageUrl = null;
  image = null;
  ui['raw-image'].removeAttribute('src');
  const currentModel = model;
  model = null;
  // In-flight TF work must finish before its tensors can be safely disposed.
  if (currentModel) {
    if (inFlight) modelAwaitingDisposal = currentModel;
    else currentModel.dispose();
  }
  ui['model-input'].width = ui['model-input'].height = 0;
  updateButtons();
}

listen(ui['load-model'], 'click', loadModel);
listen(ui['connect-camera'], 'click', connectCamera);
listen(ui.stop, 'click', () => stop());
listen(ui['image-file'], 'change', chooseImage);
listen(ui['analyze-image'], 'click', requestImage);
listen(ui['reset-settings'], 'click', resetSettings);
for (const id of settings) listen(ui[id], 'change', applySettings);
listen(document, 'visibilitychange', () => { if (document.hidden) stop('탭이 숨겨져 입력과 추론을 중지했습니다. 카메라를 다시 연결해 주세요.'); });
listen(window, 'pagehide', dispose);

try {
  config = await loadConfig();
  if (!disposed) {
    populateSettings();
    resetGate();
    for (const id of [...settings, 'reset-settings']) ui[id].disabled = false;
    status('모델 불러오기와 카메라 연결을 각각 시작할 수 있습니다.');
    updateButtons();
  }
} catch (error) {
  if (!disposed) status(`설정 로딩 실패: ${error.message}`, true);
}
