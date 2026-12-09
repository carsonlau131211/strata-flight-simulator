import * as THREE from 'three';

// Gameplay approximations, not flight-training or operational aircraft data.
// SI internally; local nose -Z, up +Y. Heading 0 north, 90 east.
const G = 9.80665, RHO0 = 1.225, KNOT = 1.94384449, FT = 3.2808399;
const RAD = Math.PI / 180, TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const ZERO = new THREE.Vector3();
const FORWARD = new THREE.Vector3(0, 0, -1);
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const DEFAULT_RUNWAY = { x: 0, z: 0, length: 3000, width: 60, y: 5 };

const basePlanes = {
  c172: Object.freeze({ id: 'c172', name: 'Cessna 172', mass: 1050, wingArea: 16.2,
    cl0: 0.24, clAlpha: 5.1, clMax: 1.55, cd0: 0.029, induced: 0.055,
    thrust: 2400, cruise: 55, approach: 34, takeoff: 28, gearHeight: 1.35,
    fixedGear: true, rollRate: 42 * RAD, pitchAuthority: 0.14, maxBank: 75 * RAD,
    maxSink: 3.1, maxLandingSpeed: 48, maxBankLanding: 12 * RAD, flapLimit: 58 }),
  b738: Object.freeze({ id: 'b738', name: 'Boeing 737-800', mass: 60000, wingArea: 125,
    cl0: 0.25, clAlpha: 5.5, clMax: 1.65, cd0: 0.024, induced: 0.045,
    thrust: 240000, cruise: 135, approach: 70, takeoff: 65, gearHeight: 3.2,
    fixedGear: false, rollRate: 28 * RAD, pitchAuthority: 0.115, maxBank: 65 * RAD,
    maxSink: 4.5, maxLandingSpeed: 92, maxBankLanding: 10 * RAD, flapLimit: 115 }),
  f22: Object.freeze({ id: 'f22', name: 'F-22 Airshow', mass: 18000, wingArea: 78,
    cl0: 0.17, clAlpha: 4.1, clMax: 1.55, cd0: 0.023, induced: 0.065,
    thrust: 145000, abThrust: 310000, cruise: 170, approach: 85, takeoff: 62,
    gearHeight: 2.18, fixedGear: false, rollRate: 100 * RAD,
    pitchAuthority: 0.24, maxBank: 110 * RAD, maxSink: 6,
    maxLandingSpeed: 125, maxBankLanding: 14 * RAD, flapLimit: 145 })
};
// Distinct, fictional game tuning; not aircraft performance data.
const transport=(id,name,mass,wingArea,thrust,cruise,approach,gearHeight,over={})=>Object.freeze({...basePlanes.b738,id,name,mass,wingArea,thrust,cruise,approach,takeoff:approach*.91,gearHeight,maxLandingSpeed:approach*1.36,maxSink:5.3,...over});
export const PLANES=Object.freeze({...basePlanes,
 b748:transport('b748','Boeing 747-8',260000,525,1060000,144,73,5.8,{rollRate:23*RAD}),
 b77w:transport('b77w','Boeing 777-300ER',210000,430,855000,148,72,5.5),
 a359:transport('a359','Airbus A350-900',185000,393,749000,142,69,5.2),
 a388:transport('a388','Airbus A380',350000,715,1390000,140,74,6.5,{rollRate:20*RAD}),
 conc:transport('conc','Concorde',108000,285,555000,172,85,3.9,{cd0:.018,induced:.053,abThrust:1050000,clAlpha:4.85}),
 f18:transport('f18','F/A-18 Airshow',15000,57,105000,158,79,2.2,{abThrust:180000,rollRate:76*RAD,pitchAuthority:.19})
});

function wrap(a) { return ((a + Math.PI) % TAU + TAU) % TAU - Math.PI; }
function density(height) { return RHO0 * Math.exp(-Math.max(0, height) / 8500); }
function soundSpeed(height) { return Math.sqrt(1.4 * 287.05 * Math.max(216.65, 288.15 - Math.max(0, height) * 0.0065)); }
function smooth(a, b, x) { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }

