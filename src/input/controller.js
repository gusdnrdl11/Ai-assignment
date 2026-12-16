import { AimTracker } from './aim.js';
import { SwingGate, validClassifierProbabilities } from './swing.js';

export function validPose(pose, threshold) {
  return ['leftWrist', 'rightWrist', 'leftShoulder', 'rightShoulder'].every(part => {
    const point = pose?.keypoints?.find(value => value.part === part);
    return Number.isFinite(point?.score) && point.score >= threshold
      && ['x', 'y'].every(axis => Number.isFinite(point.position?.[axis]) && point.position[axis] >= 0 && point.position[axis] <= 1);
  });
}

export class MotionController {
  constructor(config, engine) {
    this.config = config;
    this.engine = engine;
    this.aim = new AimTracker(config.input);
    this.gate = new SwingGate(config.ai);
    this.sequence = 0;
    this.lastDiagnostic = null;
  }

  process(prediction, frame) {
    const classifierValid = validClassifierProbabilities(prediction?.swing, prediction?.nonSwing);
    const upperBodyTracked = validPose(prediction?.pose, this.aim.config.jointConfidence);
    const aimAge = () => Number.isFinite(frame?.frameTime) && Number.isFinite(this.aim.last.time)
      ? (frame.frameTime - this.aim.last.time) * 1000 : null;
    const diagnostic = this.lastDiagnostic = {
      classifierValid, upperBodyTracked, aimUpdated: false, gateReason: null,
      eventEmitted: false, swingId: null, aimAgeMs: aimAge(),
      hitAccepted: null, hitReason: null, dropReason: null,
    };
    const drop = reason => { diagnostic.dropReason = reason; return null; };
    // Discard stale asynchronous results before changing either aim or gate.
    if (!Number.isFinite(frame?.frameTime) || frame.frameTime < 0) return drop('invalid-frame');
    if (frame.pitchId !== this.engine.pitch?.id) return drop('wrong-pitch');
    if (frame.inputEpoch !== undefined && frame.inputEpoch !== this.engine.inputEpoch) return drop('stale-epoch');
    if (this.engine.state === 'PAUSED') return drop('paused');
    if (frame.frameTime <= this.engine.inputCutoffTime) return drop('pre-pause-frame');

    // Classifier confidence controls the swing edge. Current wrist visibility
    // controls aim updates only; contact still needs a fresh pre-swing aim.
    const state = this.gate.update({ swing: prediction?.swing, nonSwing: prediction?.nonSwing, valid: classifierValid, frameTime: frame.frameTime });
    diagnostic.gateReason = state.reason;
    if (state.canAim && upperBodyTracked) diagnostic.aimUpdated = this.aim.update(prediction.pose, frame.frameTime);
    diagnostic.aimAgeMs = aimAge();
    if (!state.triggered) return null;
    const event = {
      id: `ai-${++this.sequence}`, pitchId: frame.pitchId, frameTime: frame.frameTime,
      resultTime: this.engine.time, aim: this.aim.snapshot(),
    };
    if (frame.inputEpoch !== undefined) event.inputEpoch = frame.inputEpoch;
    diagnostic.eventEmitted = true;
    diagnostic.swingId = event.id;
    const outcome = this.engine.swing(event);
    diagnostic.hitAccepted = outcome?.accepted ?? null;
    diagnostic.hitReason = outcome?.reason ?? null;
    return outcome;
  }

  reset({ calibration = false } = {}) {
    this.gate.reset({ requireRelease: true });
    this.lastDiagnostic = null;
    if (calibration) this.aim.reset();
  }
}
