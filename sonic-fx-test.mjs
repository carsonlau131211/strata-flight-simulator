import assert from 'node:assert/strict';
import http from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

// In-memory bundle/server: no build artifacts and no changes to the simulator.
const { outputFiles } = await build({
  stdin: { contents: `
    import * as THREE from 'three';
    import { SonicFX } from './src/sonic-fx.js';
    window.runTest = () => {
      const scene = new THREE.Scene();
      scene.fog = new THREE.Fog(0x18222c, 100, 1500);
      const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 2000);
      camera.position.set(19, 12, 30); camera.lookAt(0, 0, 2);
      const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
      renderer.setSize(256, 256); renderer.setClearColor(0x18222c);
      document.body.append(renderer.domElement);
      let compileErrors = 0;
      renderer.debug.onShaderError = () => { compileErrors++; };
      const fx = new SonicFX(scene);
      const f = { id: 'f22', pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3(0,0,-480), mach: 0.98 };
      const options = { view: 'chase', quality: 'high', reducedMotion: false };
      const check = (condition, name) => { if (!condition) throw new Error(name); };
      for (const g of fx._geometries) {
        const pos = g.getAttribute('position');
        const uv = g.getAttribute('uv');
        check(pos.count === uv.count, 'geometry UV count');
        for (let i = 0; i < g.index.count; i++) check(g.index.array[i] < pos.count, 'index range');
        for (let i = 0; i < pos.array.length; i++) check(Number.isFinite(pos.array[i]), 'finite positions');
      }
      const pixels = new Uint8Array(256 * 256 * 4);
      const draw = () => {
        renderer.render(scene, camera);
        const gl = renderer.getContext();
        gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        return new Uint8Array(pixels);
      };
      fx.update(1/60, f, options);
      check(!fx.root.visible, 'no pre-crossing vapor without condensation');
      const baseline = draw();
      f.mach = 1.01;
      fx.update(1/60, f, options);
      check(fx._age === 0 && !fx._armed, 'crossing triggers burst');
      check(!fx.trigger(f), 'parent trigger cannot duplicate');
      for (let i = 0; i < 29; i++) fx.update(1/60, f, options);
      const peak = draw();
      let changed = 0, maxDelta = 0;
      const deltaBins = new Set();
      for (let i = 0; i < peak.length; i += 4) {
        const d = peak[i] - baseline[i];
        if (d > 2) { changed++; deltaBins.add(d); maxDelta = Math.max(maxDelta,d); }
      }
      check(changed > 1500 && deltaBins.size > 12 && maxDelta > 20, 'visible, varied-opacity vapor');
      check(fx._rings.every(m => m.visible), 'three staggered ripple ribbons visible');
      check(fx._rings[0].position.z > fx._rings[1].position.z, 'ripples peel aft in sequence');
      const oldZ = fx._rings[0].position.z, oldR = fx._rings[0].material.uniforms.uRadius.value;
      f.pos.z -= 480/60; f.mach = 1.5; fx.update(1/60, f, options);
      check(fx.root.position.distanceTo(f.pos) === 0, 'high speed aircraft attachment');
      check(fx._rings[0].position.z > oldZ && fx._rings[0].material.uniforms.uRadius.value > oldR, 'traveling expanding ripple');
      fx.update(0, f, { view: 'cockpit', quality: 'low', reducedMotion: true });
      const softAlpha = fx._cone.material.uniforms.uOpacity.value;
      check(!fx._rings[1].visible && !fx._rings[2].visible, 'reduced motion ring count');
      draw();
      fx.update(0, f, options);
      check(softAlpha < fx._cone.material.uniforms.uOpacity.value * 0.15, 'cockpit reduced opacity');
      fx.update(0, f, { quality: 'medium' }); draw();
      for (let i=0;i<100;i++) fx.update(1/60, f, options);
      check(!fx.root.visible, 'burst fades at supersonic speed, no permanent vapor');
      fx.reset(); fx.update(1/60,f,options);
      check(!fx.root.visible && !fx.trigger(f), 'supersonic spawn never bursts');
      f.mach=0.94; fx.update(1/60,f,options); f.mach=1.1; fx.update(1/60,f,options);
      check(fx._age === 0, 'fresh upward crossing rearms');
      for(let i=0;i<150;i++) fx.update(1/60,f,options);
      f.mach=0.96; fx.update(1/60,f,options); f.mach=1.03;
      check(fx.trigger(f), 'explicit parent hook accepts recorded crossing');
      fx.update(1/60,f,options); check(fx._age>0, 'auto detection does not restart parent burst');
      f.id='b738'; fx.update(1/60,f,options); check(!fx.root.visible,'F22-only');
      f.id='f22'; f.mach=2; f.sonicWake=1;
      for(let i=0;i<100;i++) fx.update(1/60,f,options);
      check(fx._wake.visible,'explicit opt-in wake'); draw();
      const r2=fx._wake.material.uniforms.uRadius.value;
      f.mach=3; fx.update(1/60,f,options);
      check(fx._wake.material.uniforms.uRadius.value<r2,'Mach-tied cone narrows');
      const geometries=fx._geometries, materials=fx._materials;
      let gd=0, md=0;
      geometries.forEach(g=>g.addEventListener('dispose',()=>gd++));
      materials.forEach(m=>m.addEventListener('dispose',()=>md++));
      fx.dispose(); fx.dispose(); fx.update(1/60,f,options);
      check(gd===3 && md===5 && !scene.children.includes(fx.root), 'idempotent resource disposal');
      check(compileErrors===0,'shader compile/link');
      const result={changedPixels:changed, opacityLevels:deltaBins.size, maxDelta, compileErrors,
        pooledGeometries:geometries.length, pooledMaterials:materials.length,
        highTriangles:72*18*2*5, mediumTriangles:40*10*2*4, lowTriangles:24*6*2*2};
      renderer.dispose(); return result;
    };
  `, resolveDir: process.cwd(), sourcefile: 'sonic-fx-isolated.js' },
  bundle: true, write: false, format: 'iife', platform: 'browser',
});
const server = http.createServer((req, res) => {
  if (req.url === '/test.js') { res.setHeader('Content-Type', 'application/javascript'); res.end(outputFiles[0].text); }
  else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><body><script src="/test.js"></script>'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true,
    args: ['--no-sandbox','--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:' + server.address().port);
  const result = await page.evaluate(() => window.runTest());
  assert.deepEqual(errors, []);
  console.log('PASS SonicFX WebGL / lifecycle:', JSON.stringify(result, null, 2));
} finally {
  if (browser) await browser.close();
  await new Promise(resolve => server.close(resolve));
}
