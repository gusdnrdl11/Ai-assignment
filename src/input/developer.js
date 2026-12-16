const clamp = value => Math.max(0, Math.min(1, value));

export class DeveloperInput {
  constructor(zone, engine, config, onEvent = () => {}) {
    this.zone = zone;
    this.engine = engine;
    this.config = config;
    this.onEvent = onEvent;
    this.aim = { x: 0.5, y: 0.5, time: 0 };
    this.keys = new Set();
    this.sequence = 0;
    this.lastSwing = -Infinity;
    this.move = event => {
      if (this.engine.state === 'PAUSED' || this.engine.time - this.lastSwing < config.ai.cooldown) return;
      const bounds = zone.getBoundingClientRect();
      this.aim.x = clamp((event.clientX - bounds.left) / bounds.width);
      this.aim.y = clamp((event.clientY - bounds.top) / bounds.height);
      this.aim.time = this.engine.time;
    };
    this.down = event => {
      if (/INPUT|BUTTON|SELECT|TEXTAREA/.test(event.target?.tagName)) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter'].includes(event.code)) event.preventDefault();
      this.keys.add(event.code);
      if (event.code === 'Enter' && !event.repeat) this.swing('enter');
    };
    this.up = event => this.keys.delete(event.code);
    this.click = () => this.swing('pointer');
    zone.addEventListener('pointermove', this.move);
    zone.addEventListener('pointerdown', this.click);
    window.addEventListener('keydown', this.down);
    window.addEventListener('keyup', this.up);
  }

  tick(delta) {
    if (this.engine.state === 'PAUSED' || this.engine.time - this.lastSwing < this.config.ai.cooldown) return;
    const speed = this.config.input.keyboardSpeed * delta;
    this.aim.x = clamp(this.aim.x + (Number(this.keys.has('ArrowRight')) - Number(this.keys.has('ArrowLeft'))) * speed);
    this.aim.y = clamp(this.aim.y + (Number(this.keys.has('ArrowDown')) - Number(this.keys.has('ArrowUp'))) * speed);
    this.aim.time = this.engine.time;
  }

  swing(source = 'development') {
    if (this.engine.state === 'PAUSED' || this.engine.time - this.lastSwing < this.config.ai.cooldown) return;
    this.lastSwing = this.engine.time;
    this.aim.time = this.engine.time;
    const event = { id: `dev-${++this.sequence}`, pitchId: this.engine.pitch?.id, frameTime: this.engine.time, resultTime: this.engine.time, inputEpoch: this.engine.inputEpoch, aim: { ...this.aim } };
    const result = this.engine.swing(event);
    this.onEvent({ source, swingId: event.id, pitchId: event.pitchId, frameTime: event.frameTime, eventEmitted: true, hitAccepted: result.accepted, hitReason: result.reason });
    return result;
  }

  snapshot() { return { ...this.aim }; }
  reset() { this.keys.clear(); this.lastSwing = this.engine.time; }
  dispose() {
    this.zone.removeEventListener('pointermove', this.move);
    this.zone.removeEventListener('pointerdown', this.click);
    window.removeEventListener('keydown', this.down);
    window.removeEventListener('keyup', this.up);
  }
}
