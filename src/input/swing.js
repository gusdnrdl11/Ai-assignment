export function validClassifierProbabilities(swing, nonSwing) {
  return [swing, nonSwing].every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    && swing + nonSwing > Number.EPSILON;
}

/** Converts classifier edges into one event per released swing. */
export class SwingGate {
  constructor(config = {}) {
    this.config = { swingThreshold: 0.75, releaseThreshold: 0.45, releaseFrames: 2, cooldown: 0.25, ...config };
    this.lastSwingTime = -Infinity;
    this.lastFrameTime = -Infinity;
    this.reset({ requireRelease: false });
  }

  /** Suspension preserves cooldown and requires a fresh classifier release. */
  reset({ requireRelease = true } = {}) {
    this.latched = requireRelease;
    this.armed = !requireRelease;
    this.releaseCount = 0;
  }

  update({ swing, nonSwing, valid, frameTime }) {
    const output = (reason, triggered = false, canAim = false) => ({
      triggered, canAim, nonSwing: canAim, armed: this.armed, latched: this.latched, reason,
    });
    if (!Number.isFinite(frameTime) || frameTime < 0) return output('invalid-frame');
    if (frameTime <= this.lastFrameTime) return output('stale-frame');
    this.lastFrameTime = frameTime;
    if (valid === false || !validClassifierProbabilities(swing, nonSwing)) {
      this.releaseCount = 0;
      return output('invalid-classifier');
    }

    const activeSwing = swing >= this.config.swingThreshold;
    if (this.latched) {
      this.releaseCount = swing <= this.config.releaseThreshold ? this.releaseCount + 1 : 0;
      if (this.releaseCount >= this.config.releaseFrames) {
        this.latched = false;
        this.releaseCount = 0;
      }
    }
    this.armed = !this.latched && frameTime - this.lastSwingTime >= this.config.cooldown;

    if (activeSwing && !this.latched) {
      const triggered = this.armed;
      this.latched = true;
      this.armed = false;
      this.releaseCount = 0;
      // A high edge during cooldown consumes that motion. Holding it cannot
      // turn it into a delayed event when the cooldown eventually expires.
      if (triggered) this.lastSwingTime = frameTime;
      return output(triggered ? 'triggered' : 'cooldown', triggered);
    }
    if (this.latched) {
      return output(activeSwing ? 'held-swing' : this.releaseCount ? 'release-pending' : 'waiting-release');
    }
    return output(this.armed ? 'below-threshold' : 'cooldown', false, swing < this.config.swingThreshold);
  }
}
