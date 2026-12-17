export function validClassifierProbabilities(swing, nonSwing) {
  if (!Number.isFinite(swing) || swing < 0 || swing > 1) return false;
  // Only Swing is required. Other classes are aggregated by the model adapter
  // for diagnostics; a supplied but malformed probability vector is rejected.
  return nonSwing === undefined || Number.isFinite(nonSwing) && nonSwing >= 0 && nonSwing <= 1
    && swing + nonSwing > Number.EPSILON;
}

/** A frame classifier becomes one event per sustained, released motion. */
export class SwingGate {
  constructor(config) {
    this.config = { ...config };
    for (const key of ['swingThreshold', 'releaseThreshold', 'releaseDuration', 'cooldown']) {
      if (!Number.isFinite(config?.[key]) || config[key] < 0) throw new RangeError(`Invalid swing setting: ${key}`);
    }
    if (config.swingThreshold > 1 || config.releaseThreshold >= config.swingThreshold) throw new RangeError('Invalid swing probability thresholds');
    this.lastSwingTime = -Infinity;
    this.lastFrameTime = -Infinity;
    this.reset({ requireRelease: false });
  }

  /** Suspension preserves cooldown and requires a fresh probability release. */
  reset({ requireRelease = true } = {}) {
    this.latched = requireRelease;
    this.armed = !requireRelease;
    this.releaseStartedAt = null;
  }

  update({ swing, nonSwing, valid, frameTime }) {
    const output = (reason, triggered = false) => ({
      triggered, armed: this.armed, latched: this.latched, reason,
      releaseHeldMs: this.releaseStartedAt === null ? 0 : (frameTime - this.releaseStartedAt) * 1000,
    });
    if (!Number.isFinite(frameTime) || frameTime < 0) return output('invalid-frame');
    if (frameTime <= this.lastFrameTime) return output('stale-frame');
    this.lastFrameTime = frameTime;
    if (valid === false || !validClassifierProbabilities(swing, nonSwing)) {
      this.releaseStartedAt = null;
      return output('invalid-classifier');
    }

    const activeSwing = swing >= this.config.swingThreshold;
    if (this.latched) {
      if (swing < this.config.releaseThreshold) {
        this.releaseStartedAt ??= frameTime;
        const elapsed = frameTime - this.releaseStartedAt;
        if (elapsed + Number.EPSILON * Math.max(1, frameTime) >= this.config.releaseDuration) {
          this.latched = false;
          this.releaseStartedAt = null;
        }
      } else this.releaseStartedAt = null;
    }
    this.armed = !this.latched && frameTime - this.lastSwingTime >= this.config.cooldown;

    if (activeSwing && !this.latched) {
      const triggered = this.armed;
      this.latched = true;
      this.armed = false;
      this.releaseStartedAt = null;
      // A high edge during cooldown consumes that motion. Holding it cannot
      // turn it into a delayed event when the cooldown eventually expires.
      if (triggered) this.lastSwingTime = frameTime;
      return output(triggered ? 'triggered' : 'cooldown', triggered);
    }
    if (this.latched) return output(activeSwing ? 'held-swing' : this.releaseStartedAt !== null ? 'release-pending' : 'waiting-release');
    return output(this.armed ? 'below-threshold' : 'cooldown');
  }
}
