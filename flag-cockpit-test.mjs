import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Own transient localhost server and own Chromium. Never use the shared browser.
const project=path.dirname(fileURLToPath(import.meta.url));
const artifacts='/tmp/strata-cockpit-test';
await mkdir(artifacts,{recursive:true});
const harness=`
import * as T from 'three';
import {GlassCockpit} from './src/flag-cockpit.js';
import {Flight} from './src/physics.js';
import {AIRPORTS,ENGINES} from './src/atlas.js';
const scene=new T.Scene(); scene.background=new T.Color(0x71b9e7);
scene.add(new T.HemisphereLight(0xddefff,0x515968,3));
const sun=new T.DirectionalLight(0xffffff,3);sun.position.set(3,10,5);scene.add(sun);
const camera=new T.PerspectiveCamera(61,1280/800,.035,60000);
const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
renderer.setSize(1280,800);renderer.setPixelRatio(1);renderer.outputColorSpace=T.SRGBColorSpace;
document.querySelector('#sim').append(renderer.domElement);
const glass=new GlassCockpit(scene),flight=new Flight('b738','approach');
const air={eye:new T.Vector3(.3,1.1,-4)},airport=AIRPORTS[1];
flight.pos.set(airport.x+35,airport.y+15+2200*Math.tan(Math.PI/60),airport.z+airport.length/2+2200);
flight.heading=0;flight.pitch=.025;flight.roll=0;flight._orientation();flight._telemetry();flight.fuel=.73;
const traffic=Array.from({length:12},(_,i)=>({id:'AI'+String(i+1).padStart(2,'0'),x:flight.pos.x+Math.sin(i*Math.PI/6)*7000+(i-5)*210,y:flight.pos.y+(i-5)*80,z:flight.pos.z-Math.cos(i*Math.PI/6)*7000}));
const options={active:true,airport,airports:AIRPORTS,traffic,input:{pitch:.45,roll:-.6},ils:true,time:0,ap:{alt:true,spd:true,altFt:1200,spdKt:145},quality:'high'};
function update(dt=1/60){options.time+=dt;glass.update(dt,flight,air,options);}
function render(){camera.position.copy(air.eye).applyQuaternion(flight.quat).add(flight.pos);camera.quaternion.copy(flight.quat);camera.rotateX(-5*Math.PI/180);scene.updateMatrixWorld(true);renderer.render(scene,camera);}
function hash(canvas){const data=canvas.getContext('2d').getImageData(0,0,1024,1024).data;let h=2166136261;for(let i=0;i<data.length;i+=16)h=Math.imul(h^data[i],16777619);return h>>>0;}
function pixels(){return glass.screens.map(s=>({name:s.name,hash:hash(s.canvas),version:s.texture.version}));}
update();render();
window.test={T,scene,camera,renderer,glass,flight,air,airport,traffic,options,AIRPORTS,ENGINES,update,render,pixels};
window.ready=true;
`;
await build({stdin:{contents:harness,resolveDir:project,sourcefile:'cockpit-harness.js'},bundle:true,format:'iife',outfile:path.join(artifacts,'harness.js'),logLevel:'silent'});
const server=createServer(async(req,res)=>{
  try {
    if(req.url==='/harness.js'){res.setHeader('Content-Type','application/javascript');res.end(await readFile(path.join(artifacts,'harness.js')));}
    else {res.setHeader('Content-Type','text/html');res.end('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><style>body{margin:0;background:#000}canvas{display:block}</style><div id="sim"></div><script src="/harness.js"></script></html>');}
  }catch(e){res.statusCode=500;res.end(String(e));}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
const evidence={tests:[],artifacts};
const passed=(name,data)=>{evidence.tests.push({name,passed:true,...data});console.log('PASS',name,data?JSON.stringify(data):'');};
try {
  browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage({viewport:{width:1280,height:800}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);
  const initial=await page.evaluate(()=>{const t=window.test;let meshes=0;t.glass.root.traverse(o=>{if(o.isMesh)meshes++;});return {screens:t.pixels(),sizes:t.glass.screens.map(s=>[s.canvas.width,s.canvas.height]),diagnostics:t.glass.diagnostics,output:document.querySelector('output').textContent,meshes,near:t.camera.near,fov:t.camera.fov};});
  assert.deepEqual(initial.sizes,[[1024,1024],[1024,1024],[1024,1024]]);assert(initial.meshes>40);assert.equal(initial.diagnostics.traffic.length,12);assert.equal(new Set(initial.diagnostics.traffic.map(t=>t.id)).size,12);
  assert.equal(initial.diagnostics.waypoints.length,5);assert.equal(initial.diagnostics.engines,2);assert.equal(initial.diagnostics.fuel,.73);assert.equal(initial.near,.035);assert.equal(initial.fov,61);assert.match(initial.output,/交通 12/);
  passed('three separate 1024px screens, substantial 3D geometry, accessible live data',{meshes:initial.meshes});
  await page.screenshot({path:path.join(artifacts,'cockpit-desert.png')});
  for(const name of ['PFD','ND','EICAS']) {
    const data=await page.evaluate(name=>window.test.glass.screens.find(s=>s.name===name).canvas.toDataURL('image/png').split(',')[1],name);
    await writeFile(path.join(artifacts,name.toLowerCase()+'.png'),Buffer.from(data,'base64'));
  }
  const pose=await page.evaluate(()=>{
    const t=window.test;t.flight.pos.add(new t.T.Vector3(80,40,-100));t.flight.heading=.55;t.flight.roll=.31;t.flight.pitch=.12;t.flight._orientation();t.flight._telemetry();t.update(.09);
    const expected=t.air.eye.clone().applyQuaternion(t.flight.quat).add(t.flight.pos);
    return {error:t.glass.root.position.distanceTo(expected),quaternionError:1-Math.abs(t.glass.root.quaternion.dot(t.flight.quat)),yokeZ:t.glass.yoke.rotation.z,yokeX:t.glass.yoke.rotation.x,levers:t.glass.thrustLevers.filter(l=>l.visible).length};
  });
  assert(pose.error<1e-9);assert(pose.quaternionError<1e-9);assert(Math.abs(pose.yokeZ)>.2);assert(Math.abs(pose.yokeX)>.02);assert.equal(pose.levers,2);
  passed('pilot-eye world pose and live yoke/throttle controls',pose);
  const movement=await page.evaluate(()=>{
    const t=window.test,before=t.pixels(),old=t.glass.diagnostics.traffic.map(p=>({id:p.id,x:p.x,y:p.y}));
    t.flight.pitch=-.13;t.flight.roll=-.48;t.flight.heading=.9;t.flight._orientation();t.flight.pos.y+=190;t.flight.vel.y=9;t.flight.throttle=.92;t.flight.fuel=.31;t.flight.flaps=4;t.flight.gear=0;t.flight._telemetry();
    t.traffic.forEach((p,i)=>{p.x+=550+i*90;p.z-=800-i*25;p.y+=30*i;});
    for(let i=0;i<24;i++)t.update(1/60);t.render();
    return {before,after:t.pixels(),old,now:t.glass.diagnostics.traffic,d:t.glass.diagnostics};
  });
  movement.before.forEach((p,i)=>assert.notEqual(p.hash,movement.after[i].hash,p.name+' actual canvas must change'));
  movement.old.forEach((p,i)=>assert(Math.hypot(p.x-movement.now[i].x,p.y-movement.now[i].y)>1,'Every AI target must move independently'));
  assert.equal(movement.d.flaps,4);assert.equal(movement.d.fuel,.31);assert.equal(movement.d.gear,'轉換中');
  passed('actual canvas pixel changes on PFD/ND/EICAS and all twelve moving traffic targets',{before:movement.before,after:movement.after,trafficMoved:12});
  const cadence=await page.evaluate(()=>{const t=window.test;const before=t.glass.diagnostics.frames;for(let i=0;i<120;i++)t.update(1/120);const frames=t.glass.diagnostics.frames-before;const a=t.pixels();t.options.active=false;for(let i=0;i<240;i++)t.update(1/120);const b=t.pixels();return {frames,inactiveFrames:t.glass.diagnostics.frames-before,visible:t.glass.root.visible,a,b,dataset:Number(document.querySelector('#sim').dataset.glassFrames),total:t.glass.diagnostics.frames};});
  assert.equal(cadence.frames,12);assert.equal(cadence.inactiveFrames,12);assert.equal(cadence.visible,false);assert.deepEqual(cadence.a,cadence.b);assert.equal(cadence.dataset,cadence.total);
  passed('exact 12Hz active texture cadence; inactive canvases and upload versions frozen',{activeFramesPerSecond:cadence.frames,inactiveUpdates:240});
  const fleet=await page.evaluate(()=>{const t=window.test;t.options.active=true;return Object.keys(t.ENGINES).map(id=>{t.flight.id=id;t.flight.config={id,fixedGear:id==='c172'};t.flight.gear=1;t.update(.09);return {id,expected:t.ENGINES[id],actual:t.glass.diagnostics.engines,n1:t.glass.diagnostics.n1.length,prop:t.glass.diagnostics.prop,stick:t.glass.stick.visible};});});
  fleet.forEach(p=>{assert.equal(p.actual,p.expected);assert.equal(p.n1,p.expected);assert.equal(p.prop,p.id==='c172');assert.equal(p.stick,['f18','f22'].includes(p.id));});
  passed('all nine fleet identities: correct 1/2/4 engines, C172 prop, airshow stick',{fleet});
  const detents=await page.evaluate(()=>{const t=window.test;return [0,1,2,3,4].map(flaps=>{t.flight.flaps=flaps;t.update(.09);return {flaps:d(t).flaps,angle:t.glass.flapLever.rotation.x};});function d(t){return t.glass.diagnostics;}});
  assert.deepEqual(detents.map(d=>d.flaps),[0,1,2,3,4]);assert.equal(new Set(detents.map(d=>d.angle)).size,5);
  passed('five real flap detents and moving physical selector',{detents});
  const ils=await page.evaluate(()=>{const t=window.test;return t.AIRPORTS.map(a=>{t.options.airport=a;t.options.ils=true;t.flight.pos.set(a.x,a.y+15+1800*Math.tan(Math.PI/60),a.z+a.length/2+1800);t.flight.stall=false;t.flight.onGround=false;t.flight.vel.y=-2;t.flight._telemetry();t.update(.09);const centered=t.glass.diagnostics.ils;t.flight.pos.x+=180;t.flight.pos.y+=45;t.update(.09);return {id:a.id,threshold:t.glass.diagnostics.threshold,centered,offset:t.glass.diagnostics.ils};});});
  ils.forEach(d=>{assert(Math.abs(d.centered.loc)<1e-8);assert(Math.abs(d.centered.gs)<1e-8);assert(d.centered.valid);assert(d.offset.loc>0);assert(d.offset.gs>0);});
  passed('ILS uses exact selected south threshold and elevation at all five airports',{airports:ils});
  const gear=await page.evaluate(()=>{const t=window.test;t.flight.id='b738';t.flight.config={id:'b738',fixedGear:false};t.flight.gear=0;for(let i=0;i<150;i++)t.update(1/60);const up=t.glass.diagnostics;t.flight.gear=1;t.update(.1);const moving=t.glass.diagnostics;for(let i=0;i<150;i++)t.update(1/60);const down=t.glass.diagnostics;t.flight.gear=0;t.update(.1);for(let i=0;i<150;i++)t.update(1/60);return {up:up.gear,moving:moving.gear,down:down.gear,greens:down.threeGreens,upFinal:t.glass.diagnostics.gear,noGreens:t.glass.diagnostics.threeGreens};});
  assert.equal(gear.up,'收起');assert.equal(gear.moving,'轉換中');assert.equal(gear.down,'放下');assert(gear.greens);assert.equal(gear.upFinal,'收起');assert.equal(gear.noGreens,false);
  passed('gear up/transit/down and three-green interlock',gear);
  const warnings=await page.evaluate(()=>{const t=window.test;t.flight.stall=true;t.flight.agl=45;t.flight.fuel=.08;t.flight.vel.y=-8;t.flight._telemetry();t.update(.09);const warning=t.glass.diagnostics;const output=document.querySelector('output').textContent;delete t.flight.fuel;t.update(.09);return {stall:warning.stall,terrain:warning.terrain,fuel:warning.fuel,output,missingFuel:t.glass.diagnostics.fuel};});
  assert(warnings.stall && warnings.terrain);assert.equal(warnings.fuel,.08);assert.equal(warnings.missingFuel,null);assert.match(warnings.output,/失速警告/);assert.match(warnings.output,/地形警告/);
  passed('actual fuel, missing-fuel honesty and stall/terrain annunciation',warnings);
  const rendered=await page.evaluate(()=>{
    const t=window.test;t.flight.pos.set(t.airport.x,t.airport.y+180,t.airport.z+3000);t.flight.pitch=0;t.flight.roll=0;t.flight.heading=0;t.flight._orientation();t.options.airport=t.airport;t.flight.stall=false;t.flight.agl=180;t.flight.fuel=.65;t.flight.flaps=2;t.update(.09);t.render();
    const gl=t.renderer.getContext(),data=new Uint8Array(1280*800*4);gl.readPixels(0,0,1280,800,gl.RGBA,gl.UNSIGNED_BYTE,data);
    let sky=0,ink=0,green=0;for(let i=0;i<data.length;i+=4){const [r,g,b]=data.slice(i,i+3);if(b>180 && g>130 && r<180)sky++;if(r>180&&g>180&&b>180)ink++;if(g>150&&g>r*1.2&&g>b*1.1)green++;}
    const projections=t.glass.screens.map(s=>{s.mesh.updateWorldMatrix(true,false);const p=s.mesh.getWorldPosition(new t.T.Vector3()).project(t.camera);return {name:s.name,x:p.x,y:p.y,z:p.z};});
    return {sky,ink,green,projections,drawCalls:t.renderer.info.render.calls,triangles:t.renderer.info.render.triangles};
  });
  await page.screenshot({path:path.join(artifacts,'cockpit-final.png')});
  console.log('WebGL pixel evidence',JSON.stringify(rendered));
  assert(rendered.sky>150000,'Open sky must remain visible');assert(rendered.ink>500,'Readable screen text must be rendered');assert(rendered.green>1000,'Actual green instrument pixels must be rendered');
  rendered.projections.forEach(p=>{assert(Math.abs(p.x)<1 && Math.abs(p.y)<1 && p.z<1,'Screen centre visible '+p.name);});
  passed('real WebGL cockpit composition: sky, instrument text, green data and every screen visible',rendered);
  await page.screenshot({path:path.join(artifacts,'cockpit-final.png')});
  const disposed=await page.evaluate(()=>{
    const t=window.test,events={textures:0,materials:0,geometries:0};
    const mat=new Set(),geo=new Set();t.glass.root.traverse(o=>{if(o.material)mat.add(o.material);if(o.geometry)geo.add(o.geometry);});
    t.glass.screens.forEach(s=>s.texture.addEventListener('dispose',()=>events.textures++));mat.forEach(m=>m.addEventListener('dispose',()=>events.materials++));geo.forEach(g=>g.addEventListener('dispose',()=>events.geometries++));
    const expected={textures:3,materials:mat.size,geometries:geo.size};t.glass.dispose();t.glass.dispose();t.update(.5);return {events,expected,parent:t.glass.root.parent,output:!!document.querySelector('output'),disposed:t.glass.diagnostics.disposed};
  });
  assert.deepEqual(disposed.events,disposed.expected);assert.equal(disposed.parent,null);assert.equal(disposed.output,false);assert(disposed.disposed);assert.deepEqual(errors,[]);
  passed('idempotent complete texture/material/geometry/DOM disposal; no browser errors',disposed);
  evidence.summary='All '+evidence.tests.length+' real Chromium tests passed.';
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify(evidence,null,2)+'\n');
  console.log(evidence.summary);console.log('Evidence: '+path.join(artifacts,'results.json'));
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
