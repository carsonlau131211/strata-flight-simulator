import assert from 'node:assert/strict';
import {Flight, PLANES} from './src/physics.js';
import {FlightDirector} from './src/flag-ap.js';
import {AIRPORTS} from './src/atlas.js';
import * as THREE from 'three';
import {createWorld} from './src/world.js';
const FT=3.2808399, KT=1.94384449, dt=1/120;
const evidence=[];
function worldFor(a) { return {runway:AIRPORTS[0], terrainHeight:()=>Math.max(0,a.y-10), hazards:()=>null}; }
function approach(id,a,dx=0,dy=0) {
  const f=new Flight(id,'approach');
  f.pos.set(a.x+dx,a.y+f.config.gearHeight+(a.id==='carrier'?3:15)+1800*Math.tan(Math.PI/60)+dy,a.z+a.length/2+1800);
  f._old.copy(f.pos); f._telemetry(); return f;
}
function run(ap,f,a,seconds,stop,world=worldFor(a)) {
  let calls=0,maxMove=0,maxDV=0;
  const collision=f._collision.bind(f);
  f._collision=(w,r)=>{assert.equal(r,a,'AP must supply selected off-origin runway');calls++;collision(w,r);};
  for(let t=0;t<seconds;t+=dt) {
    const old=f.pos.clone(), vel=f.vel.clone();
    const owns=ap.step(dt,f,{},a,world);
    if(!owns) f.update(dt,{},world);
    maxMove=Math.max(maxMove,f.pos.distanceTo(old)); maxDV=Math.max(maxDV,f.vel.distanceTo(vel));
    if(!f.onGround) assert.ok(f.vel.distanceTo(vel)<.09,'airborne acceleration must remain bounded and continuous');
    assert.ok(f.pos.toArray().every(Number.isFinite));
    assert.equal(f.crashed,false,`${f.id}/${a.id}: ${f.event}`);
    if(stop?.()) break;
  }
  return {calls,maxMove,maxDV};
}
for(const a of AIRPORTS) for(const id of Object.keys(PLANES)) {
  const f=approach(id,a,Math.min(a.width*.1,6),2),ap=new FlightDirector(); ap.reset(f,a);
  assert.match(ap.command('ils',true,f,a),/已啟用/);
  const motion=run(ap,f,a,160,()=>ap.state.phase==='landed');
  assert.ok(f.lastLanding,`${id}/${a.id}: no landing, phase=${ap.state.phase}, y=${f.pos.y},z=${f.pos.z}`);
  assert.ok(f.lastLanding.score>=85,`${id}/${a.id}: score ${f.lastLanding.score}`);
  assert.ok(f.lastLanding.touchdownZone,`${id}/${a.id}: landed long at ${f.lastLanding.longitudinal}`);
  assert.equal(f.onGround,true); assert.equal(ap.state.phase,'landed'); assert.ok(f.speed<.1);
  assert.ok(Math.abs(f.pos.z-a.z)<=a.length/2,'rollout must stop on runway');
  assert.ok(motion.maxMove<2,'no teleporting: maximum fixed-tick move');
  assert.ok(motion.calls>1000,'real collision called during flight');
  evidence.push({type:'landing',id,airport:a.id,score:f.lastLanding.score,sink:+f.lastLanding.sink.toFixed(3),touchdownM:+f.lastLanding.longitudinal.toFixed(2),stopZ:+(f.pos.z-a.z).toFixed(2),maxTickM:+motion.maxMove.toFixed(4),collisionCalls:motion.calls});
}
const a=AIRPORTS[1];
{
  const f=approach('c172',a);f.pos.y=350;f.vel.set(0,0,-55);f._telemetry();const ap=new FlightDirector();ap.reset(f,a);
  ap.command('set-alt',2000,f,a);ap.command('set-spd',105,f,a);ap.command('alt',true,f,a);ap.command('spd',true,f,a);
  run(ap,f,a,150);
  assert.ok(Math.abs(f.altitude-2000)<2,`ALT error ${f.altitude-2000}`);
  assert.ok(Math.abs(f.ias-105)<.2,`SPD error ${f.ias-105}`);
  const before=f.pos.clone();run(ap,f,a,30);assert.ok(Math.abs(f.altitude-2000)<2);assert.ok(f.pos.distanceTo(before)>1000);
  // New setpoints must capture too, not merely neutral trim from reset.
  ap.command('set-alt',1500,f,a);ap.command('set-spd',85,f,a);run(ap,f,a,130);
  assert.ok(Math.abs(f.altitude-1500)<2);assert.ok(Math.abs(f.ias-85)<.2);
  evidence.push({type:'alt-spd',altFt:+f.altitude.toFixed(3),iasKt:+f.ias.toFixed(3),seconds:310});
  assert.equal(ap.step(dt,f,{roll:.3},a,worldFor(a)),false);assert.equal(ap.state.mode,'OFF');
}
{
  const f=approach('c172',a);f.pos.x+=1800;f.pos.z+=2300;f.pos.y+=80;f.heading=-.4;f.vel.set(-15,0,-50);f._telemetry();
  const ap=new FlightDirector();ap.reset(f,a);ap.command('nav',true,f,a);
  const fixZ=a.z+a.length/2+1800;let min=Infinity;
  for(let t=0;t<240;t+=dt){ap.step(dt,f,{},a,worldFor(a));min=Math.min(min,Math.hypot(f.pos.x-a.x,f.pos.z-fixZ));assert.equal(f.crashed,false);}
  assert.ok(min<180,`NAV approach-fix miss ${min}`);assert.equal(ap.state.phase,'nav-hold');
  assert.ok(Math.hypot(f.pos.x-a.x,f.pos.z-fixZ)<1200,'NAV hold stays near selected airport');
  evidence.push({type:'nav',airport:a.id,closestFixM:+min.toFixed(2),phase:ap.state.phase,seconds:240});
}
for(const id of Object.keys(PLANES)) {
  const f=new Flight(id,'harbor'),ap=new FlightDirector(),speed=f.config.cruise;
  const fixZ=a.z+a.length/2+1800;
  f.pos.set(a.x+1800,a.y+450,fixZ+2300);f.heading=-.4;
  f.vel.set(Math.sin(-.4)*speed,0,-Math.cos(-.4)*speed);f._telemetry();
  ap.reset(f,a);ap.command('nav',true,f,a);let closest=Infinity;
  for(let t=0;t<350;t+=dt) {
    ap.step(dt,f,{},a,worldFor(a));assert.equal(f.crashed,false);
    closest=Math.min(closest,Math.hypot(f.pos.x-a.x,f.pos.z-fixZ));
  }
  const radius=Math.hypot(f.pos.x-a.x,f.pos.z-fixZ);
  assert.ok(closest<180);assert.equal(ap.state.phase,'nav-hold');assert.ok(radius<2400,'fast aircraft must not spiral away from NAV fix');
  evidence.push({type:'nav-cruise-matrix',id,closestFixM:+closest.toFixed(2),holdingRadiusM:+radius.toFixed(2),seconds:350});
}
{
  const f=approach('c172',a);const ap=new FlightDirector();ap.reset(f,a);
  f.onGround=true;assert.match(ap.command('ils',true,f,a),/僅可/);assert.equal(ap.state.ils,false);f.onGround=false;
  f.pos.z=a.z;assert.match(ap.command('ils',true,f,a),/尚未/);assert.equal(ap.state.ils,false);
  f.pos.z=a.z+a.length/2+1800;f.heading=Math.PI;assert.match(ap.command('ils',true,f,a),/尚未/);f.heading=0;
  assert.match(ap.command('ils',true,f,a),/已啟用/);
  // Deliberately destabilize only the test fixture, then verify continuous recovery.
  f.pos.z=a.z+a.length/2+290;f.pos.x=a.x+60;f._old.copy(f.pos);
  assert.equal(ap.step(dt,f,{},a,worldFor(a)),true);assert.equal(ap.state.phase,'go-around');
  run(ap,f,a,100);assert.equal(ap.state.phase,'hold');assert.ok(f.pos.y>a.y+250);assert.equal(f.lastLanding,null);
  evidence.push({type:'guards-go-around',phase:ap.state.phase,altitudeM:+f.pos.y.toFixed(2)});
  const copy=ap.state;copy.alt=false;assert.equal(ap.state.alt,true);
  assert.equal(ap.command('set-alt',NaN,f,a),'請輸入有效目標');
  ap.command('off',null,f,a);assert.equal(ap.step(dt,f,{},a,worldFor(a)),false);
}
{
  const f=approach('c172',a),ap=new FlightDirector();ap.reset(f,a);ap.command('ils',true,f,a);
  ap.step(dt,f,{},a,{...worldFor(a),hazards:()=> 'TEST OBSTACLE'});
  assert.equal(f.crashed,true);assert.equal(f.event,'TEST OBSTACLE');assert.equal(f.lastLanding,null);
  evidence.push({type:'actual-hazard-collision',event:f.event});
}
{
  const scene=new THREE.Scene(),world=createWorld(scene,null);
  // Use the airport agent's real terrain/hazard wrappers as soon as that module exists.
  let extended=false;
  try {
    const {extendAirports}=await import('./src/flag-airports.js');
    extendAirports(scene,world);extended=true;
  } catch(e) { if(e.code!=='ERR_MODULE_NOT_FOUND') throw e; }
  for(const a of AIRPORTS) {
    const f=approach(a.id==='carrier'?'f18':'b738',a,4,2),ap=new FlightDirector();ap.reset(f,a);
    // Also test a standard +15 m threshold-clearance spawn on the carrier.
    if(a.id==='carrier') {f.pos.y+=12;f._telemetry();}
    ap.command('ils',true,f,a);run(ap,f,a,150,()=>ap.state.phase==='landed',world);
    assert.ok(f.lastLanding);assert.ok(f.lastLanding.touchdownZone);assert.equal(ap.state.phase,'landed');
    evidence.push({type:'actual-world-landing',airport:a.id,airportExtension:extended,score:f.lastLanding.score,touchdownM:+f.lastLanding.longitudinal.toFixed(2)});
  }
}
{
  const f1=approach('c172',a),f2=approach('c172',a),ap1=new FlightDirector(),ap2=new FlightDirector();
  for(const [ap,f] of [[ap1,f1],[ap2,f2]]) {ap.reset(f,a);ap.command('ils',true,f,a);}
  for(let i=0;i<300;i++) {
    ap1.step(1/30,f1,{},a,worldFor(a));
    for(let j=0;j<4;j++) ap2.step(dt,f2,{},a,worldFor(a));
  }
  assert.ok(f1.pos.distanceTo(f2.pos)<1e-8);assert.ok(f1.vel.distanceTo(f2.vel)<1e-8);
  assert.equal(ap1.step(0,f1,{},a,worldFor(a)),false);
  assert.equal(ap1.step(NaN,f1,{},a,worldFor(a)),false);
  evidence.push({type:'substep-determinism',seconds:10,positionDifference:f1.pos.distanceTo(f2.pos)});
}
console.log(JSON.stringify({passed:true,landings:evidence.filter(e=>e.type==='landing').length,evidence},null,2));
