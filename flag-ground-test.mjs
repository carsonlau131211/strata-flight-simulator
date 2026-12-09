import assert from 'node:assert/strict';
import * as T from 'three';
import {GroundService} from './src/flag-ground.js';
import {Flight,PLANES} from './src/physics.js';
import {AIRPORTS} from './src/atlas.js';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import http from 'node:http';
import {writeFile} from 'node:fs/promises';

let assertions=0;
function check(value,message){assert.ok(value,message);assertions++;}
const dims={b748:[68,76],b77w:[65,74],a359:[65,67],a388:[80,73],conc:[26,62],f22:[14,19],f18:[14,18],c172:[11,8],b738:[36,40]};
function fixture(airport=AIRPORTS[0],id='b738'){
  const f=new Flight(PLANES[id]?id:'b738','runway');
  f.pos.set(airport.gate.x,airport.y+f.config.gearHeight,airport.gate.z);f.vel.set(0,0,0);f.heading=0;f._orientation();f._telemetry();
  const scene=new T.Scene(),g=new GroundService(scene);g.reset(f,{span:dims[id][0],length:dims[id][1]},airport,'gate');return {f,g,scene};
}
function run(g,f,seconds){let took=false;for(let i=0;i<Math.ceil(seconds*120);i++)took=g.step(1/120,f)||took;return took;}
function until(g,f,predicate,max=90){for(let i=0;i<max*120;i++){g.step(1/120,f);if(predicate())return true;}return false;}

// All land-airport gates and fleet sizes; carrier is excluded by the integration contract.
for(const a of AIRPORTS.filter(a=>a.id!=='carrier'))for(const id of Object.keys(dims)){
  const {f,g}=fixture(a,id),start=f.pos.clone();
  check(/玻璃/.test(g.command('bridge')),`${a.id}/${id}: bridge accepted`);
  check(until(g,f,()=>g.state.bridge==='docked',8),'bridge animation reaches docked');
  check(g.state.locked&&g.step(1/120,f),'docked bridge takes movement control');
  check(f.pos.distanceTo(start)<1e-9,'bridge never teleports plane');
  const end=new T.Vector3(...g.root.userData.bridgeEnd),door=new T.Vector3(...g.root.userData.doorTarget);
  check(end.distanceTo(door)<1e-8,'glass cab reaches forward port door');
  f.throttle=1;f.vel.set(8,2,3);g.step(1/120,f);
  check(f.throttle===0&&f.vel.length()===0&&f.onGround&&!f.afterburner,'bridge enforces engine and motion interlock');
  check(/撤離/.test(g.command('bridge')),'bridge toggle retracts');
  check(until(g,f,()=>g.state.bridge==='retracted',8),'bridge fully retracts');
  check(!g.state.locked&&!g.step(1/120,f),'fully clear services release movement');g.dispose();
}

const result={};
for(const side of ['left','right','straight']){
  const {f,g}=fixture();
  check(/黃色/.test(g.command('call')),'tug approaches instead of teleporting');
  const tugStart=g.tugRoot.position.clone();g.step(1/120,f);
  check(g.tugRoot.position.distanceTo(tugStart)<.03,'first tug tick is continuous');
  check(until(g,f,()=>g.state.tug==='connected',20),'tug connects to nose');
  check(g.towbar.visible&&g.state.locked,'connected towbar is visible and locked');
  f.throttle=.5;check(/歸零/.test(g.command(side)),'powered engine rejects push command');g.step(1/120,f);
  check(/後推/.test(g.command(side)),'steering starts actual pushback');
  const origin=f.pos.clone();check(run(g,f,12),'pushback takes control');
  result[side]={x:f.pos.x-origin.x,z:f.pos.z-origin.z,heading:f.heading,speed:f.speed,distance:f.distance};
  check(f.pos.z>origin.z+15&&f.speed>1,'plane physically rolls backward');
  check(f.onGround&&f.pitch===0&&f.roll===0&&f.vel.y===0,'push maintains ground orientation');
  check(Math.abs(f.hdg-((f.heading*180/Math.PI+360)%360))<1e-8&&f.ias>0&&f.distance>15,'real telemetry is updated');
  g.command('stop');const stopped=f.pos.clone();run(g,f,2);
  check(g.state.tug==='stopped'&&f.speed===0&&f.pos.distanceTo(stopped)<1e-10,'stop has no creep');
  g.command('disconnect');check(!g.state.locked&&!g.towbar.visible&&!g.step(1/120,f),'disconnect releases control');
  check(until(g,f,()=>g.state.tug==='idle',30),'tug departs and waves goodbye');
  check(f.pos.distanceTo(stopped)<1e-10,'departure does not move plane');g.dispose();
}
check(result.left.x<-.1&&result.right.x>.1,'tail-left/right semantics are mirrored');
check(Math.abs(result.left.x+result.right.x)<1e-7&&Math.abs(result.left.z-result.right.z)<1e-7,'push paths are exactly mirrored');
check(Math.abs(result.straight.x)<1e-9&&Math.abs(result.straight.heading)<1e-9,'straight keeps heading');

