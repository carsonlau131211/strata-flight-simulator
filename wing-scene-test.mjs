import assert from 'node:assert/strict';
import * as T from 'three';
import {WingScene,disposeWingAircraft,validWingPose} from './src/wing-scene.js';
import {Flight} from './src/physics.js';
import {createAircraft} from './src/aircraft.js';

class MockNet extends EventTarget{
  state={phase:'idle',role:null};poses=[];statuses=[];
  sendPose(p){this.poses.push(structuredClone(p));}
  sendStatus(s){this.statuses.push(s);}
  emit(type,detail){const event=new Event(type);event.detail=detail;this.dispatchEvent(event);}
  connect(role='host'){this.state={phase:'connected',role,code:'TESTROOM'};this.emit('state',this.state);}
  leave(){this.state={phase:'idle',role:null};this.emit('state',this.state);}
}
let clock=0,intervals=new Map(),timerID=0;
const net=new MockNet(),local={active:true,running:true,flight:new Flight('c172','harbor')};
const wing=new WingScene(net,()=>local,{now:()=>clock,setTimer:(f,ms)=>{assert.equal(ms,80);intervals.set(++timerID,f);return timerID;},clearTimer:id=>intervals.delete(id)});
const scene=new T.Scene();wing.attach(scene,()=>{});
net.connect();wing.setLocalStatus('flying');
assert.equal(net.poses.length,1);
for(let i=0;i<1000;i++)wing.sendLocalPose();
assert.equal(net.poses.length,1,'RAF-like repeated calls cannot flood network');
for(clock=80;clock<=800;clock+=80)for(const f of intervals.values())f();
assert.equal(net.poses.length,11,'12.5 Hz wall-clock cadence');
assert.equal(net.poses[0].id,'c172');assert.equal(net.poses[0].gear,true);
assert(validWingPose(net.poses[0]));assert(!validWingPose({...net.poses[0],id:'b737'}));
assert(!validWingPose({...net.poses[0],p:[NaN,1,2]}));
assert(!validWingPose({...net.poses[0],q:[0,0,0,0]}));

const pose=(id,x=0,y=430,z=-700)=>({id,p:[x,y,z],q:[0,0,0,1],gear:false,aug:.6});
clock=1000;net.emit('status','flying');net.emit('pose',pose('b738',0));
clock=1080;net.emit('pose',pose('b738',80));clock=1160;wing.update(.016,null);
assert.equal(wing.model.root.userData.aircraftId,'b738');
assert(Math.abs(wing.model.root.position.x-40)<1e-6,'120 ms delayed interpolation');
assert.equal(wing.model.root.userData.visualOnly,true);
assert.equal(scene.children.length,1);
net.emit('status','paused');wing.update(.016,null);
assert.equal(wing.model.root.position.x,80,'pause freezes latest actual pose');
clock=20000;wing.update(.016,null);assert(wing.model.root.visible,'paused peer does not expire');
wing.setLocalStatus('paused');assert.equal(intervals.size,0);assert.equal(net.statuses.at(-1),'paused');
wing.setLocalStatus('flying');assert.equal(intervals.size,1);

const old=wing.model;let disposedGeometry=0,disposedPrivate=0,disposedShared=0;
const shared=new Set(),own=new Set();
old.root.traverse(o=>{if(o.geometry)o.geometry.addEventListener('dispose',()=>disposedGeometry++);if(o.material){const m=o.material;if(m.isMeshBasicMaterial||m.emissive?.getHex())own.add(m);else shared.add(m);}});
for(const m of own)m.addEventListener('dispose',()=>disposedPrivate++);
for(const m of shared)m.addEventListener('dispose',()=>disposedShared++);
net.emit('pose',pose('f22',90));wing.update(.016,null);
assert.equal(wing.model.root.userData.aircraftId,'f22');assert.equal(scene.children.length,1);
assert(disposedGeometry>0);assert(disposedPrivate>0);assert.equal(disposedShared,0);
net.emit('status','hangar');assert.equal(wing.model,null);assert.equal(scene.children.length,0);
net.emit('pose',pose('c172'));assert.equal(wing.samples.length,0,'late poses cannot resurrect hangar peer');
net.emit('status','flying');clock=20100;net.emit('pose',pose('c172'));wing.update(.016,null);
assert(wing.model.root.visible);clock=26000;wing.update(.016,null);assert(!wing.model.root.visible,'stale flying peer is not a ghost');
wing.setLocalStatus('hangar');assert.equal(wing.model,null);assert.equal(intervals.size,0);
clock=26100;net.emit('pose',pose('b738'));wing.update(.016,null);assert.equal(wing.model,null,'finished local flight cannot resurrect wingman');
wing.setLocalStatus('flying');net.leave();assert.equal(wing.model,null);assert.equal(intervals.size,0);assert.equal(wing.remoteStatus,'none');

