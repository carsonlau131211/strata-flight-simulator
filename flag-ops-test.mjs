import assert from 'node:assert/strict';
import * as THREE from 'three';
import {AIRPORTS,FLEET_IDS,airportBy,nearestAirport} from './src/atlas.js';
import {spawnFlight,launchDeck,deckStep} from './src/flag-ops.js';
import {createWorld} from './src/world.js';
import {extendAirports} from './src/flag-airports.js';
import {FlightDirector} from './src/flag-ap.js';
const scene=new THREE.Scene(), w=createWorld(scene);extendAirports(scene,w);
const dt=1/120,a=airportBy('carrier');
for(const port of AIRPORTS)for(const plane of FLEET_IDS)for(const spawn of ['gate','runway','approach','harbor']){
 const f=spawnFlight(plane,spawn,port);assert.ok(f.pos.toArray().every(Number.isFinite));assert.equal(nearestAirport(f.pos).id,port.id);
 if(spawn==='gate'||spawn==='runway'){assert.equal(f.onGround,true);assert.equal(f.pos.y,port.y+f.config.gearHeight)}
}
for(const plane of ['f18','f22']){
 const f=spawnFlight(plane,'runway',a);assert.match(launchDeck(f,a),/開始/);
 for(let i=0;i<300&&f.onGround;i++)assert.equal(deckStep(dt,f,a),true);
 assert.equal(f.deckAction,'released');assert.equal(f.onGround,false);assert.ok(f.vel.y>0);assert.ok(f.pos.y>a.y+f.config.gearHeight);
 for(let i=0;i<240;i++)f.update(dt,{},w);assert.equal(f.crashed,false);assert.equal(f.onGround,false);
}
for(const [id,port] of [['c172',a],['b748',a],['f18',AIRPORTS[0]]]){
 const f=spawnFlight(id,'runway',port);launchDeck(f,port);assert.notEqual(f.deckAction,'launch');
}
for(const port of AIRPORTS){
 const f=spawnFlight(port.id==='carrier'?'f18':'b748','approach',port),ap=new FlightDirector();ap.reset(f,port);assert.match(ap.command('ils',true,f,port),/已啟用/);
 let hadArrest=false;
 for(let i=0;i<120*165&&!f.crashed;i++){
  if(!deckStep(dt,f,port)&&!ap.step(dt,f,{},port,w))f.update(dt,{},w);
  hadArrest ||= f.deckAction==='arrest';if(f.lastLanding&&f.speed<.1)break;
 }
 assert.ok(f.lastLanding,port.id+' no real touchdown');assert.equal(f.crashed,false);assert.ok(f.lastLanding.touchdownZone);assert.ok(f.speed<.1);if(port.id==='carrier')assert.equal(hadArrest,true);console.log('PASS production spawn → ILS → touchdown → stopped',port.code,f.id,f.lastLanding.score);
}
const conc=spawnFlight('conc','harbor');conc.pos.y=8000;const empty={runway:w.runway,terrainHeight:()=>0,hazards:()=>null};for(let i=0;i<120*200;i++)conc.update(dt,{thrust:1},empty);assert.ok(conc.mach>1);assert.equal(conc.boomSerial,0);console.log('PASS 180 airport/aircraft starts; fictional deck launch and arrest; Concorde Mach',conc.mach.toFixed(2));