export class Flight {
  constructor(id = 'c172', spawn = 'harbor') {
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this._fwd = new THREE.Vector3(); this._up = new THREE.Vector3();
    this._right = new THREE.Vector3(); this._flow = new THREE.Vector3();
    this._lift = new THREE.Vector3(); this._force = new THREE.Vector3();
    this._old = new THREE.Vector3(); this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.reset(id, spawn);
  }

  reset(id = this.id, spawn = 'harbor') {
    if (!PLANES[id]) throw new RangeError(`Unknown aircraft: ${id}`);
    if (!['harbor', 'runway', 'approach', 'sonic'].includes(spawn) || (spawn === 'sonic' && id !== 'f22')) throw new RangeError(`Unknown spawn for ${id}: ${spawn}`);
    this.id = id; this.config = PLANES[id];
    const p = this.config;
    this.spawn = spawn; this.heading = (spawn === 'sonic' ? 180 : spawn === 'harbor' ? 330 : 0) * RAD;
    this.pitch = 0; this.roll = 0; this.throttle = 0;
    this.gear = (spawn === 'harbor' || spawn === 'sonic') && !p.fixedGear ? 0 : 1;
    this.flaps = spawn === 'approach' ? 2 : 0;
    this.brake = false; this.afterburner = false; this.augment = 0; this.stall = false;
    // Serial belongs to this Flight instance, survives reset, and never fires on reset.
    this.boomSerial ??= 0; this._boomArmed ??= true; this._boomBelowTime = 0;
    this.crashed = false; this.onGround = spawn === 'runway';
    this.distance = 0; this.lastLanding = null; this.event = ''; this.info = '';
    this._landingRecorded = false; this._airtime = 0; this._cobraTime = 0;
    this._cobraCooldown = 0; this._time = 0; this._rollVelocity = 0;
    this._trimGamma = spawn === 'approach' ? -3 * RAD : 0;
    this.pos.set(spawn === 'harbor' ? -1900 : 0,
      spawn === 'harbor' ? 430 : 5 + (spawn === 'approach' ? 15 + 1800 * Math.tan(3 * RAD) : p.gearHeight),
      spawn === 'harbor' ? -700 : spawn === 'runway' ? 1250 : 3300);
    if (spawn === 'sonic') this.pos.set(3000, 900, 8500);
    const speed = this.onGround ? 0 : spawn === 'sonic' ? 0.94 * soundSpeed(this.pos.y) : spawn === 'approach' ? p.approach : p.cruise;
    this.vel.set(Math.sin(this.heading) * speed * Math.cos(this._trimGamma),
      speed * Math.sin(this._trimGamma), -Math.cos(this.heading) * speed * Math.cos(this._trimGamma));
    if (!this.onGround) {
      const q = 0.5 * density(this.pos.y) * speed * speed;
      const cl = p.mass * G * Math.cos(this._trimGamma) / (q * p.wingArea);
      this.pitch = this._trimGamma + this._trimAlpha(cl);
      const drag = q * p.wingArea * this._dragCoefficient(cl, speed);
      this.throttle = clamp((drag + p.mass * G * Math.sin(this._trimGamma)) / this._maxThrust(speed), 0, 0.9);
    }
    if (spawn === 'sonic') this.throttle = 0.88;
    this._orientation(); this._telemetry();
    this._boomMach = this.onGround ? null : this.mach;
    return this;
  }

