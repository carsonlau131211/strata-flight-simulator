import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Flight, PLANES } from './src/physics.js';
import { createWorld } from './src/world.js';

// Fictional entertainment-model checks only; no aircraft performance references.
const STEP = 1 / 120;
const sound = y => Math.sqrt(1.4 * 287.05 * Math.max(216.65, 288.15 - Math.max(0, y) * 0.0065));
const flatSea = { terrainHeight: () => 0 };
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }
function run(f, seconds, controls = {}, world = flatSea) {
  for (let i = 0; i < Math.round(seconds / STEP); i++) f.update(STEP, controls, world);
  return f;
}
function until(f, predicate, limit, controls = {}, world = flatSea, dt = STEP) {
  let ticks = 0;
  while (!predicate(f) && !f.crashed && ticks < Math.ceil(limit / dt)) {
    f.update(dt, controls, world); ticks++;
  }
  assert(!f.crashed, f.event);
  assert(predicate(f), `condition not reached in ${limit}s, Mach ${f.mach}`);
  return ticks * dt;
}
// Isolated state-machine edge probes. Reachability is checked separately by
// integrating genuine forces, controls, collisions and actual-world callbacks.
function probe(f, mach, dt = STEP, startMach = f._boomMach ?? mach, wasAirborne = true) {
  f.vel.set(0, 0, mach * sound(f.pos.y));
  f._updateBoom(dt, startMach, wasAirborne);
  f._telemetry();
}
function fired() {
  const f = new Flight('f22', 'sonic'); probe(f, 1.001);
  assert.equal(f.boomSerial, 1); return f;
}

test('sonic spawn is F22-only, clean, trimmed and directed into positive-Z sea', () => {
  const f = new Flight('f22', 'sonic');
  assert.deepEqual(f.pos.toArray(), [3000, 900, 8500]);
  assert(Math.abs(f.mach - 0.94) < 1e-12);
  assert.equal(f.hdg, 180); assert(f.vel.z > 0);
  assert.equal(f.gear, 0); assert.equal(f.flaps, 0); assert.equal(f.brake, false);
  assert.equal(f.throttle, 0.88); assert.equal(f.augment, 0);
  assert.equal(f.afterburner, false); assert.equal(f.boomSerial, 0);
  assert(!f.onGround && !f.crashed && !f.stall);
  assert(f._fwd.z > 0.99 && f.pitch > -0.1 && f.pitch < 0.1);
  for (const id of ['c172', 'b738']) {
    assert.throws(() => new Flight(id, 'sonic'), RangeError);
    const other = new Flight(id), position = other.pos.toArray();
    assert.throws(() => other.reset(id, 'sonic'), RangeError);
    assert.deepEqual(other.pos.toArray(), position, 'rejection must precede mutation');
  }
});

test('F22 wave drag rises smoothly, peaks at M1.04 and settles by M1.32', () => {
  const f = new Flight('f22', 'sonic');
  const wave = m => f._dragCoefficient(0, m * sound(f.pos.y)) - f.config.cd0;
  assert(Math.abs(wave(0.82)) < 1e-12);
  assert(wave(0.90) < wave(0.98) && wave(0.98) < wave(1.04));
  assert(wave(1.04) > wave(1.15) && wave(1.15) > wave(1.32));
  assert(Math.abs(wave(1.04) - 0.017) < 1e-12);
  assert(Math.abs(wave(1.32) - 0.010) < 1e-12);
  assert(Math.abs(wave(1.7) - wave(1.32)) < 1e-12);
  const epsilon = 1e-5;
  for (const m of [0.82, 1, 1.04, 1.32]) {
    assert(Math.abs(wave(m + epsilon) - wave(m - epsilon)) < 1e-5);
    const left = (wave(m) - wave(m - epsilon)) / epsilon;
    const right = (wave(m + epsilon) - wave(m)) / epsilon;
    assert(Math.abs(left - right) < 1e-4, `continuous slope at M${m}`);
  }
  for (let m = 0; m <= 2; m += 0.002) assert(wave(m) >= -1e-12 && Number.isFinite(wave(m)));
});