for(const key of ['catering','baggage']){
  const {f,g}=fixture();const origin=f.pos.clone();g.command(key);
  check(until(g,f,()=>g._carts[key].phase==='servicing',70),`${key} drives to aircraft`);
  run(g,f,2);check(g.state.locked&&f.pos.distanceTo(origin)<1e-9,`${key} keeps plane stationary`);
  check(key==='catering'?g.lift.position.y>1&&g.foodDoor.rotation.y<-.5:g.belt.rotation.x<-.2,`${key} distinct lift/belt animation`);
  if(key==='baggage'){const bag=g.bags[0].position.z;run(g,f,.3);check(g.bags[0].position.z!==bag,'baggage moves on actual conveyor');}
  check(/撤離/.test(g.command(key)),`${key} explicit recall`);
  check(until(g,f,()=>g._carts[key].phase==='idle',70),`${key} returns outside wing`);
  check(!g.state.locked,'cart return releases lock');g.dispose();
}
{
  const {f,g}=fixture();g.command('bridge');check(/先撤離/.test(g.command('call')),'bridge blocks tug');g.command('bridge');run(g,f,6);
  g.command('catering');check(/先撤離/.test(g.command('call')),'service vehicle blocks tug');g.dispose();
}
for(const kind of ['airborne','other-spawn','wrong-airport','misaligned','moving','gear-up','crashed']){
  const {f,g}=fixture();
  if(kind==='airborne'){f.onGround=false;f.pos.y+=100;f.vel.set(10,5,-30);}
  if(kind==='other-spawn')f.pos.z+=500;
  if(kind==='wrong-airport')f.pos.x=AIRPORTS[1].gate.x;
  if(kind==='misaligned')f.heading=Math.PI/2;
  if(kind==='moving')f.vel.set(5,0,0);
  if(kind==='gear-up')f.gear=0;
  if(kind==='crashed')f.crashed=true;
  const p=f.pos.clone(),v=f.vel.clone();
  for(const key of ['bridge','call','catering','baggage']){g.command(key);check(g.state.bridge==='retracted'&&g.state.tug==='idle'&&g.state.vehicle==='idle',`${kind}: reject ${key}`);}
  check(!g.step(1/120,f)&&!g.state.locked,`${kind}: does not take over`);
  check(f.pos.equals(p)&&f.vel.equals(v),`${kind}: never teleports or overwrites flight`);g.dispose();
}
{
  const {f,g}=fixture();g.command('call');until(g,f,()=>g.state.tug==='connected',20);f.onGround=false;f.pos.y+=100;f.vel.set(3,5,-40);
  const p=f.pos.clone(),v=f.vel.clone();check(!g.step(1/120,f)&&!g.state.locked,'unexpected airborne state releases control');
  check(f.pos.equals(p)&&f.vel.equals(v),'airborne cancellation preserves pose and velocity');g.dispose();
}
{
  const {f,g}=fixture(AIRPORTS.find(a=>a.id==='carrier'));const p=f.pos.clone(),v=f.vel.clone();
  check(!g.root.visible&&!g._eligible(),'carrier hides equipment and cannot become eligible');
  for(const key of ['bridge','catering','baggage','call','straight','left','right','stop','disconnect'])check(/甲板不提供/.test(g.command(key)),`carrier rejects ${key}`);
  check(!run(g,f,2)&&!g.state.locked,'carrier never takes ground control');
  check(g.state.bridge==='retracted'&&g.state.tug==='idle'&&g.state.vehicle==='idle','carrier remains legitimate idle state');
  check(f.pos.equals(p)&&f.vel.equals(v),'carrier requests never teleport or change velocity');g.dispose();
}
console.log(`GROUND node: ${assertions} assertions passed; mirrored actual Flight displacements ${JSON.stringify(result)}`);