  toggleGear() {
    if (this.config.fixedGear) { this.event = 'Fixed landing gear'; return false; }
    if (this.onGround || this.crashed) { this.event = 'Gear locked on ground'; return false; }
    this.gear = this.gear > 0.5 ? 0 : 1;
    this.event = this.gear ? 'Gear down' : 'Gear up'; return true;
  }
  cycleFlaps() {
    if (this.crashed) return false;
    this.flaps = (this.flaps + 1) % 5;
    this.event = `Flaps ${this.flaps}/4`; return true;
  }
  toggleBrake() {
    if (this.crashed) return false;
    this.brake = !this.brake;
    this.event = this.brake ? 'Wheel brakes armed' : 'Wheel brakes released'; return true;
  }
  cobra() {
    if (this.id !== 'f22' || this.onGround || this.crashed || this.pos.y < 120 ||
        this.speed < 80 || this.speed > 280 || this._cobraCooldown > 0) {
      this.event = 'Cobra unavailable: F-22, 120 m altitude, 80–280 m/s, cooldown'; return false;
    }
    this._cobraTime = 2.4; this._cobraCooldown = 8;
    this.vel.multiplyScalar(0.72); // Explicit arcade energy cost; no combat model.
    this.event = 'Airshow cobra — energy lost'; this._telemetry(); return true;
  }

  _orientation() {
    this.quat.setFromEuler(this._euler.set(this.pitch, -this.heading, -this.roll, 'YXZ'));
    this._fwd.copy(FORWARD).applyQuaternion(this.quat);
    this._up.copy(UP).applyQuaternion(this.quat);
    this._right.copy(RIGHT).applyQuaternion(this.quat);
  }
  _trimAlpha(cl) {
    const p = this.config;
    return clamp((cl - p.cl0 - this.flaps * 0.16) / p.clAlpha, -0.10, 0.22);
  }
  _maxThrust(speed) {
    const p = this.config;
    if (this.id === 'c172') return p.thrust * Math.max(0.32, 1 - speed / 160) * Math.pow(density(this.pos.y) / RHO0, 0.7);
    const max = p.thrust + (p.abThrust ? (p.abThrust - p.thrust) * this.augment : 0);
    return max * Math.max(0.65, 1 - speed / 1500) * Math.pow(density(this.pos.y) / RHO0, 0.35);
  }
  _dragCoefficient(cl, speed) {
    const p = this.config, mach = speed / soundSpeed(this.pos.y);
    // Fictional airshow curve: smooth onset, broad transonic peak, lower settled drag.
    const wave = this.id === 'f22' ? 0.017 * smooth(0.82, 1.04, mach) - 0.007 * smooth(1.04, 1.32, mach) :
      this.id === 'c172' ? 0 : 0.035 * clamp((mach - 0.82) / 0.25, 0, 1);
    return p.cd0 + p.induced * cl * cl + this.gear * 0.012 + this.flaps * 0.014 + wave + (this.brake && !this.onGround ? (this.id === 'c172' ? 0.033 : 0.075) : 0);
  }
  _updateBoom(dt, startMach, wasAirborne) {
    const mach = this.vel.length() / soundSpeed(this.pos.y);
    if (this.id !== 'f22' || !wasAirborne || this.onGround || this.crashed) {
      this._boomBelowTime = 0; this._boomMach = null; return;
    }
    const previous = this._boomMach ?? startMach;
    // Only continuously airborne simulation time STRICTLY below .95 can re-arm.
    if (previous < 0.95 && startMach < 0.95 && mach < 0.95) {
      this._boomBelowTime += dt;
      if (this._boomBelowTime >= 1) this._boomArmed = true;
    } else this._boomBelowTime = 0;
    if (this._boomArmed && previous < 1 && startMach < 1 && mach >= 1 && mach > startMach) {
      this.boomSerial++; this._boomArmed = false; this._boomBelowTime = 0;
      this.event = 'Sonic boom — airshow pass';
    }
    this._boomMach = mach;
  }
  _telemetry() {
    this.speed = this.vel.length();
    this.ias = this.speed * Math.sqrt(density(this.pos.y) / RHO0) * KNOT;
    this.altitude = this.pos.y * FT; this.vs = this.vel.y * FT * 60;
    this.hdg = ((this.heading / RAD) % 360 + 360) % 360;
    this.mach = this.speed / soundSpeed(this.pos.y);
    this.info = this.crashed ? this.event : this.stall ? 'STALL — lower nose, add power' :
      this.afterburner ? 'AFTERBURNER' : this.onGround ? (this.brake ? 'Wheel brakes' : 'On runway') :
      this.gear > 0.5 && !this.config.fixedGear ? 'Gear down' : 'Trim assist';
  }

