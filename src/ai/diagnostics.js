const rounded = value => Number.isFinite(value) ? Math.round(value * 1000) / 1000 : null;

/** Console only: no images, videos, raw keypoint positions or network telemetry. */
export class DiagnosticLogger {
  constructor({ enabled = true, intervalMs = 500, tag = 'game' } = {}) {
    this.enabled = enabled;
    this.intervalMs = intervalMs;
    this.tag = tag;
    this.lastSample = -Infinity;
  }

  modelReady(model) {
    if (!this.enabled) return;
    console.info(`[THE SWING][${this.tag}:model-ready]`, {
      version: model.manifest?.version, directory: model.manifest?.directory,
      labels: model.metadata?.labels || model.manifest?.labels,
      poseNetModel: model.manifest?.poseNetModel, preprocessing: model.preprocessing,
      backend: model.tf?.getBackend?.(), loadTiming: model.loadTiming,
    });
  }

  sample(prediction, details = {}) {
    if (!this.enabled) return;
    const now = performance.now();
    if (now - this.lastSample < this.intervalMs) return;
    this.lastSample = now;
    const upperBodyConfidence = Object.fromEntries(['leftWrist', 'rightWrist', 'leftShoulder', 'rightShoulder'].map(part => [part, rounded(prediction.pose?.keypoints?.find(point => point.part === part)?.score)]));
    console.info(`[THE SWING][${this.tag}:sample]`, {
      swing: rounded(prediction.swing), nonSwing: rounded(prediction.nonSwing),
      ...prediction.diagnostics, upperBodyConfidence, ...details,
    });
  }

  event(details) {
    if (this.enabled) console.info(`[THE SWING][${this.tag}:hit-input]`, details);
  }
}
