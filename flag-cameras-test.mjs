import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import * as T from 'three';
import {FlightCameras} from './src/flag-cameras.js';
import {AIRPORTS,FLEET_IDS} from './src/atlas.js';
import {createAircraft} from './src/aircraft.js';
import {Flight} from './src/physics.js';

const scene=new T.Scene(), camera=new T.PerspectiveCamera(58,16/9,.75,140000);
const events=new Map(),sim={dataset:{}},dom={addEventListener:(n,f)=>events.set(n,f),removeEventListener:n=>events.delete(n),closest:()=>sim,setPointerCapture(){},hasPointerCapture:()=>false};
const fc=new FlightCameras(scene,camera,dom);
const f={id:'b738',pos:new T.Vector3(0,120,500),quat:new T.Quaternion(),heading:0,vel:new T.Vector3(0,-2,-70),speed:70,onGround:false,gear:1,config:{gearHeight:3.2}};
const air={root:new T.Group(),eye:new T.Vector3(-.54,1,-16.86),span:35.8,length:39.5};scene.add(air.root);
const world={terrainHeight:()=>5,taxiSurface:()=>null,runwayAt:()=>AIRPORTS[0]};
const opts={world,held:new Set()};
const finite=()=>[...camera.position.toArray(),...camera.quaternion.toArray(),camera.near,camera.fov].every(Number.isFinite);
const poses=[];
for(let n=1;n<=6;n++){fc.select(n);fc.update(1/60,f,air,opts);assert(finite());assert.equal(sim.dataset.camera,String(n));assert.equal(air.root.visible,n!==1);assert.equal(fc.diagnostics.windowVisible,n===2);poses.push({mode:n,position:camera.position.toArray(),fov:camera.fov,near:camera.near});}
fc.select(1);fc.update(0,f,air,opts);assert(camera.position.distanceTo(f.pos.clone().add(air.eye))<1e-8);assert(camera.getWorldDirection(new T.Vector3()).y<-.08);
const pointer=(name,x,y,id=1,type='mouse',target={closest:()=>false})=>events.get(name)({clientX:x,clientY:y,pointerId:id,pointerType:type,button:0,target,preventDefault(){}});
pointer('pointerdown',0,0);pointer('pointermove',100,30);pointer('pointerup',100,30);fc.update(0,f,air,opts);assert(Math.abs(camera.getWorldDirection(new T.Vector3()).x)>.1);
fc.select(3);fc.update(0,f,air,opts);const before=camera.position.clone();pointer('pointerdown',0,0);pointer('pointermove',1400,100);pointer('pointerup',1400,100);fc.update(0,f,air,opts);assert(Math.abs(fc.diagnostics.yaw)>Math.PI*2);assert(camera.position.distanceTo(before)>10);
events.get('wheel')({deltaY:-200,target:{closest:()=>false},preventDefault(){}});assert(fc.diagnostics.zoom<1);
fc.update(0,f,air,{...opts,allowDrag:false});const yaw=fc.diagnostics.yaw;pointer('pointerdown',0,0);pointer('pointermove',500,0);assert.equal(fc.diagnostics.yaw,yaw);assert(!fc.diagnostics.dragging);
fc.update(0,f,air,opts);pointer('pointerdown',0,0,2,'touch',{closest:()=>true});assert(!fc.diagnostics.dragging);pointer('pointerdown',0,0,3,'touch');pointer('pointermove',100,0,3,'touch');pointer('pointerup',100,0,3,'touch');assert.notEqual(fc.diagnostics.yaw,yaw);
for(const a of AIRPORTS){f.pos.set(a.x,a.y+120,a.z+200);fc.select(4);fc.update(.016,f,air,{...opts,airport:AIRPORTS[0]});assert.deepEqual(camera.position.toArray(),[a.tower.x,a.tower.y,a.tower.z]);assert(camera.getWorldDirection(new T.Vector3()).dot(f.pos.clone().sub(camera.position).normalize())>.999999);}
const remote=f.pos.clone().add(new T.Vector3(150,50,-100));fc.update(.016,f,air,{...opts,remote});assert(camera.getWorldDirection(new T.Vector3()).dot(remote.clone().sub(camera.position).normalize())>.999999);
fc.select(6);fc.update(0,f,air,opts);const drone=camera.position.clone();f.pos.x+=4000;fc.update(.1,f,air,opts);assert(camera.position.distanceTo(drone)<1e-8);fc.update(.1,f,air,{...opts,held:new Set(['ArrowUp','PageUp','KeyW','KeyF'])});assert(camera.position.distanceTo(drone)>3);assert.equal(camera.position.y,drone.y+3);
fc.reset(5);f.pos.set(0,8.2,400);f.onGround=false;fc.update(0,f,air,opts);f.onGround=true;fc.update(1/60,f,air,opts);assert.equal(fc.diagnostics.smokeActive,36);assert.equal(fc.diagnostics.touchdowns,1);const smoke=scene.getObjectByName('接地輪胎煙霧');assert(smoke.isInstancedMesh);const matrix=new T.Matrix4();smoke.getMatrixAt(0,matrix);const smokeOrigin=new T.Vector3().setFromMatrixPosition(matrix);assert(Math.abs(smokeOrigin.x+2.4344)<.1);assert(Math.abs(smokeOrigin.y-5.13)<.1);f.pos.z-=100;fc.update(.1,f,air,opts);smoke.getMatrixAt(0,matrix);assert(Math.abs(new T.Vector3().setFromMatrixPosition(matrix).z-smokeOrigin.z)<2);
for(let n=2;n<=6;n++){fc.select(n);fc.update(0,f,air,opts);assert(smoke.visible);}
fc.select(1);fc.update(0,f,air,opts);assert(!smoke.visible);fc.update(.25,f,air,opts);for(let i=0;i<15;i++)fc.update(.25,f,air,opts);assert.equal(fc.diagnostics.smokeActive,0);assert.equal(fc.diagnostics.touchdowns,1);
fc.reset(3);fc.update(0,f,air,opts);assert.equal(fc.diagnostics.smokeActive,0);assert.equal(fc.select(99),3);fc.dispose();fc.dispose();assert.equal(events.size,0);assert(!scene.getObjectByName('接地輪胎煙霧'));
console.log('Node camera assertions PASS: all six poses, cockpit down/free-look, >360 orbit, zoom, touch/joystick guard, five exact atlas towers, remote tracking, detached drone, world-anchored touchdown particles, expiry, reset, dispose.');
const fleetTests=[];
for(const id of FLEET_IDS){
 const s=new T.Scene(),c=new T.PerspectiveCamera(58,16/9,.35,140000),cams=new FlightCameras(s,c,null),a=createAircraft(id),f=new Flight(id,'approach');
 s.add(a.root);f.pos.set(0,80,0);f.quat.identity();f.gear=1;f.throttle=.8;a.root.position.copy(f.pos);a.root.quaternion.copy(f.quat);a.update(2,{gear:1,flaps:.5,throttle:.8,speed:70});
 for(let n=1;n<=6;n++){cams.select(n);cams.update(.016,f,a,opts);assert(c.position.toArray().every(Number.isFinite),id+' mode '+n);assert.equal(a.root.visible,n!==1);}
 cams.reset(5);f.pos.y=5+f.config.gearHeight;a.root.position.copy(f.pos);f.onGround=false;cams.update(.016,f,a,opts);f.onGround=true;f.speed=70;cams.update(.016,f,a,opts);assert(cams.diagnostics.smokeActive>0,id+' actual-wheel smoke');
 fleetTests.push({id,modes:6,heatEngines:cams.diagnostics.heatEngines,smokeParticles:cams.diagnostics.smokeActive});cams.dispose();
}
console.log('Actual fleet geometry PASS:',JSON.stringify(fleetTests));