  // Call at a fixed timestep (recommended 1/120 or 1/60 s). No random or wall-clock state.
  update(dt, controls = {}, world = {}) {
    if (!Number.isFinite(dt) || dt <= 0 || this.crashed) return;
    // Substeps protect callers with frame-sized dt; do not discard elapsed time.
    const n = Math.ceil(dt / (1 / 120)), h = dt / n;
    for (let i = 0; i < n && !this.crashed; i++) this._step(h, controls, world);
    this._telemetry();
  }

  _step(dt, controls, world) {
    const p = this.config, runway = world.runwayAt?.(this.pos.x,this.pos.z) || world.runway || DEFAULT_RUNWAY;
    const input = key => Number.isFinite(controls[key]) ? clamp(controls[key], -1, 1) : 0;
    const cp = input('pitch'), cr = input('roll'), cy = input('yaw');
    this._time += dt; this._cobraCooldown = Math.max(0, this._cobraCooldown - dt);
    this.throttle = clamp(this.throttle + input('thrust') * dt * 0.24, 0, 1);
    this.afterburner = !!p.abThrust && this.throttle > 0.92 && !this.onGround;
    const augmentTarget = this.afterburner ? smooth(0.92, 1, this.throttle) : 0;
    this.augment = p.abThrust ? clamp(this.augment + (augmentTarget - this.augment) * (1 - Math.exp(-dt / (augmentTarget > this.augment ? 1.4 : 0.8))), 0, 1) : 0;
    const wasAirborne = !this.onGround;
    this._old.copy(this.pos);
    let speed = this.vel.length();
    const startMach = speed / soundSpeed(this.pos.y);
    const handling = this.id === 'f22' ? 1 - 0.14 * smooth(0.85, 1.45, startMach) : 1;
    const q = 0.5 * density(this.pos.y) * speed * speed;
    const gamma = Math.atan2(this.vel.y, Math.hypot(this.vel.x, this.vel.z));
    const clNeeded = p.mass * G / Math.max(1, q * p.wingArea * Math.max(0.3, Math.cos(this.roll)));
    const trimAlpha = this._trimAlpha(clNeeded);
    if (this.onGround) {
      this.roll *= Math.exp(-dt * 6);
      const targetPitch = cp > 0 ? cp * 0.20 * clamp(speed / p.takeoff, 0, 1) : cp * 0.04;
      this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-dt * 2.5));
      this.heading += (cy + cr * 0.55) * 0.45 * clamp(speed / 10, 0, 1) * dt / (1 + speed / 45);
    } else {
      this._airtime += dt;
      // Neutral controls damp bank and flight-path error. Pilot retains full authority.
      const rollTargetRate = cr * p.rollRate * handling - this.roll * (Math.abs(cr) < 0.02 ? 0.7 : 0.12);
      this._rollVelocity += (rollTargetRate - this._rollVelocity) * (1 - Math.exp(-dt * 5));
      this.roll = clamp(this.roll + this._rollVelocity * dt, -p.maxBank, p.maxBank);
      let targetPitch = gamma + trimAlpha - (gamma - this._trimGamma) * 0.48 + cp * p.pitchAuthority * handling;
      if (this._cobraTime > 0) {
        const elapsed = 2.4 - this._cobraTime;
        targetPitch = gamma + Math.sin(Math.PI * elapsed / 2.4) * 1.45;
        this._cobraTime = Math.max(0, this._cobraTime - dt);
      }
      this.pitch += (clamp(targetPitch, -1.15, 1.5) - this.pitch) * (1 - Math.exp(-dt * (this._cobraTime ? 5 : 2.8)));
      const course = Math.atan2(this.vel.x, -this.vel.z);
      this.heading += (wrap(course - this.heading) * 1.8 + cy * 0.30 * handling) * dt;
    }
    this.heading = wrap(this.heading);
    this._orientation();
    this._flow.copy(this.vel).normalize();
    const alpha = speed > 1 ? Math.atan2(-this._flow.dot(this._up), this._flow.dot(this._fwd)) : 0;
    this.aoa = alpha;
    const stallAngle = (16 + this.flaps * 1.4) * RAD;
    const excess = Math.max(0, Math.abs(alpha) - stallAngle);
    let cl = clamp(p.cl0 + this.flaps * 0.16 + p.clAlpha * alpha, -p.clMax, p.clMax + this.flaps * 0.23);
    // A continuous stall curve retains residual lift, and adds broadside drag.
    cl *= 0.22 + 0.78 * Math.exp(-excess * 7);
    this.stall = !this.onGround && (Math.abs(alpha) > stallAngle || (clNeeded > p.clMax + this.flaps * 0.23 && speed < p.takeoff));
    const drag = q * p.wingArea * (this._dragCoefficient(cl, speed) + 1.3 * Math.sin(excess) ** 2);
    const lift = q * p.wingArea * cl;
    this._lift.copy(this._up).addScaledVector(this._flow, -this._up.dot(this._flow)).normalize();
    this._force.copy(this._fwd).multiplyScalar(this._maxThrust(speed) * this.throttle);
    this._force.addScaledVector(this._flow, -drag).addScaledVector(this._lift, lift);
    this._force.y -= p.mass * G;
    // Weathercock stability and rudder sideforce; banked lift provides the turn.
    const sideslip = this.vel.dot(this._right);
    this._force.addScaledVector(this._right, -sideslip * p.mass * 0.35 + cy * p.mass * Math.min(speed, 120) * 0.08);

    if (this.onGround) {
      const verticalLift = lift * this._lift.y + this._fwd.y * this._maxThrust(speed) * this.throttle;
      if (verticalLift > p.mass * G * 1.01 && speed > p.takeoff * 0.85 && this.pitch > 0.035 && !this.brake) {
        this.onGround = false; this._landingRecorded = false; this._airtime = 0;
        this.vel.y = Math.max(this.vel.y, 0.5); this._trimGamma = 0;
        this.event = 'Liftoff';
      } else {
        this._force.y = 0; this.vel.y = 0;
        const horizontal = Math.hypot(this.vel.x, this.vel.z);
        if (horizontal > 0.0001) {
          const friction = p.mass * G * (this.brake ? 0.40 : 0.018) * Math.max(0.35, 1 - verticalLift / (p.mass * G));
          const decel = Math.min(horizontal / dt, friction / p.mass);
          this._force.x -= this.vel.x / horizontal * decel * p.mass;
          this._force.z -= this.vel.z / horizontal * decel * p.mass;
        } else if (this.brake && this.throttle * this._maxThrust(speed) < p.mass * G * 0.4) {
          this._force.x = 0; this._force.z = 0;
        }
        // Tires resist sideslip and follow nose-wheel steering.
        this._force.addScaledVector(this._right, -this.vel.dot(this._right) * p.mass * 4);
      }
    }
    this.vel.addScaledVector(this._force, dt / p.mass);
    this.pos.addScaledVector(this.vel, dt);
    this.distance += this.pos.distanceTo(this._old);
    this._collision(world, runway);
    // Collision has priority: an impact or touchdown cannot emit a crossing.
    this._updateBoom(dt, startMach, wasAirborne);
  }

  _collision(world, runway) {
    const p = this.config;
    const inRunway = (x, z) => Math.abs(x - runway.x) <= runway.width / 2 && Math.abs(z - runway.z) <= runway.length / 2;
    const terrain = (x, z) => {
      const value = world.terrainHeight ? world.terrainHeight(x, z) : 0;
      return Number.isFinite(value) ? value : 0;
    };
    const surfaceAt = (x,z) => inRunway(x,z) ? runway.y : (this.onGround ? world.taxiSurface?.(x,z) : null) ?? terrain(x,z);
    const clearance = this.gear > 0.5 ? p.gearHeight : p.gearHeight * 0.35;
    // Swept terrain/hazard probes prevent crossing thin ridges or the runway in one tick.
    const samples = Math.max(1, Math.ceil(this.pos.distanceTo(this._old) / 2));
    for (let i = 1; i <= samples; i++) {
      const t = i / samples;
      const x = THREE.MathUtils.lerp(this._old.x, this.pos.x, t);
      const y = THREE.MathUtils.lerp(this._old.y, this.pos.y, t);
      const z = THREE.MathUtils.lerp(this._old.z, this.pos.z, t);
      const hazard = world.hazards?.(x, y, z);
      if (hazard) { this._crash(typeof hazard === 'string' ? hazard : 'Obstacle collision'); return; }
      const surface = surfaceAt(x, z);
      if (y > surface + clearance + (this.onGround ? 0.015 : 0)) continue;
      if (!inRunway(x, z) && !(this.onGround && Number.isFinite(world.taxiSurface?.(x,z)))) { this._crash(surface <= 0.1 ? 'Water impact' : 'Terrain impact'); return; }
      if (this.onGround) {
        this.pos.y = surface + p.gearHeight; this.vel.y = 0;
        return;
      }
      const sink = Math.max(0, -this.vel.y);
      const course = Math.atan2(this.vel.x, -this.vel.z);
      const alignment = Math.min(Math.abs(wrap(course)), Math.abs(wrap(course - Math.PI)));
      const noseAlignment = Math.min(Math.abs(wrap(this.heading)), Math.abs(wrap(this.heading - Math.PI)));
      const offset = Math.abs(x - runway.x);
      const bank = Math.abs(this.roll), speed = this.vel.length();
      const northbound = Math.cos(course) >= 0;
      const longitudinal = runway.length / 2 + (northbound ? runway.z - z : z - runway.z);
      const touchdownZone = longitudinal >= 0 && longitudinal <= Math.min(900, runway.length * 0.3);
      const safe = this.gear > 0.95 && sink <= p.maxSink && bank <= p.maxBankLanding &&
        alignment < 15 * RAD && noseAlignment < 18 * RAD && speed <= p.maxLandingSpeed &&
        this.pitch > -8 * RAD && this.pitch < 20 * RAD && offset <= runway.width / 2 - 2;
      if (!safe) {
        this._crash(this.gear < 0.95 ? 'Gear-up impact' : sink > p.maxSink ? 'Hard landing' :
          bank > p.maxBankLanding ? 'Wing strike' : 'Unsafe runway touchdown'); return;
      }
      if (!this._landingRecorded && this._airtime > 0.25) {
        const score = Math.round(clamp(100 - 32 * (sink / p.maxSink) ** 2 -
          25 * (offset / (runway.width / 2)) ** 2 - 20 * (alignment / (15 * RAD)) ** 2 -
          15 * (bank / p.maxBankLanding) ** 2 - (touchdownZone ? 0 : 12), 0, 100));
        this.lastLanding = { score, sink, offset, bank, alignment: alignment / RAD,
          speed, x, z, longitudinal, touchdownZone, runway: northbound ? '36' : '18', time: this._time };
        this._landingRecorded = true; this.event = `Landing ${score}/100`;
      }
      this.onGround = true; this.pos.y = runway.y + p.gearHeight;
      this.vel.y = 0; this.pitch = Math.max(0, this.pitch); this.stall = false;
      this._trimGamma = 0; this._orientation(); return;
    }
    if (this.onGround) {
      // Runway departure, even at walking speed, is not a valid taxi surface in this world.
      const groundY=inRunway(this.pos.x,this.pos.z)?runway.y:world.taxiSurface?.(this.pos.x,this.pos.z);
      if(!Number.isFinite(groundY))this._crash('Runway excursion');else this.pos.y=groundY+p.gearHeight;
    }
  }
  _crash(reason) {
    this.crashed = true; this.onGround = false; this.stall = false; this.afterburner = false;
    this.augment = 0; this._boomBelowTime = 0; this._boomMach = null;
    this.event = reason; this.vel.copy(ZERO); this._telemetry();
  }
}