test('other aircraft retain original drag and never augment or emit booms', () => {
  for (const id of ['c172', 'b738']) {
    const f = new Flight(id); f.gear = 0;
    const speed = sound(f.pos.y) * 1.1;
    const wave = id === 'c172' ? 0 : 0.035;
    assert(Math.abs(f._dragCoefficient(0.3, speed) - (PLANES[id].cd0 + PLANES[id].induced * 0.09 + wave)) < 1e-12);
    f.throttle = 1; run(f, 1);
    assert.equal(f.augment, 0); assert.equal(f.afterburner, false);
    probe(f, 0.9); probe(f, 1.1);
    assert.equal(f.boomSerial, 0);
  }
});

test('afterburner bool remains immediate; augmentation and thrust spool gradually up and down', () => {
  const f = new Flight('f22', 'sonic'), speed = f.speed;
  const dry = f._maxThrust(speed); f.throttle = 1;
  f.update(STEP);
  assert.equal(f.afterburner, true);
  assert(f.augment > 0 && f.augment < 0.01);
  assert(f._maxThrust(speed) > dry && f._maxThrust(speed) < dry * 1.02);
  run(f, 1 - STEP); assert(f.augment > 0.50 && f.augment < 0.52);
  run(f, 2); assert(f.augment > 0.88 && f.augment < 0.89);
  run(f, 5); assert(f.augment > 0.99 && f.augment <= 1);
  const before = f.augment;
  f.throttle = 0.8; f.update(STEP);
  assert.equal(f.afterburner, false);
  assert(f.augment > before * 0.98 && f.augment < before);
  run(f, 0.8 - STEP); assert(f.augment > before * 0.36 && f.augment < before * 0.38);
  run(f, 5); assert(f.augment >= 0 && f.augment < 0.001);
});

test('augmentation is bounded and throttle threshold does not create a thrust jump', () => {
  const f = new Flight('f22', 'sonic'); f.throttle = 0.92;
  f.update(STEP); assert.equal(f.afterburner, false); assert.equal(f.augment, 0);
  f.throttle = 0.920001; f.update(STEP);
  assert.equal(f.afterburner, true); assert(f.augment < 1e-9);
  for (let i = 0; i < 1200; i++) {
    f.update(STEP, { thrust: i % 120 < 60 ? 1 : -1 });
    assert(Number.isFinite(f.augment) && f.augment >= 0 && f.augment <= 1);
  }
  const ground = new Flight('f22', 'runway'); ground.throttle = 1;
  ground.brake = true; run(ground, 0.1);
  assert.equal(ground.afterburner, false); assert.equal(ground.augment, 0);
  f._crash('Test impact'); assert.equal(f.augment, 0); assert.equal(f.afterburner, false);
});

test('one upward crossing emits once; equality and Mach-1 jitter cannot duplicate', () => {
  const f = new Flight('f22', 'sonic');
  probe(f, 0.999); assert.equal(f.boomSerial, 0);
  probe(f, 1); assert.equal(f.boomSerial, 1);
  assert.equal(f.event, 'Sonic boom — airshow pass');
  for (let i = 0; i < 500; i++) probe(f, i % 2 ? 1.000001 : 0.999999);
  probe(f, 1.2, 5); assert.equal(f.boomSerial, 1);
});

test('deceleration, already-supersonic state and invalid updates cannot emit', () => {
  const f = new Flight('f22', 'sonic');
  probe(f, 1.01, STEP, 1.02); // Actual substep is decelerating despite stale subsonic telemetry.
  assert.equal(f.boomSerial, 0);
  probe(f, 1.02); assert.equal(f.boomSerial, 0);
  probe(f, 0.999); assert.equal(f.boomSerial, 0);
  for (const dt of [NaN, Infinity, -1, 0]) {
    // Infinity is not a finite update and must never run a substep.
    f.update(dt, { thrust: 1 }); assert.equal(f.boomSerial, 0);
  }
  probe(f, 1.001); assert.equal(f.boomSerial, 1);
});

