import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import * as THREE from 'three';
import {createAircraft} from './src/aircraft.js';
import {FLEET_IDS,ENGINES} from './src/atlas.js';

const models=FLEET_IDS.map(id=>createAircraft(id));
const evidence=[];
for(const a of models) {
  const id=a.root.userData.aircraftId;
  assert(a.root.isGroup && a.eye.isVector3 && a.span>0 && a.length>0);
  assert.equal(a.diagnostics().engines,ENGINES[id]);
  let vertices=0,meshes=0;
  a.root.traverse(o=>{if(!o.isMesh)return;meshes++; const p=o.geometry.attributes.position,n=o.geometry.attributes.normal;vertices+=p.count;for(const v of p.array)assert(Number.isFinite(v),`${id} position`);for(const v of n.array)assert(Number.isFinite(v),`${id} normal`);assert(o.material.isMeshStandardMaterial || o.material.isMeshBasicMaterial);});
  assert(meshes<180,`${id} batched meshes: ${meshes}`);
  const first=a.diagnostics();
  a.update(.1,{gear:0,flaps:1,throttle:1,pitchInput:1,rollInput:1,speed:27,afterburner:1});
  const transitional=a.diagnostics();
  assert(transitional.smooth.gear>0&&transitional.smooth.gear<1,'smooth transit');
  assert(transitional.flapAngles.some(x=>x>0));
  assert(transitional.wheelAngles.some(x=>x!==0));
  assert.notDeepEqual([...first.fanAngles,...first.propAngles],[...transitional.fanAngles,...transitional.propAngles]);
  for(let i=0;i<240;i++)a.update(1/60,{gear:0,flaps:1,throttle:1,speed:27,afterburner:1,pitchInput:.6,rollInput:.5});
  const up=a.diagnostics();
  if(id!=='c172')assert(up.gearVisible.every(x=>!x),`${id} retract`);
  for(let i=0;i<240;i++)a.update(1/60,{gear:1,flaps:0,throttle:.2,speed:0,afterburner:0});
  const down=a.diagnostics();assert(down.flapAngles.every(x=>Math.abs(x)<.001));assert(down.gearVisible.every(Boolean));assert(down.afterglow.every(x=>!x));
  if(id!=='c172')assert(down.gearAngles.every(x=>Math.abs(x)<.001));
  for(const key of ['jade','ember','ocean']){assert.equal(a.setLivery(key),key);assert.equal(a.root.userData.livery,key);}
  assert.throws(()=>a.setLivery('invalid'));
  a.setLivery('jade');a.root.updateMatrixWorld(true);
  const bounds=new THREE.Box3().setFromObject(a.root);
  assert(bounds.min.z<0&&bounds.max.z>0&&bounds.min.y<0);
  evidence.push({id,engines:down.engines,meshes,vertices,wheels:down.wheelAngles.length,gear:down.gearAngles.length,span:a.span,length:a.length});
}
const materialSet=a=>{const s=new Set();a.root.traverse(o=>{if(o.isMesh)s.add(o.material)});return s;};
for(let i=0;i<models.length;i++)for(let j=i+1;j<models.length;j++){const s=materialSet(models[j]);for(const m of materialSet(models[i]))assert(!s.has(m),'cross-plane material alias');}
const unchanged=[...materialSet(models[1])].map(m=>m.color.getHex());models[0].setLivery('ember');assert.deepEqual([...materialSet(models[1])].map(m=>m.color.getHex()),unchanged);
assert.throws(()=>createAircraft('invalid'));assert.equal(createAircraft().root.userData.aircraftId,'c172');
console.log('NODE PASS: all 9 factories, engine counts, finite geometry, smoothing, gear transit/retraction, fans/prop, wheels, flaps, afterglow and isolated liveries');

