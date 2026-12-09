import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Flight, PLANES } from './src/physics.js';

const STEP = 1 / 120;
const world = { terrainHeight: () => 0, runway: { x: 0, z: 0, length: 3000, width: 60, y: 5 } };
const ids = Object.keys(PLANES);
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`PASS ${name}`); }
function run(f, seconds, controls = {}, w = world) {
  for (let i = 0; i < Math.round(seconds / STEP); i++) f.update(STEP, typeof controls === 'function' ? controls(i * STEP) : controls, w);
  return f;
}
function touchdown(id = 'b738') {
  const f = new Flight(id, 'approach');
  f.pos.set(0, 5 + f.config.gearHeight + 0.05, 1100);
  f.vel.set(0, -1.2, -f.config.approach);
  f.pitch = 0.04; f._airtime = 5;
  return f;
}

for (const id of ids) {
  test(`${id}: stable hands-off harbor trim for 120 seconds`, () => {
    const f = new Flight(id), y = f.pos.y, v = f.speed;
    run(f, 120);
    assert(!f.crashed && !f.stall && !f.onGround);
    assert(Math.abs(f.pos.y - y) < 12, `altitude drift ${f.pos.y - y}`);
    assert(Math.abs(f.speed - v) < 3, `speed drift ${f.speed - v}`);
    assert(f.distance > v * 110);
    assert(Math.abs(f.quat.length() - 1) < 1e-10);
  });
  test(`${id}: takeoff and controlled climb`, () => {
    const f = new Flight(id, 'runway'); f.throttle = 1;
    let ticks = 0;
    while (f.onGround && !f.crashed && ticks++ < 40 / STEP) f.update(STEP, { pitch: 1 }, world);
    assert(!f.onGround && !f.crashed, f.event);
    assert(f.pos.z > -1500 && f.pos.z < 1500);
    run(f, 5, { pitch: 0.3 });
    assert(!f.crashed && f.pos.y > 15, f.event);
  });
  test(`${id}: 3-degree aligned final lands without intervention`, () => {
    const f = new Flight(id, 'approach');
    let ticks = 0;
    while (!f.onGround && !f.crashed && ticks++ < 65 / STEP) f.update(STEP, {}, world);
    assert(f.onGround && !f.crashed, f.event);
    assert(f.lastLanding?.score >= 75);
    assert(f.lastLanding.sink <= f.config.maxSink);
    const landing = f.lastLanding;
    f.throttle = 0; f.brake = true; run(f, 5);
    assert.strictEqual(f.lastLanding, landing, 'landing must not be repeatedly recorded');
    assert(!f.crashed);
  });
  test(`${id}: safe stationary ground and brake interlock`, () => {
    const f = new Flight(id, 'runway'); run(f, 10);
    assert(f.onGround && !f.crashed && f.speed < 0.001);
    assert(Math.abs(f.pos.y - (5 + f.config.gearHeight)) < 1e-9);
    f.brake = true; f.throttle = 0.2; run(f, 4);
    assert(f.speed < 0.001);
    if (!f.config.fixedGear) assert.equal(f.toggleGear(), false);
  });
}

test('determinism with a scripted mixture of controls', () => {
  const a = new Flight('f22'), b = new Flight('f22');
  const controls = t => ({ pitch: Math.sin(t * 0.7) * 0.1, roll: Math.sin(t * 0.3) * 0.15, yaw: Math.cos(t) * 0.04, thrust: t < 3 ? 0.2 : 0 });
  run(a, 30, controls); run(b, 30, controls);
  assert.deepEqual(a.pos.toArray(), b.pos.toArray());
  assert.deepEqual(a.vel.toArray(), b.vel.toArray());
  assert.deepEqual(a.quat.toArray(), b.quat.toArray());
  assert.equal(a.distance, b.distance);
});

test('orientation and positive control conventions', () => {
  const f = new Flight('c172'); f.heading = 0; f.pitch = 0.1; f.roll = 0.2; f._orientation();
  assert(new THREE.Vector3(0, 0, -1).applyQuaternion(f.quat).y > 0, 'positive pitch is nose up');
  assert(new THREE.Vector3(1, 0, 0).applyQuaternion(f.quat).y < 0, 'positive bank lowers right wing');
  f.reset('c172'); const heading = f.hdg;
  run(f, 5, { roll: 0.25 });
  assert(f.roll > 0 && f.hdg > heading, 'right bank creates a right turn');
  f.reset('c172'); run(f, 2, { yaw: 0.4 }); assert(f.hdg > heading, 'positive rudder turns right');
  f.reset('c172'); const pitch = f.pitch; run(f, 1, { pitch: 0.4 }); assert(f.pitch > pitch);
});