if(!process.argv.includes('--node-only')){
  const entry=`import * as T from 'three';import {GroundService} from './src/flag-ground.js';import {Flight} from './src/physics.js';import {AIRPORTS} from './src/atlas.js';import {createAircraft} from './src/aircraft.js';
  const scene=new T.Scene();scene.background=new T.Color(0x173849);const renderer=new T.WebGLRenderer({antialias:true});renderer.setSize(1280,800);renderer.setPixelRatio(1);renderer.outputColorSpace=T.SRGBColorSpace;document.body.style.margin='0';document.body.append(renderer.domElement);
  scene.add(new T.HemisphereLight(0xd6f6ff,0x7d7663,2));const sun=new T.DirectionalLight(0xffedcc,3);sun.position.set(-30,60,20);scene.add(sun);
  const ap=AIRPORTS[0],f=new Flight('b738','runway'),air=createAircraft('b738');f.pos.set(ap.gate.x,ap.y+f.config.gearHeight,ap.gate.z);f.heading=0;f.vel.set(0,0,0);f._orientation();scene.add(air.root);
  const plane=new T.Mesh(new T.PlaneGeometry(220,220),new T.MeshStandardMaterial({color:0x647a80,roughness:.95}));plane.rotation.x=-Math.PI/2;plane.position.set(ap.gate.x,ap.y-.04,ap.gate.z);scene.add(plane);
  const g=new GroundService(scene);g.reset(f,air,ap,'gate');const camera=new T.PerspectiveCamera(46,1280/800,.1,1000);camera.position.set(ap.gate.x-66,ap.y+43,ap.gate.z-67);camera.lookAt(ap.gate.x,ap.y+5,ap.gate.z-5);
  function tick(n){for(let i=0;i<n;i++)g.step(1/120,f);air.root.position.copy(f.pos);air.root.quaternion.copy(f.quat);air.update(.016,{gear:1,flaps:0,throttle:0,time:1,speed:f.speed});renderer.render(scene,camera);}
  g.command('bridge');g.command('baggage');for(let i=0;i<1440;i++)g.step(1/120,f);g.command('catering');let n=0;while(n++<10000&&!(g._carts.catering.phase==='servicing'&&g._carts.baggage.phase==='servicing'))g.step(1/120,f);tick(120);
  window.groundTest={g,f,renderer,camera,scene,tick,stats:()=>({state:g.state,catering:g._carts.catering.phase,baggage:g._carts.baggage.phase,lift:g.lift.position.y,belt:g.belt.rotation.x,meshes:renderer.info.render.calls,triangles:renderer.info.render.triangles,bridgeProgress:g.root.userData.bridgeProgress})};`;
  const bundled=await build({stdin:{contents:entry,resolveDir:process.cwd(),loader:'js'},bundle:true,write:false,format:'iife'});
  const html=`<!doctype html><html><head><meta charset="utf-8"><title>GROUND isolated module test</title></head><body><script>${bundled.outputFiles[0].text}</script></body></html>`;
  const server=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(html);});await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`,{waitUntil:'load'});await page.waitForFunction(()=>window.groundTest);
    const carts=await page.evaluate(()=>groundTest.stats());console.log('Chromium carts: '+JSON.stringify(carts));check(carts.state.bridge==='docked'&&carts.lift>1&&carts.belt<-.2,'Chromium renders live bridge and distinct cart animation');
    check(carts.meshes>80&&carts.triangles>5000,'substantial actual Three.js geometry renders');
    await page.screenshot({path:'/home/ubuntu/ground-test-bridge.png'});
    const tug=await page.evaluate(()=>{const {g,f,tick}=groundTest;g.command('bridge');g.command('catering');g.command('baggage');tick(7200);g.command('call');tick(2400);g.command('left');tick(1440);return groundTest.stats();});
    check(tug.state.tug==='pushing'&&tug.state.steer===-1,'Chromium exercises real left pushback');
    await page.screenshot({path:'/home/ubuntu/ground-test-push.png'});check(errors.length===0,'no Chromium page errors');
    const evidence={assertions,physics:result,chromium:{carts,tug,pageErrors:errors},screenshots:['/home/ubuntu/ground-test-bridge.png','/home/ubuntu/ground-test-push.png']};
    await writeFile('/home/ubuntu/ground-test-evidence.json',JSON.stringify(evidence,null,2)+'\n');
    console.log('GROUND Chromium: '+JSON.stringify(evidence));
  }finally{await browser.close();await new Promise(ok=>server.close(ok));}
}