const entry=`import * as T from 'three';import {createAircraft} from './src/aircraft.js';
const r=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});r.setSize(720,360);r.setClearColor(0,0);r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.12;r.outputColorSpace=T.SRGBColorSpace;document.body.appendChild(r.domElement);
window.renderFleet=(id)=>{
const s=new T.Scene(),a=createAircraft(id);s.add(a.root);s.add(new T.HemisphereLight(0xe0f0ff,0x66786f,2.3));let k=new T.DirectionalLight(0xffe7cd,3.5);k.position.set(-40,70,-60);s.add(k);let fill=new T.DirectionalLight(0xcfefff,2);fill.position.set(60,30,50);s.add(fill);
const b=new T.Box3().setFromObject(a.root),center=b.getCenter(new T.Vector3()),c=new T.OrthographicCamera(-1,1,1,-1,.1,2000);c.position.copy(center).add(new T.Vector3(-1.1,.72,-1.52).normalize().multiplyScalar(a.length*4));c.lookAt(center);c.updateMatrixWorld();a.root.updateMatrixWorld(true);
let bound=new T.Box3(),v=new T.Vector3();a.root.traverse(m=>{if(!m.isMesh)return;const p=m.geometry.attributes.position;for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(m.matrixWorld).applyMatrix4(c.matrixWorldInverse);bound.expandByPoint(v)}});const h=Math.max((bound.max.y-bound.min.y)/2,(bound.max.x-bound.min.x)/4)*1.12,cx=(bound.max.x+bound.min.x)/2,cy=(bound.max.y+bound.min.y)/2;c.left=cx-2*h;c.right=cx+2*h;c.top=cy+h;c.bottom=cy-h;c.updateProjectionMatrix();
const canvas=document.createElement('canvas');canvas.width=720;canvas.height=360;let ctx=canvas.getContext('2d',{willReadFrequently:true});const pixels=()=>{ctx.clearRect(0,0,720,360);ctx.drawImage(r.domElement,0,0);return ctx.getImageData(0,0,720,360).data};
a.update(0,{gear:1});r.render(s,c);const original=pixels(),png=r.domElement.toDataURL('image/png');let opaque=0,transparent=0,minX=720,maxX=0,minY=360,maxY=0;for(let i=0;i<original.length;i+=4){if(original[i+3]>32){opaque++;const n=i/4,x=n%720,y=Math.floor(n/720);minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y)}else transparent++;}
 a.update(.063,{gear:1,flaps:0,throttle:.9,speed:0});r.render(s,c);const fans=pixels();let fanPixelChanges=0;for(let i=0;i<original.length;i+=4)if(Math.abs(original[i]-fans[i])+Math.abs(original[i+1]-fans[i+1])+Math.abs(original[i+2]-fans[i+2])>25)fanPixelChanges++;
 a.setLivery('ember');r.render(s,c);const painted=pixels();let paintPixelChanges=0;for(let i=0;i<fans.length;i+=4)if(Math.abs(fans[i]-painted[i])+Math.abs(fans[i+1]-painted[i+1])+Math.abs(fans[i+2]-painted[i+2])>25)paintPixelChanges++;a.setLivery('jade');
for(let i=0;i<180;i++)a.update(1/60,{gear:0,flaps:1,throttle:1,pitchInput:1,rollInput:1,afterburner:1,speed:35});r.render(s,c);const changed=pixels();let pixelChanges=0;for(let i=0;i<original.length;i+=4)if(Math.abs(original[i]-changed[i])+Math.abs(original[i+1]-changed[i+1])+Math.abs(original[i+2]-changed[i+2])+Math.abs(original[i+3]-changed[i+3])>25)pixelChanges++;
const calls=r.info.render.calls,triangles=r.info.render.triangles;let rotor;a.root.traverse(o=>{if(!rotor&&(o.name==='fan'||o.name==='prop'))rotor=o});const fb=new T.Box3().setFromObject(rotor),fc=fb.getCenter(new T.Vector3()),fs=fb.getSize(new T.Vector3()),fh=Math.max(fs.x,fs.y)*.8;const close=new T.OrthographicCamera(-fh*2,fh*2,fh,-fh,.01,200);close.position.copy(fc).add(new T.Vector3(0,-.01,-Math.max(2,fh*4)));close.lookAt(fc);r.render(s,close);const fanBefore=pixels();a.update(.047,{gear:0,flaps:1,throttle:1,pitchInput:1,rollInput:1,afterburner:1,speed:0});r.render(s,close);const fanAfter=pixels();let intakePixelChanges=0;for(let i=0;i<fanBefore.length;i+=4)if(Math.abs(fanBefore[i]-fanAfter[i])+Math.abs(fanBefore[i+1]-fanAfter[i+1])+Math.abs(fanBefore[i+2]-fanAfter[i+2])>25)intakePixelChanges++;
const stats={opaque,transparent,pixelChanges,fanPixelChanges,intakePixelChanges,paintPixelChanges,bounds:[minX,minY,maxX,maxY],calls,triangles,diagnostics:a.diagnostics()};a.root.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose()}});return {png,stats};};`;
const bundle=await build({stdin:{contents:entry,resolveDir:process.cwd()},bundle:true,write:false,format:'iife'});
const html='<html><body style="margin:0;background:transparent"><script>'+bundle.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script></body></html>';
const server=http.createServer((req,res)=>{res.setHeader('content-type','text/html');res.end(html)});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;const errors=[];
try {
  browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(String(e)));await page.goto('http://127.0.0.1:'+server.address().port);
  for(const id of FLEET_IDS) {
    const {png,stats}=await page.evaluate(id=>window.renderFleet(id),id);
    assert(stats.intakePixelChanges>100,`${id} visible spinning intake fan/prop pixels: ${stats.intakePixelChanges}`);assert(stats.paintPixelChanges>100,`${id} actual paint change`);
    assert(stats.opaque>2500,`${id} visible pixels`);assert(stats.transparent>50000,`${id} transparent`);assert(stats.pixelChanges>90,`${id} real animation pixels`);assert(stats.bounds[0]>0&&stats.bounds[1]>0&&stats.bounds[2]<719&&stats.bounds[3]<359,`${id} unclipped`);assert(stats.calls<180,`${id} draw budget`);
    if(['b748','b77w','a359','a388','conc','f18'].includes(id))fs.writeFileSync('art/thumb-'+id+'.png',Buffer.from(png.split(',')[1],'base64'));
    const row=evidence.find(x=>x.id===id);row.webgl=stats;console.log('WEBGL PASS',id,JSON.stringify({opaque:stats.opaque,changed:stats.pixelChanges,calls:stats.calls,bounds:stats.bounds}));
  }
  assert.deepEqual(errors,[],'browser page errors');
  fs.writeFileSync('art/flag-fleet-test-evidence.json',JSON.stringify({passed:true,renderer:'Chromium / Three.js r174 / SwiftShader',browserErrors:errors,models:evidence},null,2)+'\n');
  console.log('PASS: six transparent 720x360 PNG thumbnails and art/flag-fleet-test-evidence.json');
} finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
