import { inputLayout, originalPoint } from './preprocessing.js';

const labelKey = name => typeof name === 'string' ? name.trim().toLocaleLowerCase('en-US') : '';

/** Class identity comes from metadata, never the export's array order. */
export function resolveSwingLabel(labels, configuredName = 'Swing') {
  if (!Array.isArray(labels) || labels.length < 2 || labels.some(name => !labelKey(name))
    || new Set(labels.map(labelKey)).size !== labels.length) throw new Error('모델의 클래스 이름을 확인해 주세요.');
  const swingLabel = labels.find(name => labelKey(name) === labelKey(configuredName));
  if (!swingLabel) throw new Error('모델에서 Swing 클래스를 찾지 못했습니다. 클래스 설정을 확인해 주세요.');
  return swingLabel;
}

export function classifierProbabilities(predictions, labels, swingLabel) {
  const probabilities = new Map(predictions?.map(value => [labelKey(value.className), value.probability]));
  const values = labels.map(name => probabilities.get(labelKey(name)));
  const classifierValid = probabilities.size === labels.length
    && values.every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    && values.reduce((total, value) => total + value, 0) > Number.EPSILON;
  const swing = probabilities.get(labelKey(swingLabel));
  return {
    classifierValid, swing,
    nonSwing: classifierValid ? labels.reduce((total, name, index) => total + (labelKey(name) === labelKey(swingLabel) ? 0 : values[index]), 0) : NaN,
    classProbabilities: Object.fromEntries(labels.map((name, index) => [name, values[index]])),
  };
}

function assetUrl(path) {
  return new URL(import.meta.env.BASE_URL + path, window.location.href).href;
}

async function json(path) {
  const response = await fetch(assetUrl(path), { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`모델 파일을 불러오지 못했습니다 (${response.status}).`);
  return response.json();
}

export class PoseModel {
  constructor(config) {
    this.config = config;
    this.model = null;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = config.inputSize;
    this.context = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  async load() {
    const loadingStarted = performance.now();
    this.manifest = await json(this.config.manifest);
    if (this.manifest.runtime !== 'teachable-machine-pose') throw new Error('지원하는 Pose 모델 형식이 아닙니다.');
    const metadata = await json(this.manifest.directory + 'metadata.json');
    this.metadata = metadata;
    this.preprocessing = {
      fit: this.manifest.preprocessing?.fit || (this.manifest.preprocessing?.preserveAspect === false ? 'stretch' : 'contain'),
      mirror: this.manifest.preprocessing?.mirror ?? false,
      background: this.manifest.preprocessing?.padding || '#000000',
      ...this.config.preprocessing,
    };
    this.swingLabel = resolveSwingLabel(metadata.labels, this.config.classes?.swing);
    const [tf, posenet, tmPose] = await Promise.all([
      import('@tensorflow/tfjs'), import('@tensorflow-models/posenet'), import('@teachablemachine/pose'),
    ]);
    await tf.ready();
    this.tf = tf;
    const results = await Promise.allSettled([
      tf.loadLayersModel(assetUrl(this.manifest.directory + 'model.json')),
      posenet.load({ ...metadata.modelSettings.posenet, modelUrl: assetUrl(this.manifest.poseNetModel) }),
    ]);
    if (results.some(result => result.status === 'rejected')) {
      for (const result of results) if (result.status === 'fulfilled') result.value.dispose();
      throw new Error('모델을 준비하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    this.model = new tmPose.CustomPoseNet(results[0].value, results[1].value, metadata);
    if (this.model.model.outputs[0]?.shape?.at(-1) !== metadata.labels.length) {
      this.dispose();
      throw new Error('모델 출력 수와 metadata 클래스 수가 일치하지 않습니다.');
    }
    // Compile first-use GPU kernels while the game is still loading. Otherwise
    // a slow first frame can trip the gameplay inference watchdog prematurely.
    const warmupStarted = performance.now();
    try { await this.predict(this.canvas); } catch (error) { this.dispose(); throw error; }
    this.loadTiming = { loadMs: performance.now() - loadingStarted, warmupMs: performance.now() - warmupStarted, backend: tf.getBackend() };
    return this;
  }

  setPreprocessing(settings) {
    const candidate = { ...this.preprocessing, ...settings };
    inputLayout(1, 1, this.canvas.width, candidate.fit);
    if (typeof candidate.mirror !== 'boolean') throw new Error('Mirror must be a boolean');
    this.preprocessing = candidate;
  }

  async predict(source) {
    if (!this.model) throw new Error('Pose model is not ready');
    const started = performance.now();
    const width = source.videoWidth || source.naturalWidth || source.width;
    const height = source.videoHeight || source.naturalHeight || source.height;
    if (!width || !height || ('readyState' in source && source.readyState < 2)) return { pose: null, swing: 0, nonSwing: 0, classifierValid: false, diagnostics: { reason: 'source-not-ready', inferenceMs: 0, sourceWidth: width, sourceHeight: height } };
    const size = this.canvas.width;
    const preprocessing = { ...this.preprocessing };
    const layout = inputLayout(width, height, size, preprocessing.fit);
    const ctx = this.context;
    ctx.fillStyle = preprocessing.background;
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    if (preprocessing.mirror) { ctx.translate(size, 0); ctx.scale(-1, 1); }
    ctx.drawImage(source, layout.x, layout.y, layout.width, layout.height);
    ctx.restore();
    // One PoseNet pass supplies both keypoints and the trained classifier features.
    const poseStarted = performance.now();
    const { pose, posenetOutput } = await this.model.estimatePose(this.canvas, false);
    const poseFinished = performance.now();
    const predictions = await this.model.predict(posenetOutput);
    const finished = performance.now();
    const probabilities = classifierProbabilities(predictions, this.metadata.labels, this.swingLabel);
    // Normalize against the full original frame, excluding letterbox margins.
    const normalized = pose && { ...pose, keypoints: pose.keypoints.map(point => ({
      ...point,
      position: originalPoint(point.position, layout, preprocessing.mirror),
    })) };
    return {
      pose: normalized, swing: probabilities.swing, nonSwing: probabilities.nonSwing, classifierValid: probabilities.classifierValid,
      diagnostics: {
        swingLabel: this.swingLabel, classProbabilities: probabilities.classProbabilities,
        inferenceMs: finished - started, poseMs: poseFinished - poseStarted, classifierMs: finished - poseFinished,
        sourceWidth: width, sourceHeight: height, inputWidth: size, inputHeight: size,
        sourceTime: Number.isFinite(source.currentTime) ? source.currentTime : null,
        preprocessing, backend: this.tf.getBackend(),
      },
    };
  }

  dispose() {
    if (this.model) {
      this.model.model.dispose(); // TM's dispose() only disposes the PoseNet trunk.
      this.model.dispose();
      this.model = null;
    }
    this.canvas.width = this.canvas.height = 0;
  }
}
