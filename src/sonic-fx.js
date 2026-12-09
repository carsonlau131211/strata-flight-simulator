import * as THREE from 'three';

// Presentation-only condensation, not a simulation of pressure, humidity or sound.
// Aircraft convention: metres, local -Z forward, +Z aft. Tuned for the 18.92 m F-22.
// Call update AFTER positioning the aircraft/camera and BEFORE rendering.
const TAU = Math.PI * 2;
const DURATION = 1.45;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const smooth = (lo, hi, x) => { const t = clamp((x - lo) / (hi - lo), 0, 1); return t * t * (3 - 2 * t); };

const vertexShader = /* glsl */`
  uniform float uTime, uRadius, uLength, uWidth, uKind, uSeed;
  varying vec2 vUv;
  varying vec3 vLocal;
  void main() {
    vUv = uv;
    float a = uv.x * 6.28318530718;
    float t = uv.y;
    float flutter = sin(a * 7.0 + t * 12.0 + uSeed) * 0.025
                  + sin(a * 13.0 - t * 7.0 + uTime * 1.1) * 0.013;
    float r;
    float z;
    if (uKind < 0.5) {
      // A slightly bowed, open shell, never a closed white cone or a blast sphere.
      r = (0.24 + uRadius * pow(t, 0.90)) * (1.0 + flutter * t);
      z = t * uLength;
    } else {
      // Soft annular ribbon, not a solid torus. Advects downstream as a whole.
      r = uRadius + (t - 0.5) * uWidth;
      r *= 1.0 + flutter * 0.6;
      z = (t - 0.5) * uWidth * 0.65 + sin(a * 5.0 + uSeed) * 0.10;
    }
    vLocal = vec3(cos(a) * r, sin(a) * r * 0.88, z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.0);
  }
`;
const fragmentShader = /* glsl */`
  uniform float uTime, uOpacity, uKind, uSeed;
  uniform vec3 uTint;
  varying vec2 vUv;
  varying vec3 vLocal;
  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.yzx + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float noise(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash(i), hash(i+vec3(1,0,0)), f.x),
                   mix(hash(i+vec3(0,1,0)), hash(i+vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i+vec3(0,0,1)), hash(i+vec3(1,0,1)), f.x),
                   mix(hash(i+vec3(0,1,1)), hash(i+vec3(1,1,1)), f.x), f.y), f.z);
  }
  void main() {
    float a = vUv.x * 6.28318530718;
    // Circular noise coordinates keep the seam invisible. Slow evolution: no strobe.
    vec3 p = vec3(cos(a)*3.7, sin(a)*3.7, vUv.y*5.0-uTime*0.48+uSeed);
    float n = noise(p);
    float fine = noise(p*2.7 + vec3(4.0, 8.0, 1.0));
    float wisp = smoothstep(0.20, 0.76, n*0.74 + fine*0.26);
    float strands = 0.70 + 0.30*sin(a*17.0 + vUv.y*23.0 + n*4.0);
    float edge;
    if (uKind < 0.5) {
      edge = smoothstep(0.035, 0.23, vUv.y) * (1.0-smoothstep(0.74,1.0,vUv.y));
      // A luminous but non-flashing shoulder reads as the shock front.
      float shoulder = (vUv.y-0.77)/0.065;
      float front = exp(-shoulder*shoulder);
      edge *= 0.48 + front*0.70;
    } else {
      edge = pow(max(0.0, sin(vUv.y*3.14159265)), 1.7);
    }
    float alpha = uOpacity * edge * (0.16 + wisp*0.84) * strands;
    gl_FragColor = vec4(uTint, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

function ribbonGeometry(angular, longitudinal) {
  const count = (angular + 1) * (longitudinal + 1);
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const indices = new Uint16Array(angular * longitudinal * 6);
  let k = 0;
  for (let y = 0; y <= longitudinal; y++) {
    for (let x = 0; x <= angular; x++) {
      const i = y * (angular + 1) + x;
      const a = x / angular * TAU;
      // Real positions allow meaningful geometry inspection; shader sets final profile.
      positions[i * 3] = Math.cos(a);
      positions[i * 3 + 1] = Math.sin(a);
      positions[i * 3 + 2] = y / longitudinal;
      uvs[i * 2] = x / angular;
      uvs[i * 2 + 1] = y / longitudinal;
      if (x < angular && y < longitudinal) {
        const b = i + angular + 1;
        indices[k++] = i; indices[k++] = b; indices[k++] = i + 1;
        indices[k++] = b; indices[k++] = b + 1; indices[k++] = i + 1;
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.computeBoundingSphere();
  return g;
}

function material(kind, seed) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uOpacity: { value: 0 },
      uRadius: { value: 1 }, uLength: { value: 10 }, uWidth: { value: 1 },
      uKind: { value: kind }, uSeed: { value: seed },
      uTint: { value: new THREE.Color('#e6f4f7') },
      // Included explicitly: ShaderMaterial fog needs these uniforms.
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    },
    vertexShader: vertexShader.replace('varying vec3 vLocal;', 'varying vec3 vLocal;\n#include <fog_pars_vertex>').replace('gl_Position = projectionMatrix * modelViewMatrix * vec4(vLocal, 1.0);', 'vec4 mvPosition = modelViewMatrix * vec4(vLocal, 1.0);\ngl_Position = projectionMatrix * mvPosition;\n#include <fog_vertex>'),
    fragmentShader: fragmentShader.replace('varying vec3 vLocal;', 'varying vec3 vLocal;\n#include <fog_pars_fragment>'),
    transparent: true, depthTest: true, depthWrite: false,
    side: THREE.DoubleSide, blending: THREE.NormalBlending,
    fog: true, toneMapped: true,
  });
}

/**
 * F22-only procedural transonic visual. No audio, camera shake, overlay or particles.
 *
 * In the simulator, trigger(flight) consumes the fixed-step physics boomSerial once.
 * A serial-free visual preview can instead detect a sampled upward Mach-1 crossing,
 * with a separate preview-only cooldown. A supersonic spawn never bursts on its own.
 *
 * Optional controls: fx.opacity (0..1), update options.opacity (0..1),
 * flight.condensation (0..1 atmospheric/art-direction factor; default burst 0.85),
 * flight.sonicWake (0..1; default 0 = NO permanent visible supersonic vapor).
 * Explicit condensation enables a faint near-Mach precursor. This is stylized
 * vapor, not evidence that every aircraft forms a visible cone at Mach 1.
 */
export class SonicFX {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'F22 sonic condensation (visual only)';
    this.root.userData.visualOnly = true;
    this.root.visible = false;
    scene.add(this.root);
    this.opacity = 1;
    this._disposed = false;
    this._geometries = [ribbonGeometry(72, 18), ribbonGeometry(40, 10), ribbonGeometry(24, 6)];
    this._materials = [];
    this._rings = [];
    this._cone = this._mesh(0, 1.3);
    for (let i = 0; i < 3; i++) this._rings.push(this._mesh(1, 6.2 + i * 3.7));
    this._wake = this._mesh(0, 18.4);
    this.reset();
  }

  _mesh(kind, seed) {
    const m = material(kind, seed);
    this._materials.push(m);
    const mesh = new THREE.Mesh(this._geometries[0], m);
    // The actual extents live in vertex uniforms; avoid stale CPU bounding spheres.
    mesh.frustumCulled = false;
    mesh.renderOrder = kind === 1 ? 11 : 10;
    mesh.visible = false;
    this.root.add(mesh);
    return mesh;
  }

  reset() {
    this._flight = null;
    this._lastMach = NaN;
    this._seenSerial=0;
    this._armed = true;
    this._cooldown = 0;
    this._age = DURATION;
    this._time = 0;
    this._ambient = 0;
    this._wakeAmount = 0;
    this._burstMoisture = 0.85;
    this.root.visible = false;
    for (let i = 0; i < this._materials.length; i++) this._materials[i].uniforms.uOpacity.value = 0;
    for (let i = 0; i < this.root.children.length; i++) this.root.children[i].visible = false;
  }

  trigger(flight) {
    if (this._disposed || !flight || flight.id !== 'f22' || flight.crashed || flight.onGround) return false;
    if(Number.isInteger(flight.boomSerial)){
      // The production simulator owns a fixed-step event latch. Never second-guess it from rendered frames.
      if(this._flight!==flight){this.reset();this._flight=flight;}
      if(flight.boomSerial<=this._seenSerial)return false;
      this._seenSerial=flight.boomSerial;
    }else if (this._flight !== flight || !this._armed || this._cooldown > 0 ||
        !Number.isFinite(this._lastMach) || this._lastMach >= 1 || !Number.isFinite(flight.mach) || flight.mach < 1) return false;
    this._age = 0;
    this._cooldown = 2.2;
    this._armed = false;
    this._burstMoisture = Number.isFinite(flight.condensation) ? clamp(flight.condensation, 0, 1) : 0.85;
    return true;
  }

  update(dt, flight, options) {
    if (this._disposed) return;
    if (!flight || flight.id !== 'f22' || flight.crashed || flight.onGround || !Number.isFinite(flight.mach) || !flight.pos || !flight.quat) {
      this.reset();
      return;
    }
    dt = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    if (this._flight !== flight) {
      this.reset();
      this._flight = flight;
      this._lastMach = flight.mach;
      this._armed = flight.mach < 1;
    }
    this._time = (this._time + dt) % 4096;
    this._cooldown = Math.max(0, this._cooldown - dt);
    this._age = Math.min(DURATION, this._age + dt);
    if (flight.mach < 0.97 && this._cooldown === 0) this._armed = true;
    if(!Number.isInteger(flight.boomSerial))this.trigger(flight);
    this._lastMach = flight.mach;
    // Exact translation attachment prevents the aircraft outrunning a 1.45 s burst.
    // Aircraft-local orientation also avoids detached shells during rapid rolls.
    this.root.position.copy(flight.pos);
    this.root.quaternion.copy(flight.quat);
    const low = options && options.quality === 'low';
    const medium = options && options.quality === 'medium';
    const reduced = !!(options && options.reducedMotion);
    const cockpit = !!(options && options.view === 'cockpit');
    const q = low ? 2 : medium ? 1 : 0;
    const opacity = clamp(Number.isFinite(this.opacity) ? this.opacity : 1, 0, 1)
      * (options && Number.isFinite(options.opacity) ? clamp(options.opacity, 0, 1) : 1)
      * (cockpit ? 0.24 : 1) * (reduced ? 0.48 : 1);
    const moisture = Number.isFinite(flight.condensation) ? clamp(flight.condensation, 0, 1) : 0;
    const ambientTarget = moisture * (1 - smooth(0.025, 0.105, Math.abs(flight.mach - 1))) * 0.095;
    this._ambient += (ambientTarget - this._ambient) * (1 - Math.exp(-dt * 3));
    const t = this._age / DURATION;
    const envelope = smooth(0, 0.105, this._age) * (1 - smooth(0.35, 1, t));
    const burst = envelope * this._burstMoisture;
    const cone = this._cone;
    const cu = cone.material.uniforms;
    cone.geometry = this._geometries[q];
    cone.position.set(0, 0.05, -4.6 + t * 1.8);
    cu.uTime.value = this._time;
    cu.uRadius.value = 6.7 + t * 1.6;
    cu.uLength.value = 10.8 + t * 2.0;
    cu.uOpacity.value = opacity * (burst * 0.67 + this._ambient);
    cone.visible = cu.uOpacity.value > 0.001;
    const ringCount = low || reduced ? 1 : medium ? 2 : 3;
    for (let i = 0; i < 3; i++) {
      const mesh = this._rings[i];
      const u = mesh.material.uniforms;
      const age = this._age - i * 0.17 - 0.045;
      const life = 1.06;
      const p = clamp(age / life, 0, 1);
      const fade = smooth(0, 0.13, age) * (1 - smooth(0.28, 1, p));
      mesh.geometry = this._geometries[q];
      mesh.position.set(0, 0.04, -1.8 + p * (reduced ? 10 : 17));
      u.uRadius.value = 2.3 + Math.pow(p, 0.78) * (reduced ? 4.1 : 7.8);
      u.uWidth.value = 0.75 + p * 1.25;
      u.uTime.value = this._time;
      u.uOpacity.value = opacity * this._burstMoisture * fade * (0.52 - i * 0.085);
      mesh.visible = i < ringCount && age >= 0 && age < life && u.uOpacity.value > 0.001;
    }
    // Opt-in atmospheric wake: angle mu=asin(1/M), safely clamped near M1.
    // Condensation is NOT guaranteed just because flow is supersonic.
    const wakeRequest = Number.isFinite(flight.sonicWake) ? clamp(flight.sonicWake, 0, 1) : 0;
    const wakeTarget = wakeRequest * smooth(1.04, 1.22, flight.mach);
    this._wakeAmount += (wakeTarget - this._wakeAmount) * (1 - Math.exp(-dt * 2));
    const wake = this._wake;
    const wu = wake.material.uniforms;
    wake.geometry = this._geometries[q];
    wake.position.set(0, 0.03, 4.4);
    const machSlope = 1 / Math.sqrt(Math.max(0.35, flight.mach * flight.mach - 1));
    wu.uLength.value = 15;
    wu.uRadius.value = Math.min(10, 15 * machSlope);
    wu.uTime.value = this._time;
    wu.uOpacity.value = opacity * this._wakeAmount * 0.075;
    wake.visible = !low && wu.uOpacity.value > 0.001;
    this.root.visible = cone.visible || wake.visible || this._rings[0].visible || this._rings[1].visible || this._rings[2].visible;
  }

  dispose() {
    if (this._disposed) return;
    this.reset();
    this.root.removeFromParent();
    for (let i = 0; i < this._geometries.length; i++) this._geometries[i].dispose();
    for (let i = 0; i < this._materials.length; i++) this._materials[i].dispose();
    this._disposed = true;
  }
}