const world={runway:{x:0,z:0,length:3000,width:60,y:5},terrainHeight:()=>0};
for(const id of ['c172','b738','f22']){
  for(const spawn of ['runway','harbor','approach',...(id==='f22'?['sonic']:[])]){
    const f=new Flight(id,spawn),solo=f.pos.clone();
    assert.equal(wing.prepareSpawn(f,world),false);assert(f.pos.equals(solo),'solo unchanged');
    net.connect('host');assert.equal(wing.prepareSpawn(f,world),false);assert(f.pos.equals(solo),'host unchanged');
    net.connect('guest');assert.equal(wing.prepareSpawn(f,world),true);
    if(spawn==='runway'){assert.equal(f.pos.x,0);assert(f.pos.z<1455&&f.pos.z>-1455);assert(f.pos.distanceTo(solo)>=100);}
    if(spawn==='approach'){assert.equal(f.pos.x,0);assert.equal(f.pos.z,solo.z+160);assert(Math.abs((f.pos.y-solo.y)-Math.tan(3*Math.PI/180)*160)<1e-8);}
    if(spawn==='harbor'||spawn==='sonic'){assert(Math.abs(f.pos.distanceTo(solo)-45)<1e-6);assert.equal(f.pos.y,solo.y);}
    assert.equal(f.crashed,false);assert.equal(f.boomSerial,0);assert.equal(f.distance,0);
    f.update(1/120,{},world);assert.equal(f.crashed,false,'separation does not crash physics');
    net.leave();
  }
}
net.connect('guest');net.emit('status','flying');net.emit('pose',pose('b738',0,8.2,1430));
const runwayFlight=new Flight('f22','runway');wing.prepareSpawn(runwayFlight,world);
assert.equal(runwayFlight.pos.z,1290,'near runway end separation goes forwards within runway');
assert.equal(runwayFlight.pos.y,7.18,'mixed models retain own ground clearance');

// Shared palette survives disposal and can still build/update local models.
const localModel=createAircraft('b738'),remoteModel=createAircraft('f22');disposeWingAircraft(remoteModel);
localModel.update(.016,{gear:1});assert(localModel.root.children.length>0);
wing.destroy();assert.equal(intervals.size,0);
console.log('PASS wing scene: cadence, interpolation, model IDs, GPU ownership, pause/hangar/stale/crash/disconnect, all aircraft/spawn separation and solo invariance');

