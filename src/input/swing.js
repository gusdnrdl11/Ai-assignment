/** Converts class probabilities into one event per released swing. */
export class SwingGate {
  constructor(config = {}) {
    this.config = { swingThreshold: 0.85, releaseThreshold: 0.8, releaseFrames: 2, cooldown: 0.25, ...config };
    this.reset();
  }

  reset() {
    this.armed = false;
    this.releaseCount = 0;
    this.released = false;
    this.lastSwingTime = -Infinity;
    this.lastFrameTime = -Infinity;
  }

  update({ swing, nonSwing, valid, frameTime }) {
    const output = (triggered = false, nonSwingState = false) => ({ triggered, nonSwing: nonSwingState, armed: this.armed });
    if (!Number.isFinite(frameTime) || frameTime < 0 || frameTime <= this.lastFrameTime) return output();
    this.lastFrameTime = frameTime;
    if (!valid || ![swing, nonSwing].every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
      this.releaseCount = 0;
      return output();
    }
    const release = nonSwing >= this.config.releaseThreshold && swing < this.config.swingThreshold;
    const activeSwing = swing >= this.config.swingThreshold && nonSwing < this.config.releaseThreshold;
    if (release) {
      this.releaseCount += 1;
      if (this.releaseCount >= this.config.releaseFrames) this.released = true;
    } else {
      this.releaseCount = 0;
    }
    if (this.released && frameTime - this.lastSwingTime >= this.config.cooldown) this.armed = true;
    if (activeSwing && this.armed) {
      this.lastSwingTime = frameTime;
      this.armed = false;
      this.released = false;
      this.releaseCount = 0;
      return output(true);
    }
    if (activeSwing) {
      // A motion begun during cooldown is discarded, rather than firing later
      // while that same pose is held. Another stable release is required.
      this.released = false;
      this.releaseCount = 0;
    }
    return output(false, release && this.releaseCount >= this.config.releaseFrames);
  }
}
