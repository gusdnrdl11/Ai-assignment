import { PITCH_TYPES, hitPosition, makeHit, pitchPosition, worldToLogical, zoneCenter } from './trajectory.js';

const EPSILON = 1e-8;

/** DOM-free state and hit decisions. All timestamps are game seconds, not wall time. */
export class GameEngine {
  constructor(config, { random = Math.random, releasePosition = () => ({ x: 0, y: 1.8, z: -17 }) } = {}) {
    this.config = { ...config, pitchDurations: { ...config?.pitchDurations }, hitPhysics: { ...config?.hitPhysics } };
    for (const [key, value] of Object.entries(this.config)) {
      if (key === 'pitchDurations' || key === 'hitPhysics') continue;
      if (!Number.isFinite(value) || value < 0) throw new RangeError(`Invalid game setting: ${key}`);
    }
    for (const type of PITCH_TYPES) {
      if (!Number.isFinite(this.config.pitchDurations[type]) || !(this.config.pitchDurations[type] > 0)) throw new RangeError(`Invalid pitch duration: ${type}`);
      if (this.config.hitWindow >= this.config.pitchDurations[type]) throw new RangeError('Contact window must start after release');
    }
    for (const key of ['windupDuration', 'recoveryDuration', 'hitDuration', 'missTravelDuration', 'autoAimDuration', 'hitWindow', 'collisionRadius']) {
      if (!(this.config[key] > 0)) throw new RangeError(`${key} must be positive`);
    }
    if (this.config.perfectWindow > this.config.hitWindow || this.config.perfectRadius > this.config.collisionRadius) {
      throw new RangeError('Perfect contact must be a subset of regular contact');
    }
    for (const key of ['firstDelay', 'nextDelay', 'perfectWindow', 'perfectRadius', 'inferenceGrace']) {
      if (!Number.isFinite(this.config[key]) || this.config[key] < 0) throw new RangeError(`Invalid game setting: ${key}`);
    }
    for (const key of ['gravity', 'regularSpeed', 'perfectSpeed', 'regularLift', 'perfectLift', 'directionSpread', 'aimInfluence', 'edgeSpeedScale', 'edgeLiftScale']) {
      if (!(this.config.hitPhysics[key] > 0) || !Number.isFinite(this.config.hitPhysics[key])) throw new RangeError(`Invalid hit physics: ${key}`);
    }
    if (this.config.hitPhysics.edgeSpeedScale > 1 || this.config.hitPhysics.edgeLiftScale > 1) throw new RangeError('Edge scales must not exceed one');
    this.random = random;
    this.releasePosition = releasePosition;
    this.time = 0;
    this.state = 'LOADING';
    this.phaseStart = 0;
    this.phaseEnd = Infinity;
    this.pitch = null;
    this.ready = false;
    this.started = false;
    this.startRequested = false;
    this.pausedFrom = null;
    this.pauseReason = null;
    this.inputEpoch = 0;
    this.inputCutoffTime = -Infinity;
    this.nextPitchId = 1;
    this.consumedSwingIds = new Set();
    this.lastOutcome = null;
    this.lastSwingTime = -Infinity;
    this.restAim = { x: 0.5, y: 0.5 };
  }

  requestStart() {
    this.startRequested = true;
    return this._tryStart();
  }

  setReady(ready) {
    this.ready = Boolean(ready);
    if (!this.ready) {
      if (this.started) this.pause('resources');
      else this.state = 'LOADING';
      return false;
    }
    if (!this.started && this.state === 'LOADING') this.state = 'WAITING';
    return this._tryStart();
  }

  _tryStart() {
    if (!this.ready || !this.startRequested || this.started) return false;
    this.started = true;
    this._phase('IDLE', this.time, this.time + this.config.firstDelay);
    return true;
  }

  _phase(state, at, end) {
    this.state = state;
    this.phaseStart = at;
    this.phaseEnd = end;
  }

