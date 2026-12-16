const REQUIRED_JOINTS = ['leftWrist', 'rightWrist', 'leftShoulder', 'rightShoulder'];
const clamp = value => Math.min(1, Math.max(0, value));

/** Maps absolute image movement to aim; calibration never follows the body. */
export class AimTracker {
  constructor(config = {}) {
    this.config = {
      jointConfidence: 0.5, emaAlpha: 0.35, sensitivityX: 0.5,
      sensitivityY: 0.5, aimMaxAge: 0.25, mirror: true, ...config,
    };
    this.reset();
  }

  reset() {
    this.reference = null;
    this.last = { x: 0.5, y: 0.5, time: -Infinity };
  }

  /** Defaults accept normalized joints; optional dimensions accept PoseNet pixels. */
  update(pose, frameTime, width = 1, height = 1) {
    if (!Number.isFinite(frameTime) || frameTime < 0 || frameTime <= this.last.time ||
        !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return false;
    const joints = {};
    for (const part of REQUIRED_JOINTS) {
      const point = pose?.keypoints?.find(value => value.part === part);
      if (!point || !Number.isFinite(point.score) || point.score < this.config.jointConfidence ||
          !Number.isFinite(point.position?.x) || !Number.isFinite(point.position?.y)) return false;
      const x = point.position.x / width;
      const y = point.position.y / height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return false;
      joints[part] = { x, y };
    }
    const shoulderWidth = Math.abs(joints.leftShoulder.x - joints.rightShoulder.x);
    if (shoulderWidth <= Number.EPSILON) return false;
    const wrist = {
      x: (joints.leftWrist.x + joints.rightWrist.x) / 2,
      y: (joints.leftWrist.y + joints.rightWrist.y) / 2,
    };
    if (this.config.mirror) wrist.x = 1 - wrist.x;
    if (!this.reference) {
      this.reference = { ...wrist, shoulderWidth };
      this.last = { x: 0.5, y: 0.5, time: frameTime };
      return true;
    }
    const x = clamp(0.5 + (wrist.x - this.reference.x) / this.reference.shoulderWidth * this.config.sensitivityX);
    const y = clamp(0.5 + (wrist.y - this.reference.y) / this.reference.shoulderWidth * this.config.sensitivityY);
    const alpha = this.config.emaAlpha;
    this.last = {
      x: this.last.x + alpha * (x - this.last.x),
      y: this.last.y + alpha * (y - this.last.y),
      time: frameTime,
    };
    return true;
  }

  snapshot() {
    return { ...this.last };
  }

  validAt(frameTime, maxAge = this.config.aimMaxAge) {
    return Number.isFinite(frameTime) && Number.isFinite(this.last.time) &&
      frameTime >= this.last.time && frameTime - this.last.time <= maxAge;
  }
}
