function assetUrl(path) {
  return new URL(import.meta.env.BASE_URL + path, window.location.href).href;
}

async function json(path) {
  const response = await fetch(assetUrl(path), { signal: AbortSignal.timeout(30000) });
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
    this.manifest = await json(this.config.manifest);
    if (this.manifest.runtime !== 'teachable-machine-pose') throw new Error('지원하는 Pose 모델 형식이 아닙니다.');
    const metadata = await json(this.manifest.directory + 'metadata.json');
    const labels = Object.values(this.config.classes);
    if (metadata.labels?.length !== 2 || !labels.every(name => metadata.labels.includes(name))) {
      throw new Error('모델의 스윙·비스윙 클래스 설정을 확인해 주세요.');
    }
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
    // Compile first-use GPU kernels while the game is still loading. Otherwise
    // a slow first frame can trip the gameplay inference watchdog prematurely.
    try { await this.predict(this.canvas); } catch (error) { this.dispose(); throw error; }
    return this;
  }

  async predict(source) {
    if (!this.model) throw new Error('Pose model is not ready');
    const width = source.videoWidth || source.naturalWidth || source.width;
    const height = source.videoHeight || source.naturalHeight || source.height;
    if (!width || !height) return { pose: null, swing: 0, nonSwing: 0 };
    const size = this.canvas.width;
    const scale = Math.min(size / width, size / height);
    const ctx = this.context;
    ctx.fillStyle = this.manifest.preprocessing.padding;
    ctx.fillRect(0, 0, size, size);
    ctx.save();
    if (this.manifest.preprocessing.mirror) { ctx.translate(size, 0); ctx.scale(-1, 1); }
    ctx.drawImage(source, (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale);
    ctx.restore();
    // One PoseNet pass supplies both keypoints and the trained classifier features.
    const { pose, posenetOutput } = await this.model.estimatePose(this.canvas, false);
    const predictions = await this.model.predict(posenetOutput);
    const probability = name => predictions.find(value => value.className === name)?.probability || 0;
    // Normalize against the full original frame, excluding letterbox margins.
    const normalized = pose && { ...pose, keypoints: pose.keypoints.map(point => ({
      ...point,
      position: {
        x: (point.position.x - (size - width * scale) / 2) / (width * scale),
        y: (point.position.y - (size - height * scale) / 2) / (height * scale),
      },
    })) };
    // The input tracker mirrors exactly once relative to the video preview.
    if (normalized && this.manifest.preprocessing.mirror) {
      normalized.keypoints.forEach(point => { point.position.x = 1 - point.position.x; });
    }
    return { pose: normalized, swing: probability(this.config.classes.swing), nonSwing: probability(this.config.classes.nonSwing) };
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