test('safe touchdown gets a bounded score and freezes one landing record', () => {
  const f = touchdown(); run(f, 0.15); assert(f.onGround && !f.crashed);
  assert(f.lastLanding && f.lastLanding.score >= 0 && f.lastLanding.score <= 100);
  const record = f.lastLanding; f.throttle = 0; f.brake = true; run(f, 2);
  assert.strictEqual(f.lastLanding, record);
});

for (const [name, mutate] of [
  ['gear-up', f => { f.gear = 0; f.pos.y = 5 + f.config.gearHeight * 0.35 + 0.05; }],
  ['excessive sink', f => f.vel.y = -12],
  ['banked wing strike', f => f.roll = 0.4],
  ['cross-runway alignment', f => { f.heading = Math.PI / 2; f.vel.set(70, -1.2, 0); }],
  ['excessive touchdown speed', f => f.vel.z = -140],
  ['runway edge touchdown', f => f.pos.x = 29]
]) test(`unsafe landing: ${name}`, () => {
  const f = touchdown(); mutate(f); run(f, 0.2);
  assert(f.crashed && !f.lastLanding, f.event);
});

test('water, terrain, obstacle, and runway excursion collisions', () => {
  let f = new Flight('c172'); f.pos.set(200, 1.4, 0); f.vel.set(0, -4, 0); run(f, 0.1);
  assert(f.crashed && f.event === 'Water impact');
  f = new Flight('c172'); run(f, 0.1, {}, { terrainHeight: () => 500 });
  assert(f.crashed && f.event === 'Terrain impact');
  f = new Flight('c172'); run(f, 0.1, {}, { terrainHeight: () => 0, hazards: () => 'Hangar collision' });
  assert(f.crashed && f.event === 'Hangar collision');
  f = new Flight('c172', 'runway'); f.pos.x = 31; run(f, 0.1);
  assert(f.crashed && f.event === 'Runway excursion');
  const pos = f.pos.clone(); const distance = f.distance; run(f, 5, { thrust: 1 });
  assert.deepEqual(f.pos.toArray(), pos.toArray()); assert.equal(f.distance, distance);
});

test('low energy produces gradual stall and additional loss of altitude', () => {
  const f = new Flight('c172'); f.pos.y = 1000; f.vel.multiplyScalar(0.3); f.throttle = 0;
  let sawStall = false;
  for (let i = 0; i < 4 / STEP; i++) { f.update(STEP, { pitch: 1 }, world); sawStall ||= f.stall; }
  assert(sawStall && f.pos.y < 1000 && !f.crashed);
});

test('airshow cobra restrictions, energy cost, cooldown and recovery', () => {
  assert.equal(new Flight('c172').cobra(), false);
  assert.equal(new Flight('f22', 'runway').cobra(), false);
  const f = new Flight('f22'), before = f.speed;
  assert.equal(f.cobra(), true); assert(f.speed < before * 0.75);
  assert.equal(f.cobra(), false); run(f, 3);
  assert(f._cobraTime === 0 && !f.crashed);
  run(f, 10); assert(!f.crashed && Number.isFinite(f.speed));
});

test('fictional F-22 afterburner reaches sustained supersonic airshow flight', () => {
  const f = new Flight('f22'); f.throttle = 1; run(f, 120);
  assert(f.afterburner && f.mach > 1.05 && !f.crashed, `Mach ${f.mach}`);
  run(f, 30); assert(f.mach > 1.05 && !f.crashed);
  f.throttle = 0.8; run(f, 0.1); assert(!f.afterburner);
});

test('actions, input validation, telemetry and reset', () => {
  const f = new Flight('b738'); assert(f.toggleGear()); assert.equal(f.gear, 1);
  for (let i = 0; i < 5; i++) f.cycleFlaps(); assert.equal(f.flaps, 0);
  assert(f.toggleBrake()); assert(f.brake);
  run(f, 8, { thrust: 1 }); assert.equal(f.throttle, 1);
  run(f, 8, { thrust: -1 }); assert.equal(f.throttle, 0);
  f.update(STEP, { pitch: NaN, roll: Infinity, yaw: undefined, thrust: NaN }, world);
  assert(Number.isFinite(f.speed));
  const pos = f.pos.clone(); f.update(NaN); f.update(-1); assert.deepEqual(f.pos.toArray(), pos.toArray());
  f.reset('c172', 'runway'); assert(f.onGround && !f.crashed && f.lastLanding === null && f.distance === 0);
  assert.equal(f.gear, 1); assert.equal(f.toggleGear(), false);
  assert(Math.abs(f.altitude - f.pos.y * 3.2808399) < 1e-8);
  assert(Math.abs(f.ias - f.speed * Math.sqrt(Math.exp(-f.pos.y / 8500)) * 1.94384449) < 1e-8);
  assert.throws(() => f.reset('unknown'), RangeError);
  assert.throws(() => f.reset('c172', 'unknown'), RangeError);
});

console.log(`\n${passed} flight-model tests passed.`);
