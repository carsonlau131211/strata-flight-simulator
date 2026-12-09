import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createWorld } from './src/world.js';
import { extendAirports } from './src/flag-airports.js';
import { AIRPORTS } from './src/atlas.js';
import { Flight } from './src/physics.js';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir=fileURLToPath(new URL('.',import.meta.url));
const scene=new THREE.Scene(),world=createWorld(scene),originalRunway=world.runway;
const beforeHeight=world.terrainHeight,beforeHazard=world.hazards;
const unchanged=[[-3550,-4650],[-8600,-8800],[10200,-10400],[-3000,-34000],[0,0]];
const oldHeights=unchanged.map(([x,z])=>beforeHeight(x,z));
assert.equal(extendAirports(scene,world),world);assert.equal(world.runway,originalRunway);
const childCount=scene.children.length;extendAirports(scene,world);assert.equal(scene.children.length,childCount);
unchanged.forEach(([x,z],i)=>assert.equal(world.terrainHeight(x,z),oldHeights[i],'existing terrain preserved'));
assert.equal(world.hazards(-3550,100,-4650),beforeHazard(-3550,100,-4650),'legacy skyline collision retained');
assert.equal(world.taxiSurface(NaN,0),null);assert.equal(world.terrainHeight(Infinity,0),0);assert.equal(world.hazards(0,NaN,0),false);
assert.equal(world.taxiSurface(50000,50000),null);
scene.updateMatrixWorld(true);
let runwayProbes=0,taxiProbes=0,approachProbes=0,meshProbes=0;
const ray=new THREE.Raycaster();
for(const a of AIRPORTS) {
  assert.equal(world.getAirport({x:a.x,z:a.z}),a);assert.equal(world.runwayAt(a.x,a.z),a);
  const group=world.flagAirports.root.children.find(g=>g.userData.airport.id===a.id);
  assert.equal(group.position.x,a.x);assert.equal(group.position.z,a.z);
  for(let z=-a.length/2;z<=a.length/2;z+=Math.max(10,a.length/40))for(const x of [-a.width/2,0,a.width/2]) {
    assert.equal(world.terrainHeight(a.x+x,a.z+z),a.y,`${a.id} exact runway elevation`);
    assert.equal(world.taxiSurface(a.x+x,a.z+z),a.y);
    assert.equal(world.hazards(a.x+x,a.y+2,a.z+z),false,`${a.id} unobstructed runway`);runwayProbes++;
  }
  assert.equal(world.taxiSurface(a.gate.x,a.gate.z),a.y,`${a.id} gate has physical pavement`);
  assert.equal(world.hazards(a.gate.x,a.y+3,a.gate.z),false,`${a.id} active gate not inside terminal`);
  if(a.id!=='carrier') {
    // Continuous gate -> parallel taxiway -> south runway connection, sampled every metre.
    const points=[{x:a.gate.x,z:a.gate.z},{x:a.id==='harbour'?170:a.x+145,z:a.gate.z},{x:a.id==='harbour'?170:a.x+145,z:a.id==='harbour'?1370:a.z+a.length*.38},{x:a.x,z:a.id==='harbour'?1370:a.z+a.length*.38}];
    for(let i=1;i<points.length;i++) {
      const p=points[i-1],q=points[i],n=Math.ceil(Math.hypot(q.x-p.x,q.z-p.z));
      for(let j=0;j<=n;j++) {
        const x=THREE.MathUtils.lerp(p.x,q.x,j/n),z=THREE.MathUtils.lerp(p.z,q.z,j/n),y=world.taxiSurface(x,z);
        assert.notEqual(y,null,`${a.id} no taxi gap at ${x},${z}`);assert.equal(world.terrainHeight(x,z),y);
        assert.equal(world.hazards(x,y+3,z),false,`${a.id} taxi path obstacle-free`);taxiProbes++;
      }
    }
  }
  for(const end of [-1,1])for(let d=0;d<=1800;d+=30)for(const x of [-100,0,100]) {
    const px=a.x+x,pz=a.z+end*(a.length/2+d),py=a.y+15+d*Math.tan(Math.PI/60);
    assert(world.terrainHeight(px,pz)<py-2,`${a.id} approach clearance at ${d}m, ${x}m offset`);
    assert.equal(world.hazards(px,py,pz),false,`${a.id} glideslope unobstructed`);approachProbes++;
  }
  // Actual Flight collision function against selected off-origin runway, not a mocked landing.
  const f=new Flight('c172','approach');f.pos.set(a.x,a.y+f.config.gearHeight-.01,a.z+a.length/2-30);
  f._old.set(f.pos.x,f.pos.y+.1,f.pos.z+.2);f.vel.set(0,-1,-30);f.gear=1;f.pitch=.04;f.heading=0;f.roll=0;f._airtime=2;f._collision(world,a);
  assert.equal(f.crashed,false,`${a.id} actual Flight touchdown is safe`);assert.equal(f.onGround,true);
  assert.equal(f.pos.y,a.y+f.config.gearHeight);assert(f.lastLanding?.score>=90,`${a.id} actual scored touchdown`);
  console.log(`PASS ${a.code}: runway y=${a.y}, gate pavement, two clear approaches, actual landing ${f.lastLanding.score}/100`);
}
for(const p of world.flagAirports.patches) {
  const group=world.flagAirports.root.children.find(g=>g.userData.airport.id===p.a.id);
  const mesh=group.children.find(o=>o.geometry?.getAttribute('color'));
  for(let i=0;i<60;i++) {
    const x=p.a.x-2700+(i*193%5400),z=p.a.z-2500+(i*277%5000);
    ray.set(new THREE.Vector3(x,3000,z),new THREE.Vector3(0,-1,0));const hits=ray.intersectObject(mesh);
    assert(hits.length,'terrain ray hit');
    const isPavement=world.taxiSurface(x,z)!==null;
    if(!isPavement)assert(Math.abs(Math.max(0,hits[0].point.y)-world.terrainHeight(x,z))<.00001,'collision equals visible terrain triangles or sea level');meshProbes++;
  }
}
assert.equal(world.taxiSurface(-6500+60,9000-175),null,'outside angled bow deck is sea');
assert.equal(world.taxiSurface(-6500+55,9000),22,'broader carrier deck is taxiable');
assert.equal(world.terrainHeight(-6500,9000+230),0,'carrier exterior remains above sea');
assert.equal(world.hazards(-6500+52,30,9000-20),true,'carrier island has collision');
assert.equal(world.flagAirports.root.userData.harbourGates.length,3,'three additional distinct stationary gates');
let meshes=0,instances=0,triangles=0;world.flagAirports.root.traverse(o=>{if(o.isMesh){meshes++;if(o.isInstancedMesh)instances++;const g=o.geometry;triangles+=(g.index?g.index.count:g.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);for(const n of g.attributes.position.array)assert(Number.isFinite(n),'geometry finite');}});
world.setTime('night');world.setQuality('low');world.update(1/60,{x:18500,y:500,z:7500},1);
assert.equal(world.timeOfDay,'night');assert.equal(world.quality,'low');
assert(world.flagAirports.root.children.find(g=>g.userData.airport.id==='desert').visible,'field visible');
const offSceneCount=scene.children.length;world.dispose();assert(scene.children.length<offSceneCount,'combined disposal removes old/new world');
console.log(JSON.stringify({runwayProbes,taxiProbes,approachProbes,meshProbes,meshes,instances,triangles:Math.round(triangles)}));
if(process.argv.includes('--node-only'))process.exit(0);

