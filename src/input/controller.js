import { AimTracker } from './aim.js';
import { SwingGate } from './swing.js';

export function validPose(pose, threshold) {
  return ['leftWrist', 'rightWrist', 'leftShoulder', 'rightShoulder'].every(part => {
    const point = pose?.keypoints?.find(value => value.part === part);
    return point?.score >= threshold && ['x', 'y'].every(axis => Number.isFinite(point.position[axis]) && point.position[axis] >= 0 && point.position[axis] <= 1);
  });
}

export class MotionController {
  constructor(config, engine) {
    this.config = config;
    this.engine = engine;
    this.aim = new AimTracker(config.input);
    this.gate = new SwingGate(config.ai);
    this.sequence = 0;
  }

  process(prediction, frame) {
    // A result belongs to the pitch captured before inference began. Dropping it
    // here also protects calibration and rearming, before a swing reaches game.
    if (frame.pitchId !== this.engine.pitch?.id) return null;
    const valid = validPose(prediction.pose, this.config.input.jointConfidence);
    const state = this.gate.update({ ...prediction, valid, frameTime: frame.frameTime });
    if (state.nonSwing) this.aim.update(prediction.pose, frame.frameTime);
    if (!state.triggered) return null;
    return this.engine.swing({ id: `ai-${++this.sequence}`, pitchId: frame.pitchId, frameTime: frame.frameTime, resultTime: this.engine.time, aim: this.aim.snapshot() });
  }

  reset({ calibration = false } = {}) {
    this.gate.reset();
    if (calibration) this.aim.reset();
  }
}