  pause(reason = 'manual') {
    if (!this.started || this.state === 'PAUSED') return false;
    this.pausedFrom = this.state;
    this.pauseReason = reason;
    this.inputEpoch += 1;
    this.inputCutoffTime = this.time;
    this.state = 'PAUSED';
    return true;
  }

  resume() {
    if (this.state !== 'PAUSED' || !this.ready) return false;
    this.state = this.pausedFrom;
    this.pausedFrom = null;
    this.pauseReason = null;
    this.inputEpoch += 1;
    this.inputCutoffTime = this.time;
    return true;
  }

  _drawIndex(length) {
    const sample = this.random();
    if (!Number.isFinite(sample)) throw new RangeError('Random source returned an invalid number');
    return Math.min(length - 1, Math.max(0, Math.floor(sample * length)));
  }

  _beginWindup(at) {
    const aimStart = this.aimPosition(at);
    const type = PITCH_TYPES[this._drawIndex(PITCH_TYPES.length)];
    const targetZoneId = this._drawIndex(9) + 1;
    const startTime = at + this.config.windupDuration;
    this.pitch = {
      id: this.nextPitchId++, type, targetZoneId, target: zoneCenter(targetZoneId),
      startTime, arrivalTime: startTime + this.config.pitchDurations[type],
      release: null, status: 'PENDING', hit: null,
      aimStart: { x: aimStart.x, y: aimStart.y },
    };
    // Event history is needed only for the current pitch and stays bounded.
    this.consumedSwingIds.clear();
    this._phase('WINDUP', at, startTime);
  }

  _transition() {
    const at = this.phaseEnd;
    if (this.state === 'IDLE') {
      this._beginWindup(at);
    } else if (this.state === 'WINDUP') {
      const release = this.releasePosition({ time: at, pitch: this.pitch });
      if (!release || !['x', 'y', 'z'].every(key => Number.isFinite(release[key])) || release.z >= 0) {
        throw new RangeError('NPC release must be a finite 3D point in front of the hit plane');
      }
      this.pitch.release = { x: release.x, y: release.y, z: release.z };
      this._phase('PITCHING', at, this.pitch.arrivalTime + this.config.hitWindow + this.config.inferenceGrace);
    } else if (this.state === 'PITCHING') {
      this.pitch.status = 'MISS';
      this.lastOutcome = { accepted: false, reason: 'window-ended', pitchId: this.pitch.id };
      this._phase('MISS', at, Math.max(at, this.pitch.arrivalTime + this.config.missTravelDuration));
    } else if (this.state === 'HIT' || this.state === 'MISS') {
      this.restAim = this.aimPosition(at);
      this.pitch = null;
      this._phase('RECOVERY', at, at + this.config.recoveryDuration);
    } else if (this.state === 'RECOVERY') {
      this._phase('IDLE', at, at + this.config.nextDelay);
    }
  }