// A separate ephemeral localhost Chromium instance; no shared browser or external requests.
const resultDir=await mkdtemp(join(tmpdir(),'strata-flag-airports-test-'));
const entry=`import * as T from 'three';import {createWorld} from './src/world.js';import {extendAirports} from './src/flag-airports.js';import {AIRPORTS} from './src/atlas.js';
const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});r.setSize(900,550);document.body.appendChild(r.domElement);const s=new T.Scene(),w=createWorld(s,r);extendAirports(s,w);w.setQuality('low');
const c=new T.PerspectiveCamera(57,900/550,.1,90000);window.ap=w;window.r=r;
function pixels(){const gl=r.getContext(),p=new Uint8Array(900*550*4);gl.readPixels(0,0,900,550,gl.RGBA,gl.UNSIGNED_BYTE,p);return p;}
window.renderField=(id,night=false,approach=false)=>{const a=AIRPORTS.find(a=>a.id===id);w.setTime(night?'night':'day');
if(approach)c.position.set(a.x,a.y+23,a.z+a.length/2+(id==='carrier'?160:400));else c.position.set(a.x+(id==='carrier'?280:1600),a.y+(id==='carrier'?230:700),a.z+(id==='carrier'?380:2100));
c.lookAt(a.x,a.y+(approach?0:20),a.z+(approach?a.length/2-100:0));w.update(0,c.position,10);w.flagAirports.root.visible=false;r.render(s,c);const base=pixels();w.flagAirports.root.visible=true;r.render(s,c);const next=pixels();let changed=0,bright=0,sum=0;const colors=new Set();for(let i=0;i<next.length;i+=4){if(Math.abs(base[i]-next[i])+Math.abs(base[i+1]-next[i+1])+Math.abs(base[i+2]-next[i+2])>12)changed++;if(Math.max(next[i],next[i+1],next[i+2])>180)bright++;sum+=next[i]+next[i+1]+next[i+2];colors.add((next[i]>>4)*256+(next[i+1]>>4)*16+(next[i+2]>>4));}return {id,night,approach,changed,bright,colors:colors.size,checksum:sum,calls:r.info.render.calls,triangles:r.info.render.triangles};};`;
const bundle=await build({stdin:{contents:entry,resolveDir:dir},bundle:true,write:false,format:'iife',minify:true});
const html=`<!doctype html><html><meta charset="utf-8"><body style="margin:0"><script>${bundle.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></body></html>`;
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end(html);});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;const reports=[],errors=[],requests=[];
try {
  browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
  const page=await browser.newPage({viewport:{width:900,height:550}});page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  page.on('request',q=>{if(!q.url().startsWith('http://127.0.0.1:'))requests.push(q.url());});await page.goto(`http://127.0.0.1:${server.address().port}`,{waitUntil:'load'});
  for(const a of AIRPORTS) {
    const report=await page.evaluate(id=>window.renderField(id),a.id);reports.push(report);
    assert(report.changed>1200,`${a.id} distinctive rendered airport is visible`);assert(report.colors>30,`${a.id} rich real rendered geometry`);
    await page.screenshot({path:join(resultDir,a.id+'-day.png')});console.log('RENDER',JSON.stringify(report));
    const night=await page.evaluate(id=>window.renderField(id,true,true),a.id);reports.push(night);
    assert(night.changed>100,`${a.id} night threshold lighting rendered`);assert(night.bright>10,'bright actual runway lights');
    await page.screenshot({path:join(resultDir,a.id+'-night.png')});console.log('RENDER',JSON.stringify(night));
  }
  assert.deepEqual(errors,[],'no page/WebGL shader errors');assert.deepEqual(requests,[],'no external assets/services');
  const gl=await page.evaluate(()=>({renderer:window.r.getContext().getParameter(window.r.getContext().RENDERER),version:window.r.getContext().getParameter(window.r.getContext().VERSION)}));
  await writeFile(join(resultDir,'results.json'),JSON.stringify({runwayProbes,taxiProbes,approachProbes,meshProbes,meshes,instances,reports,gl,errors,requests},null,2));
  console.log('PASS isolated Chromium: five day views + five night threshold views; no shader/page errors or external requests. Evidence:',resultDir);
} finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
