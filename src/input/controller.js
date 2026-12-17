import { SwingGate, validClassifierProbabilities } from './swing.js';

export class MotionController {
  constructor(config, engine) {
    this.engine = engine;
    this.gate = new SwingGate(config.ai);
    this.sequence = 0;
    this.lastDiagnostic = null;
  }

  process(prediction, frame) {
    const classifierValid = prediction?.classifierValid !== false
      && validClassifierProbabilities(prediction?.swing, prediction?.nonSwing);
    const diagnostic = this.lastDiagnostic = {
      classifierValid, gateReason: null, eventEmitted: false, swingId: null,
      hitAccepted: null, hitReason: null, dropReason: null,
      frameArrivalDeltaMs: Number.isFinite(this.engine.pitch?.arrivalTime) && Number.isFinite(frame?.frameTime)
        ? (frame.frameTime - this.engine.pitch.arrivalTime) * 1000 : null,
      resultArrivalDeltaMs: Number.isFinite(this.engine.pitch?.arrivalTime)
        ? (this.engine.time - this.engine.pitch.arrivalTime) * 1000 : null,
    };
    const drop = reason => { diagnostic.dropReason = reason; return null; };
    // Discard asynchronous results before changing the gate. Neither joint
    // visibility nor a waiting/preparation label controls game input or aim.
    if (!Number.isFinite(frame?.frameTime) || frame.frameTime < 0) return drop('invalid-frame');
    if (frame.pitchId !== this.engine.pitch?.id) return drop('wrong-pitch');
    if (frame.inputEpoch !== undefined && frame.inputEpoch !== this.engine.inputEpoch) return drop('stale-epoch');
    if (this.engine.state === 'PAUSED') return drop('paused');
    if (frame.frameTime <= this.engine.inputCutoffTime) return drop('pre-pause-frame');

    const state = this.gate.update({ swing: prediction?.swing, nonSwing: prediction?.nonSwing, valid: classifierValid, frameTime: frame.frameTime });
    diagnostic.gateReason = state.reason;
    diagnostic.releaseHeldMs = state.releaseHeldMs;
    if (!state.triggered) return null;
    const event = {
      id: `ai-${++this.sequence}`, pitchId: frame.pitchId, frameTime: frame.frameTime,
      resultTime: this.engine.time,
    };
    if (frame.inputEpoch !== undefined) event.inputEpoch = frame.inputEpoch;
    diagnostic.eventEmitted = true;
    diagnostic.swingId = event.id;
    const outcome = this.engine.swing(event);
    diagnostic.hitAccepted = outcome?.accepted ?? null;
    diagnostic.hitReason = outcome?.reason ?? null;
    return outcome;
  }

  reset() {
    this.gate.reset({ requireRelease: true });
    this.lastDiagnostic = null;
  }
}
