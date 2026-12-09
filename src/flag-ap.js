// Fictional entertainment guidance only: not a real flight-training system.
// The director integrates bounded velocity changes, never relocates a Flight.
const FT = 3.2808399, KT = 1.94384449, RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const validAirport = a => a && ['x', 'y', 'z', 'length', 'width'].every(k => Number.isFinite(a[k]));
const densityRatio = y => Math.exp(-Math.max(0, y) / 8500);
const slew = (a, b, rate, dt) => a + clamp(b - a, -rate * dt, rate * dt);

export class FlightDirector {
  constructor() { this.reset(); }
  reset(f, airport) {
    this._state = {alt:false, spd:false, nav:false, ils:false,
      altFt:Math.round(f?.altitude ?? (f?.pos?.y ?? 300) * FT),
      spdKt:Math.round(f?.ias ?? 140), mode:'OFF', phase:'idle'};
    this._airportId = airport?.id; this._heading = f?.heading ?? 0;
    this._navHolding = false; this._goAround = false; this._speedTarget = null;
    return this.state;
  }
  get state() { return {...this._state}; }
  _mode() {
    const s = this._state;
    s.mode = s.ils ? 'ILS' : this._goAround ? 'GA' :
      [s.nav && 'NAV', s.alt && 'ALT', s.spd && 'SPD'].filter(Boolean).join('+') || 'OFF';
    if (s.mode === 'OFF') s.phase = 'idle';
  }
  command(key, value, f, airport) {
    const s = this._state;
    if (key === 'off') { this.reset(f, airport); return '自動駕駛已解除'; }
    if (key === 'set-alt' || key === 'set-spd') {
      const n = Number(value);
      if (!Number.isFinite(n)) return '請輸入有效目標';
      if (key === 'set-alt') s.altFt = Math.round(clamp(n, 100, 45000));
      else s.spdKt = Math.round(clamp(n, 35, 600));
      return key === 'set-alt' ? `高度目標 ${s.altFt} 呎` : `速度目標 ${s.spdKt} 節`;
    }
    if (!['alt','spd','nav','ils'].includes(key)) return '未知自動駕駛指令';
    if (!f || f.crashed || f.onGround || !Number.isFinite(f.pos?.y)) return '僅可在飛行中啟用';
    if ((key === 'nav' || key === 'ils') && !validAirport(airport)) return '請先選擇機場';
    const enable = typeof value === 'boolean' ? value : !s[key];
    if (key === 'ils' && enable) {
      const d = f.pos.z - (airport.z + airport.length / 2);
      const agl = f.pos.y - airport.y;
      // Reject a late/backwards capture; NAV can bring the player to the south fix.
      if (d < 250 || agl < f.config.gearHeight + 8 || Math.abs(wrap(f.heading)) > 85 * RAD ||
          Math.abs(f.pos.x - airport.x) > Math.max(1000, d * .7) || f.vel.length() > f.config.maxLandingSpeed * 1.6) {
        return 'ILS 尚未就緒：請先使用 NAV 返回南側進場點';
      }
      s.alt = true; s.spd = true; s.nav = false;
      s.spdKt = Math.round(f.config.approach * KT * Math.sqrt(densityRatio(airport.y)));
      s.phase = 'armed'; this._goAround = false;
    }
    s[key] = enable;
    if (key === 'nav' && enable) { s.ils = false; this._navHolding = false; s.phase = 'routing'; }
    if (key === 'alt' && enable && !s.ils) s.phase = 'capture';
    if (key === 'ils' && !enable) { s.phase = 'capture'; s.altFt = Math.round(f.pos.y * FT); }
    this._airportId = airport?.id; this._heading = f.heading;
    this._mode();
    return `${key.toUpperCase()} ${enable ? '已啟用' : '已解除'}`;
  }
  _abort(f, airport, reason) {
    const s = this._state;
    s.ils = false; s.nav = false; s.alt = true; s.spd = true;
    s.altFt = Math.round(Math.max(f.pos.y + 160, airport.y + 300) * FT);
    s.spdKt = Math.round(f.config.approach * 1.15 * KT * Math.sqrt(densityRatio(airport.y)));
    s.phase = 'go-around'; this._goAround = true; this._heading = 0;
    f.brake = false; f.event = `遊戲重飛：${reason}`; this._mode();
  }
  step(dt, f, input = {}, airport, world = {}) {
    if (!f || f.crashed || !Number.isFinite(dt) || dt <= 0) return false;
    if (!this._state.alt && !this._state.spd && !this._state.nav && !this._state.ils) return false;
    // Manual input disengages, including thrust; callers retain immediate authority.
    if (['pitch','roll','yaw','thrust'].some(k => Math.abs(input[k] || 0) > .18)) {
      this.command('off', null, f, airport); f.event = '手動操控：自動駕駛已解除'; return false;
    }
    if (!validAirport(airport)) { this.command('off', null, f, airport); return false; }
    if (this._airportId !== airport.id) {
      if (this._state.ils) this._abort(f, airport, '目標機場已變更');
      this._airportId = airport.id; this._navHolding = false;
    }
    const n = Math.ceil(dt / (1 / 120)), h = dt / n;
    for (let i = 0; i < n && !f.crashed; i++) this._step(h, f, airport, world);
    return true;
  }
  _step(dt, f, a, world) {
    const s = this._state, p = f.config, carrier = a.id === 'carrier';
    const threshold = a.z + a.length / 2, d = f.pos.z - threshold;
    const height = f.pos.y - a.y - p.gearHeight;
    let speed = f.vel.length(), horizontal = Math.hypot(f.vel.x, f.vel.z);
    let course = horizontal > .01 ? Math.atan2(f.vel.x, -f.vel.z) : f.heading;
    let targetCourse = this._heading, targetY = s.alt ? s.altFt / FT : f.pos.y;
    let targetSpeed = s.spd ? s.spdKt / (KT * Math.sqrt(densityRatio(f.pos.y))) :
      (this._speedTarget ?? speed);
    this._speedTarget ??= speed;
    let targetVS = s.alt ? clamp((targetY - f.pos.y) * .12, -8, 8) : f.vel.y;
    if (s.nav) {
      const fixZ = threshold + 1800, dx = a.x - f.pos.x, dz = fixZ - f.pos.z;
      // Slow the default NAV route near its fix; an explicit SPD selection wins.
      if (!s.spd && (this._navHolding || Math.hypot(dx, dz) < 5000)) targetSpeed = p.approach;
      if (Math.hypot(dx, dz) < 180) this._navHolding = true;
      if (this._navHolding) {
        const angle = Math.atan2(f.pos.x - a.x, f.pos.z - fixZ);
        // Orbit must respect bounded turns, including the faster fictional jets.
        const radius = Math.max(550, targetSpeed * targetSpeed / (9.80665 * Math.tan(25 * RAD)) * 1.3);
        const tx = a.x + Math.sin(angle + .55) * radius;
        const tz = fixZ + Math.cos(angle + .55) * radius;
        targetCourse = Math.atan2(tx - f.pos.x, -(tz - f.pos.z)); s.phase = 'nav-hold';
      } else { targetCourse = Math.atan2(dx, -dz); s.phase = 'routing'; }
      // NAV preserves ALT selection; without ALT it guards the approach-fix elevation.
      if (!s.alt) targetVS = clamp((a.y + p.gearHeight + 15 + 1800 * Math.tan(3 * RAD) - f.pos.y) * .1, -6, 6);
    }
    if (s.ils && !f.onGround) {
      const cross = f.pos.x - a.x;
      const approachBase = carrier ? 3 : 15;
      targetY = a.y + p.gearHeight + approachBase + Math.max(-approachBase / Math.tan(3 * RAD), d) * Math.tan(3 * RAD);
      targetSpeed = p.approach;
      targetCourse = clamp(Math.atan2(-cross, Math.max(180, d + 300)), -28 * RAD, 28 * RAD);
      targetVS = clamp(-horizontal * Math.tan(3 * RAD) + (targetY - f.pos.y) * .32, -6, 3);
      const aligned = Math.abs(cross) < a.width * .35 && Math.abs(course) < 12 * RAD;
      s.phase = aligned && Math.abs(targetY - f.pos.y) < 25 ? 'approach' : 'localizer';
      f.gear = slew(f.gear, 1, .7, dt); f.flaps = 2; f.brake = false;
      const flareHeight = carrier ? 2.2 : 9;
      if (height < flareHeight && d < 180 && aligned) {
        s.phase = 'flare';
        targetVS = -Math.max(carrier ? 1.3 : .85,
          Math.min(p.maxSink * .65, horizontal * Math.tan(3 * RAD)) * Math.sqrt(Math.max(.05, height) / flareHeight));
        targetCourse = clamp(-cross * .012, -6 * RAD, 6 * RAD);
      }
      const tooLate = d < -a.length * (carrier ? .45 : .65);
      const unstable = d < 300 && (!aligned || height > 65 || f.gear < .95 || speed > p.maxLandingSpeed);
      if (tooLate || unstable || (height < 1 && d > 30)) {
        this._abort(f, a, tooLate ? '未完成接地' : '進場未穩定'); return;
      }
    }
    if (f.onGround) {
      if (!s.ils || !['flare','approach','rollout','landed'].includes(s.phase)) {
        this.command('off', null, f, a); return;
      }
      s.phase = speed < .1 ? 'landed' : 'rollout'; targetSpeed = 0; targetVS = 0;
      targetCourse = 0; f.brake = true; f.throttle = 0; f.afterburner = false; f.augment = 0;
    }
    const courseError = wrap(targetCourse - course);
    const turnLimit = f.onGround ? .3 : Math.min(.16, 9.80665 * Math.tan(25 * RAD) / Math.max(25, horizontal));
    const courseRate = clamp(courseError * .6, -turnLimit, turnLimit);
    const newCourse = course + courseRate * dt;
    const maxAccel = f.onGround ? (carrier ? 22 : 3.2) : 2.2;
    const newSpeed = slew(speed, Math.max(0, targetSpeed), maxAccel, dt);
    const newVS = f.onGround ? 0 : slew(f.vel.y, clamp(targetVS, -newSpeed * .3, newSpeed * .3), 2.4, dt);
    const newHorizontal = Math.sqrt(Math.max(0, newSpeed * newSpeed - newVS * newVS));
    f._old.copy(f.pos);
    f.vel.set(Math.sin(newCourse) * newHorizontal, newVS, -Math.cos(newCourse) * newHorizontal);
    f.pos.addScaledVector(f.vel, dt);
    f.heading = wrap(slew(f.heading, f.heading + wrap(newCourse - f.heading), .45, dt));
    const desiredBank = f.onGround ? 0 : Math.atan2(courseRate * horizontal, 9.80665);
    f.roll = slew(f.roll, clamp(desiredBank, -25 * RAD, 25 * RAD), 25 * RAD, dt);
    const gamma = Math.atan2(newVS, Math.max(1, newHorizontal));
    f._trimGamma = gamma;
    const q = .5 * 1.225 * densityRatio(f.pos.y) * Math.max(1, newSpeed * newSpeed);
    const cl = p.mass * 9.80665 / Math.max(1, q * p.wingArea * Math.cos(f.roll));
    const alpha = f._trimAlpha ? f._trimAlpha(cl) : .06;
    f.pitch = slew(f.pitch, f.onGround ? 0 : clamp(gamma + alpha, -6 * RAD, 16 * RAD), .2, dt);
    f.aoa = alpha; f.stall = false; f.afterburner = false; f.augment = 0;
    if (!f.onGround && f._maxThrust && f._dragCoefficient) {
      const equilibrium = (q * p.wingArea * f._dragCoefficient(cl, newSpeed) + p.mass * 9.80665 * Math.sin(gamma)) / f._maxThrust(newSpeed);
      f.throttle = slew(f.throttle, clamp(equilibrium + (targetSpeed - speed) * .025, 0, 1), .35, dt);
    }
    f._time += dt;
    if (!f.onGround) f._airtime += dt;
    f.distance += f.pos.distanceTo(f._old);
    f._orientation();
    // Scoring, swept hazards, terrain and runway touchdown all belong to real Flight.
    f._collision(world, a);
    f._telemetry();
    if (f.onGround && s.ils) s.phase = f.speed < .1 ? 'landed' : 'rollout';
    else if (!s.ils && !s.nav && !this._goAround) s.phase = Math.abs(s.altFt / FT - f.pos.y) < 3 ? 'hold' : 'capture';
    if (this._goAround && Math.abs(s.altFt / FT - f.pos.y) < 5) {
      this._goAround = false; s.phase = 'hold';
    }
    this._mode();
  }
}