// Opt-in browser integration: WING_BROWSER=1 node wing-scene-test.mjs.
// Builds only to /tmp, leaving the project's dist/release outputs untouched.
if(process.env.WING_BROWSER){
  const {build}=await import('esbuild'),fs=await import('node:fs'),{chromium}=await import('playwright-core');
  const {outputFiles}=await build({stdin:{contents:"import './src/main.js';import * as sim from './src/simulator.js';import {wingNet} from './src/wing-net.js';globalThis.__sim=sim;globalThis.__net=wingNet;",resolveDir:process.cwd()},bundle:true,format:'iife',platform:'browser',target:['es2020'],write:false,loader:{'.webp':'dataurl','.png':'dataurl'}});
  const css=['style.css','src/wing-lobby.css'].map(p=>fs.readFileSync(p,'utf8')).join('\n');
  const html=fs.readFileSync('shell.html','utf8').replace('/*STYLE*/',()=>css).replace('/*APP*/',()=>outputFiles[0].text.replace(/<\/script/gi,'<\\/script'));
  fs.writeFileSync('/tmp/strata-wing-scene-qa.html',html);
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage','--ignore-gpu-blocklist']});
  const errors=[];
  try{
    const host=await browser.newPage({viewport:{width:900,height:600}}),guest=await browser.newPage({viewport:{width:900,height:600}});
    for(const page of [host,guest]){page.on('pageerror',e=>{errors.push(String(e));console.error('browser page error',String(e));});await page.goto('file:///tmp/strata-wing-scene-qa.html');await page.waitForFunction(()=>!!globalThis.__net);}
    // SwiftShader world shader compilation can monopolize the browser for >20 s.
    // Warm each world before connecting, so the test does not expire RTC heartbeats.
    for(const [page,id] of [[host,'c172'],[guest,'b738']])await page.evaluate(async id=>{__sim.mute(true);await __sim.start({id,spawn:'harbor',quality:'low',time:'day'});__sim.leave();},id);
    const offer=await host.evaluate(()=>__net.manualHost());
    const answer=await guest.evaluate(o=>__net.manualJoin(o),offer);
    await host.evaluate(a=>__net.manualAccept(a),answer);
    await Promise.all([host,guest].map(p=>p.waitForFunction(()=>__net.state.phase==='connected',null,{timeout:30000})));
    console.log('PASS browser: connected real manual RTC');
    await host.evaluate(async()=>{__sim.mute(true);globalThis.__flight=await __sim.start({id:'c172',spawn:'harbor',quality:'low',time:'day'});});
    await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.remote==='hangar');
    assert((await host.locator('#wing-hud').textContent()).includes('在機庫'));
    await guest.evaluate(async()=>{__sim.mute(true);globalThis.__flight=await __sim.start({id:'b738',spawn:'harbor',quality:'low',time:'day'});});
    console.log('browser launch observations',await Promise.all([host,guest].map(p=>p.evaluate(()=>({net:__net.state,hud:{...document.querySelector('#wing-hud').dataset},tagHidden:document.querySelector('#wing-tag').hidden,flight:__flight?.crashed,hidden:document.hidden,paused:document.querySelector('#modtitle').textContent})))));
    await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.model==='b738'&&!document.querySelector('#wing-tag').hidden);
    await guest.waitForFunction(()=>document.querySelector('#wing-hud').dataset.model==='c172'&&!document.querySelector('#wing-tag').hidden);
    const states=await Promise.all([host,guest].map(p=>p.evaluate(()=>({hud:{...document.querySelector('#wing-hud').dataset},tag:document.querySelector('#wing-tag').textContent,pos:__flight.pos.toArray()}))));
    assert.equal(states[0].hud.remote,'flying');assert.equal(states[1].hud.remote,'flying');
    assert(states[0].tag.includes('STRATA 02'));assert(states[1].tag.includes('STRATA 01'));
    console.log('PASS browser: mixed C172/737 models, live quantized poses and camera-space tags',JSON.stringify(states));
    await guest.evaluate(()=>__sim.pause());await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.remote==='paused');
    assert((await host.locator('#wing-hud').textContent()).includes('已暫停'));
    await guest.evaluate(()=>__sim.resume());await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.remote==='flying');
    await guest.evaluate(()=>__sim.leave());await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.remote==='hangar');
    assert(await host.locator('#wing-tag').evaluate(e=>e.hidden));
    await guest.evaluate(async()=>{globalThis.__flight=await __sim.start({id:'f22',spawn:'sonic',quality:'low',time:'day'});});
    await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.model==='f22');
    await guest.evaluate(()=>__net.leave());await host.waitForFunction(()=>document.querySelector('#wing-hud').dataset.remote==='none');
    assert(await host.locator('#wing-tag').evaluate(e=>e.hidden));
    assert.deepEqual(errors,[]);
    console.log('PASS browser: pause/resume, hangar cleanup, restart with F22 sonic, disconnect cleanup; zero page errors');
  }finally{await browser.close();}
}
