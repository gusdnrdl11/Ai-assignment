import * as THREE from 'three';
import { HIT_PLANE, hitPosition, logicalToWorld, pitchPosition } from '../game/trajectory.js';

const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));
const ease = (value) => { const t = clamp(value); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

/** Rendering only. The engine owns time, trajectories, random choices and contact. */
export class StadiumScene {
  constructor(container, config = {}) {
    this.container = container;
    this.config = config;
    this.disposed = false;
    this.geometries = new Set();
    this.materials = new Set();
    this.width = Math.max(1, container.clientWidth || window.innerWidth);
    this.height = Math.max(1, container.clientHeight || window.innerHeight);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#b6d2d0');
    this.scene.fog = new THREE.Fog('#b6d2d0', 44, 130);
    this.camera = new THREE.PerspectiveCamera(45, this.width / this.height, 0.1, 180);
    // Parallel to the vertical hit plane: an off-axis frustum can then align all
    // four corners with the DOM grid without changing any physics coordinates.
    this.camera.position.set(0, 6, 11);
    this.camera.lookAt(0, 6, -20);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(this.width, this.height);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.domElement.setAttribute('aria-label', '로봇 투수와 야구장');
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);
    this._lighting();
    this._field();
    this._robot();
    this._ball();
    this._history();
    this._bat();
    this.resize({ width: this.width, height: this.height, zoneRect: { left: this.width * 0.55, top: this.height - 330, width: 300, height: 300 } });
    this.metrics = { meshes: 0, geometries: 0, materials: 0, ballMeshes: 1, disposed: false };
    this.scene.traverse((object) => { if (object.isMesh) this.metrics.meshes++; });
    this.metrics.geometries = this.geometries.size;
    this.metrics.materials = this.materials.size;
  }

  _geometry(geometry) { this.geometries.add(geometry); return geometry; }
  _material(color, options = {}) {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0.05, ...options });
    this.materials.add(material);
    return material;
  }
  _mesh(geometry, material, parent = this.scene, position = [0, 0, 0]) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }
  _box(width, height, depth, material, parent, position) {
    return this._mesh(this._geometry(new THREE.BoxGeometry(width, height, depth)), material, parent, position);
  }

  _lighting() {
    this.scene.add(new THREE.HemisphereLight('#edf2d9', '#3f6654', 2.6));
    const sun = new THREE.DirectionalLight('#ffeed3', 3.1);
    sun.position.set(-18, 28, 15);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -24, right: 24, top: 15, bottom: -35, near: 1, far: 90 });
    sun.shadow.normalBias = 0.045;
    this.scene.add(sun);
    this.scene.add(sun.target);
    sun.target.position.set(0, 0, -16);
    this.sun = sun;
  }

  _field() {
    const grass = this._material('#4d806d');
    const stripe = this._material('#548875');
    const dirt = this._material('#ba916b');
    const chalk = this._material('#ece8d6');
    const fence = this._material('#214e4c');
    const rail = this._material('#76988a');
    const ground = this._mesh(this._geometry(new THREE.PlaneGeometry(160, 160)), grass, this.scene, [0, -0.035, -40]);
    ground.rotation.x = -Math.PI / 2;
    ground.castShadow = false;
    const stripGeometry = this._geometry(new THREE.PlaneGeometry(6, 110));
    for (let x = -60; x <= 60; x += 12) {
      const strip = this._mesh(stripGeometry, stripe, this.scene, [x, -0.03, -35]);
      strip.rotation.x = -Math.PI / 2;
      strip.castShadow = false;
    }
    const shape = new THREE.Shape();
    shape.moveTo(0, -1.2); shape.lineTo(-12.5, 12); shape.lineTo(0, 25); shape.lineTo(12.5, 12); shape.closePath();
    const infield = this._mesh(this._geometry(new THREE.ShapeGeometry(shape)), dirt, this.scene, [0, 0.005, 0]);
    infield.rotation.x = -Math.PI / 2;
    infield.castShadow = false;
    const inner = new THREE.Shape();
    inner.moveTo(0, 4); inner.lineTo(-7.8, 12); inner.lineTo(0, 20); inner.lineTo(7.8, 12); inner.closePath();
    const innerGrass = this._mesh(this._geometry(new THREE.ShapeGeometry(inner)), grass, this.scene, [0, 0.012, 0]);
    innerGrass.rotation.x = -Math.PI / 2;
    innerGrass.castShadow = false;
    const track = this._mesh(this._geometry(new THREE.RingGeometry(39.5, 42.8, 40, 1, Math.PI / 4, Math.PI / 2)), dirt, this.scene, [0, 0.01, 0]);
    track.rotation.x = -Math.PI / 2;
    track.castShadow = false;
    const mound = this._mesh(this._geometry(new THREE.CylinderGeometry(1.5, 1.9, 0.22, 24)), dirt, this.scene, [0, 0.1, -17]);
    mound.castShadow = false;
    this._box(0.7, 0.05, 0.24, chalk, this.scene, [0, 0.24, -17.1]);
    const baseGeometry = this._geometry(new THREE.BoxGeometry(0.65, 0.12, 0.65));
    for (const [x, z] of [[-11.8, -12], [0, -24], [11.8, -12]]) {
      const base = this._mesh(baseGeometry, chalk, this.scene, [x, 0.075, z]);
      base.rotation.y = Math.PI / 4;
    }
    const plateShape = new THREE.Shape();
    plateShape.moveTo(-0.34, 0.3); plateShape.lineTo(0.34, 0.3); plateShape.lineTo(0.34, -0.1); plateShape.lineTo(0, -0.4); plateShape.lineTo(-0.34, -0.1); plateShape.closePath();
    const plate = this._mesh(this._geometry(new THREE.ShapeGeometry(plateShape)), chalk, this.scene, [0, 0.035, 0.35]);
    plate.rotation.x = -Math.PI / 2;
    plate.castShadow = false;
    const foulGeometry = this._geometry(new THREE.BoxGeometry(0.075, 0.018, 61));
    for (const direction of [-1, 1]) {
      const line = this._mesh(foulGeometry, chalk, this.scene, [direction * 21.4, 0.035, -21.4]);
      line.rotation.y = -direction * Math.PI / 4;
      line.castShadow = false;
    }
    const count = 24, radius = 43;
    const wallGeometry = this._geometry(new THREE.BoxGeometry(2.9, 2.35, 0.32));
    const capGeometry = this._geometry(new THREE.BoxGeometry(2.95, 0.13, 0.4));
    const postGeometry = this._geometry(new THREE.CylinderGeometry(0.06, 0.08, 2.7, 6));
    for (let index = 0; index <= count; index++) {
      const theta = -Math.PI / 4 + index / count * Math.PI / 2;
      const x = Math.sin(theta) * radius, z = -Math.cos(theta) * radius;
      const wall = this._mesh(wallGeometry, fence, this.scene, [x, 1.175, z]);
      wall.rotation.y = -theta;
      const cap = this._mesh(capGeometry, rail, this.scene, [x, 2.42, z]);
      cap.rotation.y = -theta;
      this._mesh(postGeometry, rail, this.scene, [x, 1.35, z]);
    }
    // Simple distant forms supply depth without textures, adverts or spectators.
    const distant = this._material('#80a99b', { flatShading: true });
    const hillGeometry = this._geometry(new THREE.ConeGeometry(9, 9, 5));
    for (let i = -4; i <= 4; i++) this._mesh(hillGeometry, distant, this.scene, [i * 15, 1.6, -78 - Math.abs(i) * 2]);
  }

  _robot() {
    const orange = this._material('#e8a259', { metalness: 0.28, roughness: 0.6 });
    const dark = this._material('#294751', { metalness: 0.3 });
    const steel = this._material('#c8d3cc', { metalness: 0.45, roughness: 0.5 });
    const visor = this._material('#102e36', { metalness: 0.6, roughness: 0.25 });
    const light = this._material('#e3f5d5', { emissive: '#b1e8bb', emissiveIntensity: 0.65 });
    this.robot = new THREE.Group();
    this.robot.position.set(0, 0.2, -17);
    this.scene.add(this.robot);
    this.body = new THREE.Group();
    this.robot.add(this.body);
    const jointGeometry = this._geometry(new THREE.SphereGeometry(0.16, 12, 8));
    this._box(0.77, 0.33, 0.48, dark, this.body, [0, 1.15, 0]);
    this._box(0.93, 0.8, 0.51, orange, this.body, [0, 1.82, 0]);
    this._box(0.5, 0.39, 0.045, steel, this.body, [0, 1.87, 0.28]);
    this._box(0.08, 0.21, 0.055, light, this.body, [0, 1.89, 0.31]);
    this.head = new THREE.Group(); this.head.position.set(0, 2.43, 0); this.body.add(this.head);
    this._mesh(jointGeometry, dark, this.head, [0, -0.1, 0]);
    this._box(0.65, 0.49, 0.54, orange, this.head, [0, 0.15, 0]);
    this._box(0.5, 0.15, 0.06, visor, this.head, [0, 0.19, 0.29]);
    this._box(0.29, 0.035, 0.065, light, this.head, [0, 0.2, 0.325]);
    this.legs = [];
    const limb = this._geometry(new THREE.CylinderGeometry(0.12, 0.14, 0.62, 8));
    for (const side of [-1, 1]) {
      const hip = new THREE.Group(); hip.position.set(side * 0.25, 1.08, 0); this.body.add(hip);
      this._mesh(jointGeometry, dark, hip);
      this._mesh(limb, steel, hip, [0, -0.29, 0]);
      this._mesh(jointGeometry, dark, hip, [0, -0.6, 0]);
      this._box(0.28, 0.39, 0.3, orange, hip, [0, -0.81, 0]);
      this._box(0.34, 0.15, 0.55, dark, hip, [0, -1.02, 0.12]);
      this.legs.push(hip);
    }
    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group(); shoulder.position.set(side * 0.57, 2.11, 0); this.body.add(shoulder);
      this._mesh(jointGeometry, dark, shoulder);
      this._mesh(limb, orange, shoulder, [0, -0.3, 0]);
      const elbow = new THREE.Group(); elbow.position.y = -0.62; shoulder.add(elbow);
      this._mesh(jointGeometry, dark, elbow);
      this._mesh(limb, steel, elbow, [0, -0.29, 0]);
      this._box(0.22, 0.25, 0.22, orange, elbow, [0, -0.66, 0]);
      const grip = new THREE.Object3D(); grip.position.set(0, -0.8, 0.06); elbow.add(grip);
      this.arms.push({ shoulder, elbow, grip });
    }
    this.throwingArm = this.arms[1];
    this._pose(0, 0);
  }

  _pose(windup, follow = 0) {
    const w = clamp(windup), f = ease(follow);
    const drawBack = ease(w / 0.68), release = ease((w - 0.68) / 0.32);
    this.body.rotation.y = mix(mix(0, 0.42, drawBack), -0.14, release) - f * 0.22;
    this.body.rotation.x = f * 0.12;
    this.head.rotation.y = -this.body.rotation.y * 0.55;
    this.throwingArm.shoulder.rotation.set(mix(mix(-0.08, 2.3, drawBack), -2.05, release) + f * 1.25, 0, -0.2);
    this.throwingArm.elbow.rotation.x = mix(mix(-0.4, -1.25, drawBack), 0.7, release) - f * 1.3;
    this.arms[0].shoulder.rotation.set(-0.45 + drawBack * 0.15, 0, 0.22);
    this.arms[0].elbow.rotation.x = -1.25;
    this.legs[0].rotation.x = Math.sin(w * Math.PI) * 0.7;
    this.legs[1].rotation.x = -f * 0.12;
    this.robot.updateMatrixWorld(true);
  }

  _ball() {
    this.ball = new THREE.Group();
    this.ball.visible = false;
    this.scene.add(this.ball);
    const white = this._material('#fff6dc', { roughness: 0.55 });
    this._mesh(this._geometry(new THREE.SphereGeometry(0.095, 18, 12)), white, this.ball);
    const seam = this._material('#b65342');
    const seamGeometry = this._geometry(new THREE.TorusGeometry(0.091, 0.004, 3, 32));
    const first = this._mesh(seamGeometry, seam, this.ball); first.rotation.y = Math.PI / 3;
    const second = this._mesh(seamGeometry, seam, this.ball); second.rotation.y = -Math.PI / 3;
  }

  _history() {
    const settings = this.config.render?.history;
    if (!settings) return;
    if (!['duration', 'fadeDuration', 'opacity', 'trailLength', 'sampleInterval'].every(key => Number.isFinite(settings[key]))
      || settings.duration <= 0 || settings.sampleInterval <= 0
      || settings.fadeDuration < 0 || settings.fadeDuration > settings.duration
      || settings.opacity < 0 || settings.opacity > 1
      || !Number.isInteger(settings.trailLength) || settings.trailLength < 2) {
      throw new RangeError('Invalid ball history settings');
    }
    const capacity = settings.trailLength;
    const positions = new Float32Array(capacity * 3);
    const colors = new Float32Array(capacity * 4);
    const times = new Float64Array(capacity);
    const geometry = this._geometry(new THREE.BufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage));
    geometry.setDrawRange(0, 0);
    const trailMaterial = new THREE.LineBasicMaterial({ color: '#fff6dc', vertexColors: true, transparent: true, depthWrite: false, opacity: settings.opacity });
    this.materials.add(trailMaterial);
    const trail = new THREE.Line(geometry, trailMaterial);
    // The buffer changes without new geometry allocation on each pitch.
    trail.frustumCulled = false;
    trail.visible = false;
    this.scene.add(trail);
    const radius = this.ball.children[0].geometry.parameters.radius;
    const markerMaterial = new THREE.MeshBasicMaterial({ color: '#ffe4a0', transparent: true, depthWrite: false, depthTest: false, opacity: settings.opacity, side: THREE.DoubleSide });
    this.materials.add(markerMaterial);
    const marker = new THREE.Mesh(this._geometry(new THREE.RingGeometry(radius * 0.72, radius, 32)), markerMaterial);
    marker.visible = false;
    marker.renderOrder = 1;
    this.scene.add(marker);
    this.history = { settings, capacity, positions, colors, times, trail, marker, pitchId: null, count: 0, lastSampleTime: null, markerTime: null, markerKind: null };
  }

  _updateHistory(engine) {
    const history = this.history;
    if (!history) return;
    const { settings, capacity, positions, colors, times, trail, marker } = history;
    const pitch = engine.pitch;
    if (pitch && pitch.id !== history.pitchId) {
      history.pitchId = pitch.id;
      history.count = 0;
      history.lastSampleTime = null;
      history.markerTime = null;
      history.markerKind = null;
      marker.visible = false;
    }

    if (pitch?.release && engine.time >= pitch.startTime) {
      // Resample elapsed positions on the same path the engine renders. A slow
      // frame cannot turn this into a prediction or an unbounded catch-up loop.
      const firstTime = Math.max(pitch.startTime, engine.time - (capacity - 1) * settings.sampleInterval);
      let sampleTime = Math.max(firstTime, history.lastSampleTime === null ? pitch.startTime : history.lastSampleTime + settings.sampleInterval);
      for (let index = 0; index < capacity && sampleTime <= engine.time; index++, sampleTime += settings.sampleInterval) {
        const position = pitch.hit && sampleTime >= pitch.hit.time ? hitPosition(pitch.hit, sampleTime) : pitchPosition(pitch, sampleTime);
        if (history.count === capacity) {
          positions.copyWithin(0, 3);
          times.copyWithin(0, 1);
          history.count--;
        }
        const offset = history.count++;
        positions.set([position.x, position.y, position.z], offset * 3);
        times[offset] = sampleTime;
        history.lastSampleTime = sampleTime;
      }
      if (pitch.hit && history.markerKind !== 'contact') {
        marker.position.set(pitch.hit.origin.x, pitch.hit.origin.y, pitch.hit.origin.z);
        history.markerTime = pitch.hit.time;
        history.markerKind = 'contact';
      } else if (!pitch.hit && engine.time >= pitch.arrivalTime && history.markerKind === null) {
        // Use the exact crossing, even when no render frame lands on arrival.
        const position = pitchPosition(pitch, pitch.arrivalTime);
        marker.position.set(position.x, position.y, position.z);
        history.markerTime = pitch.arrivalTime;
        history.markerKind = 'arrival';
      }
    }

    const fade = time => {
      const remaining = settings.duration - (engine.time - time);
      return settings.fadeDuration > 0 ? clamp(remaining / settings.fadeDuration) : Number(remaining > 0);
    };
    let expired = 0;
    while (expired < history.count && fade(times[expired]) === 0) expired++;
    if (expired) {
      positions.copyWithin(0, expired * 3);
      times.copyWithin(0, expired);
      history.count -= expired;
    }
    for (let index = 0; index < history.count; index++) colors.set([1, 1, 1, fade(times[index])], index * 4);
    trail.geometry.setDrawRange(0, history.count);
    trail.geometry.attributes.position.needsUpdate = true;
    trail.geometry.attributes.color.needsUpdate = true;
    trail.visible = history.count > 1;
    marker.material.opacity = settings.opacity * (history.markerTime === null ? 0 : fade(history.markerTime));
    marker.visible = marker.material.opacity > 0;
    marker.quaternion.copy(this.camera.quaternion);
  }

  _recover(progress) {
    const t = ease(progress);
    this._pose(1, 1);
    this.body.rotation.y = mix(-0.36, 0, t);
    this.body.rotation.x = mix(0.12, 0, t);
    this.head.rotation.y = -this.body.rotation.y * 0.55;
    this.throwingArm.shoulder.rotation.x = mix(-0.8, -0.08, t);
    this.throwingArm.elbow.rotation.x = mix(-0.6, -0.4, t);
    this.arms[0].shoulder.rotation.x = mix(-0.3, -0.45, t);
    this.legs[1].rotation.x = mix(-0.12, 0, t);
    this.robot.updateMatrixWorld(true);
  }

  _bat() {
    this.bat = new THREE.Group(); this.scene.add(this.bat);
    const wood = this._material('#eac18a', { roughness: 0.57 });
    const grip = this._material('#314c4a');
    const barrel = this._mesh(this._geometry(new THREE.CylinderGeometry(0.077, 0.06, 0.58, 12)), wood, this.bat, [0, 0.02, 0]);
    barrel.castShadow = false;
    this._mesh(this._geometry(new THREE.CylinderGeometry(0.038, 0.029, 0.44, 10)), grip, this.bat, [0, -0.48, 0]);
    this._mesh(this._geometry(new THREE.CylinderGeometry(0.057, 0.057, 0.045, 10)), wood, this.bat, [0, -0.72, 0]);
    this.bat.rotation.z = -0.7;
  }

  getReleasePosition() {
    this._pose(1, 0);
    const position = this.throwingArm.grip.getWorldPosition(new THREE.Vector3());
    return { x: position.x, y: position.y, z: position.z };
  }

  resize({ zoneRect, width, height }) {
    if (this.disposed || !(width > 0 && height > 0) || !(zoneRect?.width > 0 && zoneRect?.height > 0)) return;
    this.width = width; this.height = height;
    this.renderer.setSize(width, height, false);
    const near = this.camera.near, distance = this.camera.position.z - HIT_PLANE.z;
    const spanX = near * HIT_PLANE.size / distance * width / zoneRect.width;
    const spanY = near * HIT_PLANE.size / distance * height / zoneRect.height;
    const left = near * (-HIT_PLANE.size / 2 - this.camera.position.x) / distance - zoneRect.left / width * spanX;
    const top = near * (HIT_PLANE.centerY + HIT_PLANE.size / 2 - this.camera.position.y) / distance + zoneRect.top / height * spanY;
    this.camera.aspect = width / height;
    this.camera.projectionMatrix.makePerspective(left, left + spanX, top, top - spanY, near, this.camera.far);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.camera.updateMatrixWorld(true);
  }

  projectLogical(point) {
    const world = logicalToWorld(point);
    const projected = new THREE.Vector3(world.x, world.y, world.z).project(this.camera);
    return { x: (projected.x + 1) / 2 * this.width, y: (1 - projected.y) / 2 * this.height };
  }

  update(engine, aim = { x: 0.5, y: 0.5 }) {
    if (this.disposed) return;
    const state = engine.state === 'PAUSED' ? engine.pausedFrom : engine.state;
    const phaseLength = engine.phaseEnd - engine.phaseStart;
    const phaseProgress = phaseLength > 0 ? clamp((engine.time - engine.phaseStart) / phaseLength) : 0;
    if (state === 'WINDUP') this._pose(phaseProgress, 0);
    else if (['PITCHING', 'HIT', 'MISS'].includes(state)) this._pose(1, (engine.time - (engine.pitch?.startTime ?? engine.time)) / 0.35);
    else if (state === 'RECOVERY') this._recover(phaseProgress);
    else this._pose(0, 0);
    const position = typeof engine.ballPosition === 'function' ? engine.ballPosition() : null;
    this.ball.visible = Boolean(position) || state === 'WINDUP';
    if (position) this.ball.position.set(position.x, position.y, position.z);
    else if (state === 'WINDUP') this.throwingArm.grip.getWorldPosition(this.ball.position);
    if (this.ball.visible) this.ball.rotation.set(engine.time * 5, engine.time * 7, engine.time * 2);
    const point = aim.position ?? aim;
    const batPosition = logicalToWorld({ x: clamp(point.x ?? 0.5), y: clamp(point.y ?? 0.5) });
    this.bat.position.set(batPosition.x, batPosition.y, batPosition.z);
    const swingDuration = this.config.render?.swingDuration;
    const swingProgress = swingDuration > 0 ? (engine.time - engine.lastSwingTime) / swingDuration : Infinity;
    const swing = swingProgress >= 0 && swingProgress < 1 ? Math.sin(swingProgress * Math.PI) * this.config.render.swingAngle : 0;
    this.bat.rotation.set(0, -swing, -0.7 + swing);
    this._updateHistory(engine);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.sun.shadow.map?.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
    this.scene.clear();
    this.metrics.disposed = true;
  }
}