test('re-arm requires at least 1.0 continuous airborne seconds strictly below .95', () => {
  const f = fired();
  probe(f, 0.949, STEP); // Entering the low-speed band does not credit the preceding step.
  probe(f, 0.949, 0.99); assert.equal(f._boomArmed, false);
  probe(f, 0.95, 0.01); assert.equal(f._boomBelowTime, 0);
  probe(f, 0.949); probe(f, 0.949, 0.75);
  probe(f, 0.951, 0.01); assert.equal(f._boomBelowTime, 0);
  probe(f, 0.949); probe(f, 0.949, 0.999); assert.equal(f._boomArmed, false);
  probe(f, 0.949, 0.002); assert.equal(f._boomArmed, true);
  assert.equal(f.boomSerial, 1);
  probe(f, 1.001); assert.equal(f.boomSerial, 2);
  probe(f, 0.99); probe(f, 1.01); assert.equal(f.boomSerial, 2);
});

test('ground, liftoff and crash neither emit nor contribute to re-arm', () => {
  const f = fired(); probe(f, 0.9); probe(f, 0.9, 0.75);
  f.onGround = true; probe(f, 0.9, 10, 0.9, false);
  assert.equal(f._boomBelowTime, 0); assert.equal(f._boomArmed, false);
  probe(f, 1.1, STEP, 0.99, false); assert.equal(f.boomSerial, 1);
  f.onGround = false;
  probe(f, 1.1, STEP, 0.99, false); assert.equal(f.boomSerial, 1);
  f._crash('Test impact'); run(f, 10, { thrust: 1 });
  probe(f, 1.1, STEP, 0.99); assert.equal(f.boomSerial, 1);
  assert.equal(f._boomBelowTime, 0);
  const fresh = new Flight('f22', 'runway');
  fresh.onGround = false; probe(fresh, 1.1, STEP, 0.99, false);
  assert.equal(fresh.boomSerial, 0, 'liftoff step is not a valid airborne crossing');
});

test('collision takes priority over a would-be crossing in the same physics step', () => {
  const f = new Flight('f22', 'sonic');
  f.vel.set(0, 0, sound(f.pos.y) * 0.99999); f._boomMach = 0.99999;
  f.throttle = 1; f.augment = 1;
  f.update(STEP, {}, { terrainHeight: () => 0, hazards: () => 'Test obstacle' });
  assert(f.crashed && f.event === 'Test obstacle');
  assert.equal(f.boomSerial, 0); assert.equal(f.augment, 0);
});

test('reset never emits, preserves monotonic serial and cannot bypass re-arm dwell', () => {
  const f = fired(); probe(f, 0.9); probe(f, 0.9, 0.75);
  f.reset('f22', 'sonic');
  assert.equal(f.boomSerial, 1); assert.equal(f._boomArmed, false);
  assert.equal(f._boomBelowTime, 0); assert.equal(f.augment, 0);
  probe(f, 1.001); assert.equal(f.boomSerial, 1);
  f.reset('c172'); run(f, 2); assert.equal(f.boomSerial, 1);
  f.reset('f22', 'sonic'); probe(f, 0.94, 0.75); assert.equal(f._boomArmed, false);
  probe(f, 0.94, 0.26); assert.equal(f._boomArmed, true);
  probe(f, 1.001); assert.equal(f.boomSerial, 2);
});

test('hands-off thrust=1 really crosses in 5–12 seconds, and sustained flight stays once-only', () => {
  const f = new Flight('f22', 'sonic');
  const time = until(f, f => f.boomSerial === 1, 12, { thrust: 1 });
  assert(time >= 5 && time <= 12, `crossing at ${time}s`);
  assert(f.mach >= 1 && f.augment > 0.95 && !f.onGround);
  run(f, 90, { thrust: 1 });
  assert(f.mach > 1.05 && !f.crashed && !f.stall);
  assert.equal(f.boomSerial, 1);
  console.log(`  flat-sea crossing: ${time.toFixed(4)}s; sustained Mach ${f.mach.toFixed(4)}`);
});

