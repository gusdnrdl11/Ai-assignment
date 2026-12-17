/** Explicit development input uses the same swing entry point as AI. */
export class DeveloperInput {
  constructor(zone, engine, config, onEvent = () => {}) {
    this.zone = zone;
    this.engine = engine;
    this.config = config;
    this.onEvent = onEvent;
    this.sequence = 0;
    this.lastSwing = -Infinity;
    this.down = event => {
      if (/INPUT|BUTTON|SELECT|TEXTAREA/.test(event.target?.tagName)) return;
      if (event.code === 'Enter') {
        event.preventDefault();
        if (!event.repeat) this.swing('enter');
      }
    };
    this.click = () => this.swing('pointer');
    zone.addEventListener('pointerdown', this.click);
    window.addEventListener('keydown', this.down);
  }

  swing(source = 'development') {
    if (this.engine.state === 'PAUSED' || this.engine.time - this.lastSwing < this.config.ai.cooldown) return;
    this.lastSwing = this.engine.time;
    const event = { id: `dev-${++this.sequence}`, pitchId: this.engine.pitch?.id, frameTime: this.engine.time, resultTime: this.engine.time, inputEpoch: this.engine.inputEpoch };
    const result = this.engine.swing(event);
    this.onEvent({ source, swingId: event.id, pitchId: event.pitchId, frameTime: event.frameTime, resultTime: event.resultTime,
      swingArrivalOffsetMs: this.engine.pitch ? (event.frameTime - this.engine.pitch.arrivalTime) * 1000 : null,
      eventEmitted: true, hitAccepted: result.accepted, hitReason: result.reason });
    return result;
  }

  snapshot() { return this.engine.aimPosition(); }
  reset() { this.lastSwing = this.engine.time; }
  dispose() {
    this.zone.removeEventListener('pointerdown', this.click);
    window.removeEventListener('keydown', this.down);
  }
}
