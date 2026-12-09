import assert from 'node:assert/strict';
import * as T from 'three';
import {AirTraffic} from './src/flag-traffic.js';
import {FlagRenderer} from './src/flag-render.js';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import http from 'node:http';

const scene=new T.Scene(), traffic=new AirTraffic(scene);
const base={x:18500,y:30,z:7500}; traffic.reset(base,0);
const contacts=traffic.contacts, identities=[...contacts];
assert.equal(contacts.length,12);assert.equal(new Set(contacts.map(c=>c.id)).size,12);
assert.equal(traffic.batches.length,6);
for(const batch of traffic.batches){assert(batch.isInstancedMesh);assert(batch.geometry.attributes.position.count>0);assert(batch.geometry.attributes.normal);}
for(let frame=1;frame<=1200;frame++) {
  const previous=contacts.map(c=>({...c}));
  traffic.update(1/60,{pos:new T.Vector3()},base,frame/60);
  for(let i=0;i<12;i++) {
    const c=contacts[i], p=previous[i];assert.strictEqual(c,identities[i]);
    assert.deepEqual(Object.keys(c),['id','x','y','z','heading']);
    assert(Number.isFinite(c.x+c.y+c.z+c.heading));
    assert(Math.hypot(c.x-p.x,c.z-p.z)<3.1,'continuous cruise motion');
    const course=(Math.atan2(c.x-p.x,-(c.z-p.z))*180/Math.PI+360)%360;
    assert(Math.abs(((course-c.heading+540)%360)-180)<1,'radar heading matches velocity');
    const m=new T.Matrix4();traffic.batches[0].getMatrixAt(i,m);
    const forward=new T.Vector3(0,0,-1).transformDirection(m);
    assert(Math.abs(((Math.atan2(forward.x,-forward.z)*180/Math.PI-c.heading+540)%360)-180)<.1);
  }
}
const before=contacts.map(c=>({...c}));
traffic.update(1/60,null,{x:-16500,y:460,z:14000},20+1/60);
for(let i=0;i<12;i++)assert(Math.hypot(contacts[i].x-before[i].x,contacts[i].z-before[i].z)<4.2,'airport change cannot teleport');
const peer=new AirTraffic(new T.Scene());traffic.reset(base,200);peer.reset(base,200);
for(let i=0;i<20;i++){traffic.update(.02,null,base,200+i*.02);peer.update(.02,null,base,200+i*.02);}
assert.deepEqual(traffic.contacts,peer.contacts,'same shared clock and base produce identical contacts');
const resources=new Set(traffic.batches.map(b=>b.geometry));let disposed=0;for(const g of resources)g.addEventListener('dispose',()=>disposed++);
traffic.dispose();traffic.dispose();peer.dispose();assert.equal(disposed,resources.size);assert.equal(scene.children.length,0);
const fake={domElement:{style:{}},setPixelRatio(n){this.ratio=n},setSize(){},render(){this.frames=(this.frames||0)+1}};
const fallback=new FlagRenderer(fake,new T.Scene(),new T.PerspectiveCamera());fallback.resize(400,300,1);fallback.render();assert.equal(fake.frames,1);assert(!fallback.composer);fallback.setQuality('low');assert.equal(fake.ratio,.62);fallback.dispose();
console.log('PASS Node: 12 stable contacts, 1,200-frame continuity/headings, shared time, six batches, disposal, direct-render fallback.');