test('fixed-step determinism and substepped frame-sized updates preserve the crossing serial', () => {
  const a = new Flight('f22', 'sonic'), b = new Flight('f22', 'sonic');
  run(a, 15, { thrust: 1 }); run(b, 15, { thrust: 1 });
  for (const field of ['boomSerial', 'augment', 'mach', '_boomArmed', '_boomBelowTime']) assert.equal(a[field], b[field]);
  assert.deepEqual(a.pos.toArray(), b.pos.toArray()); assert.deepEqual(a.vel.toArray(), b.vel.toArray());
  const frame = new Flight('f22', 'sonic');
  const crossing = until(frame, f => f.boomSerial === 1, 12, { thrust: 1 }, flatSea, 0.1);
  assert(crossing >= 5 && crossing <= 12);
  run(frame, 10, { thrust: 1 }); assert.equal(frame.boomSerial, 1);
});

test('mild higher-speed handling varies continuously and retains correct control direction', () => {
  const response = mach => {
    const f = new Flight('f22', 'sonic'); f.vel.set(0, 0, mach * sound(f.pos.y));
    f.update(STEP, { roll: 0.5, pitch: 0.25, yaw: 0.25 });
    assert(Number.isFinite(f.pitch) && f.roll > 0 && !f.crashed);
    return f._rollVelocity;
  };
  const low = response(0.84), high = response(1.46);
  assert(high < low && high > low * 0.8);
  for (const mach of [0.85, 1, 1.45]) assert(Math.abs(response(mach - 1e-5) - response(mach + 1e-5)) < 1e-6);
});

test('actual Pearl Reach world: safe sea crossing, natural slowdown, dwell and repeat pass', () => {
  const scene = new THREE.Scene(), world = createWorld(scene, null);
  try {
    const f = new Flight('f22', 'sonic');
    assert.equal(world.terrainHeight(f.pos.x, f.pos.z), 0);
    assert.equal(world.hazards(f.pos.x, f.pos.y, f.pos.z), false);
    const checkSea = () => {
      assert(f.pos.z >= 8500 && f.pos.y > 800 && !f.crashed && !f.onGround);
      assert.equal(world.terrainHeight(f.pos.x, f.pos.z), 0);
      assert.equal(world.hazards(f.pos.x, f.pos.y, f.pos.z), false);
    };
    const integrateUntil = (predicate, limit, controls = {}) => {
      let ticks = 0;
      while (!predicate(f) && ticks < Math.ceil(limit / STEP)) {
        f.update(STEP, controls, world); world.update(STEP, f.pos, f._time);
        checkSea(); ticks++;
      }
      assert(predicate(f), `actual-world condition failed at Mach ${f.mach}`);
      return ticks * STEP;
    };
    const first = integrateUntil(f => f.boomSerial === 1, 12, { thrust: 1 });
    assert(first >= 5 && first <= 12);
    const firstZ = f.pos.z;
    for (let i = 0; i < 5 / STEP; i++) { f.update(STEP, { thrust: 1 }, world); checkSea(); }
    assert.equal(f.boomSerial, 1);
    f.throttle = 0.6; f.brake = true;
    const slowdown = integrateUntil(f => f.mach < 0.93, 15);
    assert.equal(f.boomSerial, 1);
    for (let i = 0; i < Math.round(1.2 / STEP); i++) { f.update(STEP, {}, world); checkSea(); }
    assert(f._boomArmed && f._boomBelowTime >= 1 && f.mach < 0.95);
    f.brake = false; f.throttle = 1;
    const repeat = integrateUntil(f => f.boomSerial === 2, 20);
    assert(f.pos.z > firstZ); assert.equal(f.boomSerial, 2);
    run(f, 10, { thrust: 1 }, world); checkSea(); assert.equal(f.boomSerial, 2);
    console.log(`  actual-world first crossing: ${first.toFixed(4)}s; slowdown: ${slowdown.toFixed(4)}s; repeat acceleration: ${repeat.toFixed(4)}s`);
  } finally { world.dispose(); }
});

console.log(`\n${passed} transonic-model tests passed.`);
