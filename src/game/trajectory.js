/** The square hit plane is the single coordinate system used by input and physics. */
export const HIT_PLANE = Object.freeze({ size: 3, centerY: 1.8, z: 0 });
export const PITCH_TYPES = Object.freeze(['fastball', 'curve', 'slider', 'changeup']);

export function zoneCenter(zoneId) {
  if (!Number.isInteger(zoneId) || zoneId < 1 || zoneId > 9) {
    throw new RangeError('targetZoneId must be an integer from 1 to 9');
  }
  return { x: ((zoneId - 1) % 3 + 0.5) / 3, y: (Math.floor((zoneId - 1) / 3) + 0.5) / 3 };
}

export function logicalToWorld({ x, y }) {
  return { x: (x - 0.5) * HIT_PLANE.size, y: HIT_PLANE.centerY + (0.5 - y) * HIT_PLANE.size, z: HIT_PLANE.z };
}

export function worldToLogical({ x, y }) {
  return { x: x / HIT_PLANE.size + 0.5, y: 0.5 - (y - HIT_PLANE.centerY) / HIT_PLANE.size };
}

/** Endpoint-preserving curves can be evaluated again at an earlier captured frame. */
export function pitchPosition(pitch, time) {
  const duration = pitch.arrivalTime - pitch.startTime;
  if (!(duration > 0) || !pitch.release) return null;
  const t = Math.max(0, (time - pitch.startTime) / duration);
  const target = logicalToWorld(pitch.target);
  const bend = t * (1 - t);
  const position = {
    x: pitch.release.x + (target.x - pitch.release.x) * t,
    y: pitch.release.y + (target.y - pitch.release.y) * t,
    z: pitch.release.z + (target.z - pitch.release.z) * t,
  };
  if (pitch.type === 'curve') position.y += 3.0 * bend;
  if (pitch.type === 'slider') position.x += 2.4 * bend;
  if (pitch.type === 'changeup') position.y += 1.1 * bend;
  if (pitch.type === 'fastball') position.y += 0.2 * bend;
  return position;
}

/** A separate outbound ballistic path; perfect contact clears the outfield fence. */
export function hitPosition(hit, time) {
  const t = Math.max(0, time - hit.time);
  return {
    x: hit.origin.x + hit.velocity.x * t,
    y: hit.origin.y + hit.velocity.y * t - 0.5 * hit.gravity * t * t,
    z: hit.origin.z + hit.velocity.z * t,
  };
}

export function makeHit(pitch, presentationTime, perfect, aim, timingOffset, config) {
  const origin = pitchPosition(pitch, presentationTime);
  const physics = config.hitPhysics;
  const timing = Math.max(-1, Math.min(1, timingOffset / config.hitWindow));
  const edge = Math.abs(timing);
  const speed = (perfect ? physics.perfectSpeed : physics.regularSpeed) * (1 - edge * (1 - physics.edgeSpeedScale));
  const lift = (perfect ? physics.perfectLift : physics.regularLift) * (1 - edge * (1 - physics.edgeLiftScale));
  return {
    time: presentationTime,
    origin,
    perfect,
    gravity: physics.gravity,
    velocity: {
      x: -timing * physics.directionSpread + (aim.x - 0.5) * physics.aimInfluence,
      y: lift,
      z: -speed,
    },
  };
}