  tick(deltaSeconds) {
    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) throw new RangeError('deltaSeconds must be finite and nonnegative');
    if (!this.started || this.state === 'PAUSED') return;
    const targetTime = this.time + deltaSeconds;
    // Consume every elapsed transition so frame rate does not change gameplay.
    while (this.phaseEnd <= targetTime + EPSILON
      && (this.state !== 'PITCHING' || this.phaseEnd < targetTime - EPSILON)) {
      this.time = this.phaseEnd;
      this._transition();
    }
    this.time = targetTime;
  }

  ballPosition() {
    if (!this.pitch?.release) return null;
    return this.pitch.status === 'HIT'
      ? hitPosition(this.pitch.hit, this.time)
      : pitchPosition(this.pitch, this.time);
  }

  /** Predictable, frame-rate independent movement; no camera or classifier input. */
  aimPosition(time = this.time) {
    const pitch = this.pitch;
    if (!pitch) return { ...this.restAim, time };
    const target = pitch.release ? worldToLogical(pitchPosition(pitch, pitch.arrivalTime)) : pitch.target;
    // Finish before even the earliest contact window for every pitch type.
    const duration = Math.min(this.config.autoAimDuration, pitch.arrivalTime - pitch.startTime - this.config.hitWindow);
    const progress = duration > 0 ? Math.max(0, Math.min(1, (time - pitch.startTime) / duration)) : Number(time >= pitch.startTime);
    const eased = progress * progress * (3 - 2 * progress);
    return {
      x: pitch.aimStart.x + (target.x - pitch.aimStart.x) * eased,
      y: pitch.aimStart.y + (target.y - pitch.aimStart.y) * eased,
      time,
    };
  }

  swing(event) {
    const refuse = reason => ({ accepted: false, reason });
    if (!event || typeof event.id !== 'string' && typeof event.id !== 'number') return refuse('invalid-event');
    if (this.consumedSwingIds.has(event.id)) return refuse('duplicate-swing');
    // Pathological input cannot grow a set forever even during one held pitch.
    if (this.consumedSwingIds.size >= 256) return refuse('event-limit');
    this.consumedSwingIds.add(event.id);
    if (this.state === 'PAUSED') return refuse('paused');
    if (event.pitchId !== this.pitch?.id) return refuse('wrong-pitch');
    const { frameTime, resultTime } = event;
    if (!Number.isFinite(frameTime) || !Number.isFinite(resultTime)) return refuse('invalid-time');
    if (event.inputEpoch !== undefined && event.inputEpoch !== this.inputEpoch) return refuse('stale-epoch');
    if (frameTime <= this.inputCutoffTime + EPSILON) return refuse('pre-pause-frame');
    if (frameTime > resultTime + EPSILON || resultTime > this.time + EPSILON) return refuse('future-frame');
    // A valid input animates one swing even when it misses the contact window.
    this.lastSwingTime = this.time;
    if (this.state !== 'PITCHING' || this.pitch?.status !== 'PENDING') return refuse('pitch-resolved');
    const deadline = this.pitch.arrivalTime + this.config.hitWindow + this.config.inferenceGrace;
    if (resultTime > deadline + EPSILON || this.time > deadline + EPSILON) return refuse('late-result');
    const timeError = Math.abs(frameTime - this.pitch.arrivalTime);
    if (timeError > this.config.hitWindow + EPSILON || frameTime < this.pitch.startTime) return refuse('outside-window');
    const aim = this.aimPosition(frameTime);
    const position = pitchPosition(this.pitch, frameTime);
    const logicalBall = worldToLogical(position);
    const distance = Math.hypot(logicalBall.x - aim.x, logicalBall.y - aim.y);
    if (distance > this.config.collisionRadius + EPSILON) return refuse('outside-radius');
    const perfect = timeError <= this.config.perfectWindow + EPSILON && distance <= this.config.perfectRadius + EPSILON;
    this.pitch.status = 'HIT';
    // Judge the captured frame, but redirect from the ball currently on screen.
    // Starting an outbound path in the past would teleport a delayed AI hit.
    this.pitch.hit = makeHit(this.pitch, this.time, perfect, aim, frameTime - this.pitch.arrivalTime, this.config);
    this._phase('HIT', this.time, this.time + this.config.hitDuration);
    this.lastOutcome = { accepted: true, reason: 'contact', pitchId: this.pitch.id, swingId: event.id, perfect, distance, timeError, timingOffset: frameTime - this.pitch.arrivalTime, frameTime, resultTime };
    return this.lastOutcome;
  }

  snapshot() {
    return {
      time: this.time, state: this.state, phaseStart: this.phaseStart, phaseEnd: this.phaseEnd,
      ready: this.ready, started: this.started, pausedFrom: this.pausedFrom,
      pauseReason: this.pauseReason, inputEpoch: this.inputEpoch,
      pitch: this.pitch ? { ...this.pitch, target: { ...this.pitch.target }, release: this.pitch.release && { ...this.pitch.release } } : null,
      ballPosition: this.ballPosition(),
    };
  }
}
