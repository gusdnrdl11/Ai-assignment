const rounded = value => Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;

/** Console only: no images, videos, raw keypoint positions or network telemetry. */
export class DiagnosticLogger {
  constructor({ enabled = true, intervalMs = 500, tag = 'game' } = {}) {
    this.enabled = enabled;
    this.intervalMs = intervalMs;
    this.tag = tag;
    this.lastSample = -Infinity;
    this.latest = null;
  }

  modelReady(model) {
    if (!this.enabled) return;
    console.info(`[THE SWING][${this.tag}:model-ready]`, {
      version: model.manifest?.version, directory: model.manifest?.directory,
      labels: model.metadata?.labels || model.manifest?.labels,
      poseNetModel: model.manifest?.poseNetModel, preprocessing: model.preprocessing,
      backend: model.tf?.getBackend?.(), loadTiming: model.loadTiming,
      swingLabel: model.swingLabel,
      trainingPreprocessingVerified: false,
    });
  }

  sample(prediction, details = {}) {
    if (!this.enabled) return;
    const now = performance.now();
    const upperBodyConfidence = Object.fromEntries(['leftWrist', 'rightWrist', 'leftShoulder', 'rightShoulder'].map(part => [part, rounded(prediction.pose?.keypoints?.find(point => point.part === part)?.score)]));
    this.latest = {
      swing: rounded(prediction.swing), nonSwing: rounded(prediction.nonSwing),
      ...prediction.diagnostics, upperBodyConfidence, ...details,
      inferenceFps: Number.isFinite(details.frameIntervalMs) && details.frameIntervalMs > 0 ? rounded(1000 / details.frameIntervalMs) : null,
      captureToResultMs: Number.isFinite(details.frameTime) && Number.isFinite(details.resultTime) ? rounded((details.resultTime - details.frameTime) * 1000) : null,
    };
    if (now - this.lastSample < this.intervalMs) return;
    this.lastSample = now;
    console.info(`[THE SWING][${this.tag}:sample]`, this.latest);
  }

  event(details) {
    if (this.enabled) console.info(`[THE SWING][${this.tag}:hit-input]`, details);
  }
}