const source=`import * as T from 'three';
import {FlagRenderer} from './src/flag-render.js';
import {AirTraffic} from './src/flag-traffic.js';
import {createWorld} from './src/world.js';
const r=new T.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});document.body.append(r.domElement);
r.toneMapping=T.ACESFilmicToneMapping;r.outputColorSpace=T.SRGBColorSpace;
const s=new T.Scene();s.background=new T.Color(.15,.24,.34);
const camera=new T.PerspectiveCamera(55,1.6,.1,140000);camera.position.set(0,0,10);
const subject=new T.Mesh(new T.SphereGeometry(1,24,12),new T.MeshStandardMaterial({color:'#afc5cd',metalness:.9,roughness:.22}));s.add(subject);
const glow=new T.Mesh(new T.SphereGeometry(.18,12,8),new T.MeshBasicMaterial({color:new T.Color(5,3.5,1.5),toneMapped:false}));glow.position.x=2;s.add(glow);
const face=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({color:new T.Color(.4,.65,.5),toneMapped:false}));face.position.set(-2,0,0);s.add(face);
const fr=new FlagRenderer(r,s,camera);fr.resize(320,200,1);
const originalMap=s.environment.uuid;
function pixel(x,y){const gl=r.getContext(),p=new Uint8Array(4);gl.readPixels(x,y,1,1,gl.RGBA,gl.UNSIGNED_BYTE,p);return [...p];}
r.info.autoReset=false;r.info.reset();fr.render();const high={pixel:pixel(8,8),face:pixel(122,100),halo:pixel(203,100),bloom:document.getElementById('sim').dataset.bloom,calls:r.info.render.calls,passes:fr.composer.passes.map(p=>p.constructor.name),textures:r.info.memory.textures};
fr.bloomPass.strength=0;fr.render();const noBloom={pixel:pixel(8,8),face:pixel(122,100),halo:pixel(203,100)};fr.bloomPass.strength=.18;
fr.setQuality('medium');fr.render();const medium={bloom:document.getElementById('sim').dataset.bloom,width:r.domElement.width};
fr.setQuality('low');fr.render();const low={bloom:document.getElementById('sim').dataset.bloom,width:r.domElement.width};
fr.setQuality('high');fr.render();const reused=s.environment.uuid===originalMap;
fr.composer.render=()=>{throw Error('injected test failure')};fr.render();const fallback=document.getElementById('sim').dataset.bloom;
fr.dispose();const restored=s.environment===null;
const world=createWorld(s,r),ai=new AirTraffic(s);ai.reset({x:0,y:5,z:0},120);camera.position.set(1200,430,3200);camera.lookAt(0,400,-1200);
const full=new FlagRenderer(r,s,camera);full.resize(320,200,1);world.setTime('sunset');world.update(.016,camera.position,120);ai.update(.016,null,{x:0,y:5,z:0},120);full.render();
const sunsetIntensity=s.environmentIntensity;world.setTime('night');world.update(.016,camera.position,121);full.render();const nightIntensity=s.environmentIntensity;
window.result={high,noBloom,medium,low,reused,fallback,restored,fullBloom:document.getElementById('sim').dataset.bloom,traffic:document.getElementById('sim').dataset.traffic,sunsetIntensity,nightIntensity,three:T.REVISION,worldPixel:pixel(20,20)};
full.dispose();ai.dispose();r.dispose();`;
const bundle=await build({stdin:{contents:source,resolveDir:process.cwd(),sourcefile:'flag-headless-entry.js'},bundle:true,write:false,format:'iife',platform:'browser'});
const html='<!doctype html><html><body style="margin:0"><div id="sim"></div><script src="/bundle.js"></script></body></html>';
const server=http.createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?bundle.outputFiles[0].text:html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
try {
  browser=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  const page=await browser.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
  await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.result,{timeout:120000});
  const result=await page.evaluate(()=>window.result);assert.deepEqual(errors,[]);
  assert.equal(result.three,'174');assert.deepEqual(result.high.passes.map(n=>n.replace(/^_/,'')),['RenderPass','UnrealBloomPass','OutputPass']);
  assert.equal(result.high.bloom,'on');assert.equal(result.medium.bloom,'off');assert.equal(result.low.bloom,'off');
  assert.equal(result.medium.width,256);assert.equal(result.low.width,198);
  assert(result.high.pixel.slice(0,3).every(v=>v>20&&v<220),'sky/background not whitened by bloom');
  assert(result.high.calls>10,'real multipass bloom draws executed');
  assert(result.high.halo.slice(0,3).some((v,i)=>v>result.noBloom.halo[i]),'bloom creates a real localized halo');
  assert(result.high.face.slice(0,3).every((v,i)=>Math.abs(v-result.noBloom.face[i])<=2),'instrument-like panel unaffected by bloom');
  assert(result.high.pixel.slice(0,3).every((v,i)=>Math.abs(v-result.noBloom.pixel[i])<=2),'distant sky not brightened');
  assert(result.reused);assert(result.restored);assert.equal(result.fallback,'off');assert.equal(result.fullBloom,'on');assert.equal(result.traffic,'12');
  assert(result.nightIntensity<result.sunsetIntensity*.4);
  console.log('PASS real Chromium/SwiftShader WebGL:',JSON.stringify(result));
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