const browserCode=`import * as T from 'three';import {FlightCameras} from './src/flag-cameras.js';import {createAircraft} from './src/aircraft.js';import {Flight} from './src/physics.js';
const s=new T.Scene();s.background=new T.Color(0x87bad0);s.add(new T.HemisphereLight(0xffffff,0x566455,3));const sun=new T.DirectionalLight(0xffffff,4);sun.position.set(30,80,50);s.add(sun);
const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});r.setSize(960,540);document.querySelector('#sim').append(r.domElement);const c=new T.PerspectiveCamera(58,960/540,.35,140000);const cams=new FlightCameras(s,c,r.domElement);const a=createAircraft('b738');s.add(a.root);const f=new Flight('b738','approach');f.pos.set(0,80,0);f.quat.identity();f.heading=0;const ground=new T.Mesh(new T.PlaneGeometry(8000,8000),new T.MeshStandardMaterial({color:0x637a53}));ground.rotation.x=-Math.PI/2;ground.position.y=5;s.add(ground);const rw=new T.Mesh(new T.PlaneGeometry(60,3000),new T.MeshStandardMaterial({color:0x303f43}));rw.rotation.x=-Math.PI/2;rw.position.y=5.02;s.add(rw);const world={terrainHeight:()=>5,taxiSurface:()=>5};
function render(n){cams.select(n);a.root.position.copy(f.pos);a.root.quaternion.copy(f.quat);a.update(.08,{gear:f.gear,flaps:.6,throttle:.8,speed:70,time:2});cams.update(1/60,f,a,{world});r.render(s,c);const gl=r.getContext(),buf=new Uint8Array(960*540*4);gl.readPixels(0,0,960,540,gl.RGBA,gl.UNSIGNED_BYTE,buf);let hash=2166136261,colors=new Set();for(let i=0;i<buf.length;i+=16){hash=Math.imul(hash^buf[i],16777619);colors.add(buf[i]+','+buf[i+1]+','+buf[i+2]);}return {mode:n,hash:hash>>>0,colors:colors.size,drawCalls:r.info.render.calls,triangles:r.info.render.triangles,diagnostics:cams.diagnostics,pos:c.position.toArray(),near:c.near,fov:c.fov,windowX:cams._windowX};}
window.test={render,cams,c,r,s,f,a,world};window.ready=true;`;
const {outputFiles}=await build({stdin:{contents:browserCode,resolveDir:process.cwd(),sourcefile:'flag-cameras-browser-entry.js'},bundle:true,write:false,format:'iife',platform:'browser'});
const html=`<!doctype html><html><body style="margin:0"><div id="sim"></div><script>${outputFiles[0].text.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
let browser;
try{
 browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:960,height:540}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
 const results=[];fs.mkdirSync('/tmp/strata-cameras-test',{recursive:true});
 for(let n=1;n<=6;n++){const result=await page.evaluate(n=>window.test.render(n),n);results.push(result);assert(result.colors>15,'real composition color count '+n);assert(result.drawCalls>0);await page.screenshot({path:'/tmp/strata-cameras-test/mode-'+n+'.png'});}
 assert.equal(new Set(results.map(r=>r.hash)).size,6,'six distinct rendered compositions');assert(results[1].windowX>1.8,'wing camera clears b738 fuselage');
 assert.equal(results[1].diagnostics.heatEngines,2);assert(results[1].diagnostics.heatVisible);
 const wingMotion=await page.evaluate(()=>{const t=window.test;const a=t.render(2);for(let i=0;i<24;i++){t.a.update(.1,{gear:1,flaps:0,throttle:.95,speed:70,time:3+i*.1});t.cams.update(.1,t.f,t.a,{world:t.world});}const b=t.render(2);return {hashA:a.hash,hashB:b.hash};});assert.notEqual(wingMotion.hashA,wingMotion.hashB,'real wing mechanics and heat pixels animate');
 await page.evaluate(()=>window.test.render(3));const initial=await page.evaluate(()=>window.test.cams.diagnostics.yaw);await page.mouse.move(300,200);await page.mouse.down();await page.mouse.move(850,260);await page.mouse.up();assert.notEqual(await page.evaluate(()=>window.test.cams.diagnostics.yaw),initial);
 await page.mouse.wheel(0,-150);assert((await page.evaluate(()=>window.test.cams.diagnostics.zoom))<1);
 const smokeResult=await page.evaluate(()=>{const t=window.test;t.cams.reset(5);t.f.onGround=false;t.f.pos.set(0,8.2,0);t.f.speed=70;t.f.gear=1;t.render(5);t.f.onGround=true;t.render(5);t.cams.update(.25,t.f,t.a,{world:t.world});const a=t.render(5);const gl=t.r.getContext(),buf=new Uint8Array(960*540*4);gl.readPixels(0,0,960,540,gl.RGBA,gl.UNSIGNED_BYTE,buf);t.cams._smoke.visible=false;t.r.render(t.s,t.c);const off=new Uint8Array(buf.length);gl.readPixels(0,0,960,540,gl.RGBA,gl.UNSIGNED_BYTE,off);let changed=0;for(let i=0;i<buf.length;i+=4)if(buf[i]!==off[i]||buf[i+1]!==off[i+1]||buf[i+2]!==off[i+2])changed++;t.cams._smoke.visible=true;t.r.render(t.s,t.c);return {active:a.diagnostics.smokeActive,calls:a.drawCalls,smokeChangedPixels:changed};});assert.equal(smokeResult.active,36);assert(smokeResult.smokeChangedPixels>20,'smoke is visible in real WebGL pixels');assert.equal(errors.length,0,errors.join('\n'));
 await page.screenshot({path:'/tmp/strata-cameras-test/touchdown.png'});
 const report={node:'PASS',browser:'PASS',fleetTests,results,wingMotion,smokeResult,errors};fs.writeFileSync('/tmp/strata-cameras-test/report.json',JSON.stringify(report,null,2)+'\n');console.log('Real Chromium WebGL PASS:',JSON.stringify(report));console.log('Evidence: /tmp/strata-cameras-test/report.json and mode-1..6.png, touchdown.png');
}finally{await browser?.close();await new Promise(ok=>server.close(ok));}
