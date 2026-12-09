import * as THREE from 'three';

/**
 * STRATA / Pearl Reach. All distances are metres; north is -Z, sea level is 0.
 * No network requests or asset loaders. Public surface: createWorld(scene, renderer).
 * Recommended camera: near .8, far 110000; ACESFilmic, exposure 1, sRGB output.
 * Call update AFTER moving the aircraft, BEFORE rendering. Pass seconds, not ms.
 */
const TAU = Math.PI * 2;
const clamp = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const fract = x => x - Math.floor(x);
const hash = (x, z) => fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5453);
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = smooth(0, 1, x - ix), fz = smooth(0, 1, z - iz);
  return mix(mix(hash(ix, iz), hash(ix + 1, iz), fx), mix(hash(ix, iz + 1), hash(ix + 1, iz + 1), fx), fz);
}
function fbm(x, z) { return noise(x, z) * .57 + noise(x * 2.03, z * 2.03) * .28 + noise(x * 4.11, z * 4.11) * .15; }
function capsule(x, z, half, radius) { return Math.hypot(x, Math.max(0, Math.abs(z) - half)) / radius; }
function airportHeight(x, z) {
  const r = capsule(x - 280, z, 1200, 1070);
  if (r >= 1) return 0;
  // Raised reclaimed island; the operational field is intentionally level.
  const edge = 1 - smooth(.83, 1, r);
  const h = 4.6 + 6 * smooth(1380, 1600, Math.abs(x)) * fbm(x / 400, z / 600);
  return h * edge;
}
function cityHeight(x, z) {
  const u = (x + 6000) / 4700, v = (z + 6700) / 6600;
  const r = Math.hypot(u, v);
  const coast = 1 - smooth(.80, 1, r + (noise(x / 1200, z / 1200) - .5) * .10);
  if (coast <= 0) return 0;
  const hill = Math.exp(-((x + 8600) ** 2 / 3600000 + (z + 8800) ** 2 / 11000000));
  return coast * (9 + 590 * hill * (.65 + .35 * fbm(x / 700, z / 700)));
}
function eastHeight(x, z) {
  const r = Math.hypot((x - 10200) / 4800, (z + 10400) / 7600);
  return (1 - smooth(.65, 1, r)) * (35 + 540 * fbm(x / 1800, z / 1800));
}
function mountainHeight(x, z) {
  const edge = smooth(-18500, -25000, z); // reversed smooth deliberately gives northern land
  const coast = edge * clamp(1 + (noise(x / 3000, z / 1800) - .5) * .22, 0, 1);
  if (coast <= 0) return 0;
  const peaks = [ [-14500, -29800, 3800, 6200], [-3000, -34000, 4650, 6500], [11000, -31500, 3300, 5800], [24000, -36500, 4400, 8000] ];
  let peak = 0;
  for (const [px, pz, h, width] of peaks) {
    const r = Math.hypot(x - px, (z - pz) * 1.25) / width;
    peak = Math.max(peak, h * Math.exp(-r * r * 1.6));
  }
  const ridges = 1 - Math.abs(noise(x / 1100, z / 1100) * 2 - 1);
  return coast * (180 + peak * (.78 + .22 * ridges) + fbm(x / 2600, z / 2200) * 390);
}
function landHeight(x, z) { return Math.max(airportHeight(x, z), cityHeight(x, z), eastHeight(x, z), mountainHeight(x, z)); }

const noiseGLSL = `
float hash31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.yzx+33.33); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(mix(hash31(i),hash31(i+vec3(1,0,0)),f.x),mix(hash31(i+vec3(0,1,0)),hash31(i+vec3(1,1,0)),f.x),f.y),
mix(mix(hash31(i+vec3(0,0,1)),hash31(i+vec3(1,0,1)),f.x),mix(hash31(i+vec3(0,1,1)),hash31(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fb(vec3 p){return .57*n3(p)+.28*n3(p*2.03)+.15*n3(p*4.11);}
`;

export function createWorld(scene, renderer) {
  const root = new THREE.Group(); root.name = 'Pearl Reach procedural world'; scene.add(root);
  const runway = { x: 0, z: 0, length: 3000, width: 60, y: 5 };
  const collision = [];
  const nightMaterials = [];
  const beaconGroups = [];
  const detailGroups = [];
  const rng = (() => { let s = 8675309; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; }; })();
  const rand = (a, b) => mix(a, b, rng());
  const dummy = new THREE.Object3D();
  const mat = (color, roughness = .8, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const concrete = mat('#a1a49e'), white = mat('#ece6d0'), steel = mat('#9eaeb3', .36, .65);
  const dark = mat('#29333b', .7, .25), red = mat('#b65337', .65, .4);
  const glass = mat('#527b8a', .19, .65);
  const emissive = (color, intensity = 1) => {
    const m = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: .45 });
    nightMaterials.push(m); return m;
  };
  const warmLight = emissive('#ffe4a0', 1.5), blueLight = emissive('#649eff', 1.6);
  const redLight = emissive('#ff3437', 2.2), greenLight = emissive('#5df7a1', 1.7);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  function box(x, y, z, w, h, d, material, solid = false) {
    const mesh = new THREE.Mesh(boxGeo, material); mesh.position.set(x, y + h / 2, z); mesh.scale.set(w, h, d);
    mesh.castShadow = mesh.receiveShadow = true; root.add(mesh);
    if (solid) collision.push({ type: 'box', x, z, lo: y, hi: y + h, w: w / 2, d: d / 2 });
    return mesh;
  }
  function flat(x, z, w, d, material, y = 4.82) { return box(x, y - .08, z, w, .08, d, material); }
  function instances(geo, material, transforms, shadow = true) {
    const mesh = new THREE.InstancedMesh(geo, material, transforms.length);
    transforms.forEach((t, i) => { dummy.position.set(t[0], t[1], t[2]); dummy.scale.set(t[3], t[4], t[5]); dummy.rotation.set(0, t[6] || 0, 0); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); });
    mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
    mesh.castShadow = shadow; mesh.receiveShadow = true; root.add(mesh); return mesh;
  }
  function cylinderBetween(a, b, radius, material, radial = 6) {
    const direction = new THREE.Vector3().subVectors(b, a);
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, direction.length(), radial), material);
    mesh.position.copy(a).add(b).multiplyScalar(.5); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    mesh.castShadow = true; root.add(mesh); return mesh;
  }
  // Repeatable textures are generated into typed arrays, not downloaded.
  function grainTexture(size, base, amplitude) {
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) { const n = base + rand(-amplitude, amplitude); data[i * 4] = n; data[i * 4 + 1] = n; data[i * 4 + 2] = n; data[i * 4 + 3] = 255; }
    const texture = new THREE.DataTexture(data, size, size); texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true; texture.colorSpace = THREE.SRGBColorSpace; return texture;
  }
  const asphaltTex = grainTexture(128, 115, 24); asphaltTex.repeat.set(8, 160);
  const asphalt = mat('#50545a', .96); asphalt.map = asphaltTex;
  const taxiTex = grainTexture(128, 150, 18); taxiTex.repeat.set(15, 30);
  const apronMat = mat('#898a84', .98); apronMat.map = taxiTex;
  // Airport-only depth layering: keep old pavement visible with small cockpit near planes.
  for (const [material, offset] of [[asphalt, -3], [apronMat, -2], [white, -5]]) {
    material.polygonOffset = true; material.polygonOffsetFactor = offset; material.polygonOffsetUnits = offset;
  }

  // Four independent geographic patches: fine airport, city, eastern islands, and mainland.
  // Collision interpolates the actual mesh triangles, including coastlines.
  const terrainSurfaces = [];
  function surfaceHeight(x, z) {
    let result = 0;
    for (const s of terrainSurfaces) {
      const [xmin,xmax,zmin,zmax] = s.bounds;
      if(x<xmin||x>xmax||z<zmin||z>zmax)continue;
      const gx=(x-xmin)/(xmax-xmin)*s.nx, gz=(z-zmin)/(zmax-zmin)*s.nz;
      const i=Math.min(s.nx-1,Math.floor(gx)),j=Math.min(s.nz-1,Math.floor(gz)),fx=gx-i,fz=gz-j;
      const a=j*(s.nx+1)+i,b=a+1,c=a+s.nx+1,d=c+1;
      const h=k=>s.positions[k*3+1];
      const y=fx+fz<=1?h(a)*(1-fx-fz)+h(b)*fx+h(c)*fz:h(d)*(fx+fz-1)+h(b)*(1-fz)+h(c)*(1-fx);
      result=Math.max(result,y);
    }
    return result;
  }
  function terrainPatch(bounds, nx, nz, name) {
    const [xmin, xmax, zmin, zmax] = bounds;
    const positions = [], colors = [], indices = [];
    const color = new THREE.Color();
    const sand = new THREE.Color('#ada68a'), low = new THREE.Color('#455b3b'), green = new THREE.Color('#314e39');
    const rock = new THREE.Color('#777d7d'), snow = new THREE.Color('#e6edf0');
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = mix(xmin, xmax, i / nx), z = mix(zmin, zmax, j / nz), h = landHeight(x, z);
      positions.push(x, h > .035 ? h : -5, z);
      const rough = fbm(x / 180, z / 180);
      color.copy(sand).lerp(low, smooth(2, 32, h)).lerp(green, smooth(40, 300, h));
      color.lerp(rock, smooth(650, 1900, h));
      color.lerp(snow, smooth(2200 + rough * 650, 2950 + rough * 400, h));
      color.multiplyScalar(.82 + rough * .30); colors.push(color.r, color.g, color.b);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      if(Math.max(positions[a*3+1],positions[c*3+1],positions[b*3+1])>0)indices.push(a,c,b);
      if(Math.max(positions[b*3+1],positions[c*3+1],positions[d*3+1])>0)indices.push(b,c,d);
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3)); geo.setIndex(indices); geo.computeVertexNormals();
    terrainSurfaces.push({bounds,nx,nz,positions:geo.attributes.position.array});
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
    // World-space micro variation adds scale to cliffs without expensive asset textures.
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 terrainWorld;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nterrainWorld=(modelMatrix*vec4(transformed,1.)).xyz;');
      shader.fragmentShader = 'varying vec3 terrainWorld;\n' + noiseGLSL + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= .87+.22*fb(terrainWorld*.028);');
    };
    material.customProgramCacheKey = () => 'strata-terrain-v1';
    const mesh = new THREE.Mesh(geo, material); mesh.name = name; mesh.receiveShadow = true; root.add(mesh); return mesh;
  }
  terrainPatch([-1800, 1800, -4100, 4100], 112, 224, 'Chek Lap inspired reclaimed airport island');
  terrainPatch([-11000, -1200, -13700, 700], 154, 192, 'Victoria Reach island and forested Peak');
  terrainPatch([5100, 15300, -18400, -2000], 100, 150, 'Eastern archipelago');
  terrainPatch([-42000, 42000, -65000, -17500], 300, 180, 'Snow crown mainland');

  // Airport operations area and independently batched paintwork.
  flat(0, 0, 60, 3000, asphalt, 5);
  flat(0, 0, 84, 3100, apronMat, 4.90);
  flat(170, 0, 26, 3150, asphalt, 4.94);
  flat(485, -250, 565, 1260, apronMat, 4.91);
  for (const z of [-1370, -760, 100, 820, 1370]) flat(92, z, 180, 24, asphalt, 4.96);
  const marks = [], yellows = [];
  for (let z = -1200; z < 1250; z += 110) marks.push([0, 5.027, z, 1.8, .015, 42]);
  for (const end of [-1, 1]) {
    for (let x = -24; x <= 24; x += 6.4) marks.push([x, 5.03, end * 1435, 3.2, .018, 42]);
    for (const x of [-18, 18]) marks.push([x, 5.03, end * 1010, 7, .018, 45]);
    for (const z of [750, 900, 1100]) for (const x of [-13, -9, 9, 13]) marks.push([x, 5.03, end * z, 1.8, .018, 25]);
  }
  marks.push([-28.5, 5.03, 0, .55, .015, 2910], [28.5, 5.03, 0, .55, .015, 2910]);
  yellows.push([170, 4.982, 0, .3, .012, 3100]);
  for (const z of [-1370, -760, 100, 820, 1370]) yellows.push([91, 4.982, z, 155, .012, .3]);
  for (let z = -650; z < 400; z += 105) { yellows.push([530, 4.973, z, 180, .012, .28]); yellows.push([610, 4.973, z, .28, .012, 58]); }
  instances(boxGeo, white, marks, false);
  const taxiPaint = mat('#e0b946');
  taxiPaint.polygonOffset = true; taxiPaint.polygonOffsetFactor = -5; taxiPaint.polygonOffsetUnits = -5;
  instances(boxGeo, taxiPaint, yellows, false);
  // Seven-segment numerals are true geometry, legible even with no DOM or fonts.
  const digits = { '1': [1, 2], '3': [0, 1, 2, 3, 6], '6': [0, 2, 3, 4, 5, 6], '8': [0, 1, 2, 3, 4, 5, 6] };
  const segs = [[0,-11,8,2], [5,-5.5,2,9], [5,5.5,2,9], [0,11,8,2], [-5,5.5,2,9], [-5,-5.5,2,9], [0,0,8,2]];
  function numberMark(text, z, reverse) {
    const transforms = [];
    [...text].forEach((digit, k) => digits[digit].forEach(s => { const [x, dz, w, d] = segs[s]; const xx = x + (k - .5) * 16; transforms.push([reverse ? -xx : xx, 5.04, z + (reverse ? -dz : dz), w, .018, d]); }));
    instances(boxGeo, white, transforms, false);
  }
  numberMark('36', 1330, false); numberMark('18', -1330, true);
  const edgeLights = [], taxiLights = [], thresholdGreen = [], thresholdRed = [];
  for (let z = -1490; z <= 1490; z += 60) for (const x of [-32, 32]) edgeLights.push([x, 5.42, z, .65, .65, .65]);
  for (let z = -1530; z <= 1530; z += 72) for (const x of [154, 186]) taxiLights.push([x, 5.17, z, .48, .48, .48]);
  for (let x = -28; x <= 28; x += 7) { thresholdGreen.push([x, 5.35, 1502, .7, .5, .7], [x, 5.35, -1502, .7, .5, .7]); thresholdRed.push([x, 5.32, 1507, .7, .4, .7], [x, 5.32, -1507, .7, .4, .7]); }
  const lampGeo = new THREE.SphereGeometry(1, 6, 4);
  instances(lampGeo, warmLight, edgeLights, false); instances(lampGeo, blueLight, taxiLights, false);
  instances(lampGeo, greenLight, thresholdGreen, false); instances(lampGeo, redLight, thresholdRed, false);
  const approach = [];
  for (const end of [-1, 1]) for (let i = 1; i <= 12; i++) {
    const z = end * (1500 + i * 55);
    for (const x of [-4, 0, 4]) approach.push([x, 5.2, z, .7, .7, .7]);
    if (i === 5 || i === 9) for (let x = -25; x <= 25; x += 5) approach.push([x, 5.2, z, .65, .65, .65]);
  }
  instances(lampGeo, warmLight, approach, false);
  for (const z of [-1050, 1050]) {
    instances(lampGeo, redLight, [-73,-69].map(x => [x, 5.3, z, 1.1, .5, 1.1]), false);
    instances(lampGeo, white, [-65,-61].map(x => [x, 5.3, z, 1.1, .5, 1.1]), false);
  }
  // Compact glass terminal, finger piers, rooftop equipment and landside parking.
  box(815, 4.6, -270, 190, 24, 660, glass, true);
  box(810, 28.6, -270, 210, 3, 680, steel, true);
  box(1000, 4.6, -290, 160, 12, 500, concrete, true);
  for (let z = -530; z <= 90; z += 105) {
    box(660, 4.6, z, 120, 10, 25, glass, true);
    box(604, 4.6, z, 17, 7, 34, steel, true);
  }
  for (let z = -530; z <= 0; z += 110) box(813, 31.6, z, 54, 3, 28, dark, true);
  flat(1130, -250, 170, 800, asphalt, 4.81);
  const parking = [], cars = [];
  for (let z = -600; z < 150; z += 13) {
    parking.push([1140, 4.92, z, 135, .01, .2]);
    for (const x of [1085, 1115, 1160, 1190]) if (rng() > .25) cars.push([x, 5.4, z + 5, 2, 1.6, 4.7]);
  }
  instances(boxGeo, white, parking, false); const parkedCars = instances(boxGeo, mat('#607789', .4, .4), cars); detailGroups.push(parkedCars);
  box(790, 4.6, 850, 120, 13, 95, concrete, true);
  box(960, 4.6, 1060, 180, 19, 115, concrete, true);
  box(945, 23.6, 1060, 190, 2, 125, steel, true);
  box(900, 4.6, 620, 17, 52, 17, concrete, true);
  box(900, 56.6, 620, 35, 11, 35, glass, true);
  box(900, 67.6, 620, 40, 2, 40, dark, true);
  cylinderBetween(new THREE.Vector3(900, 70, 620), new THREE.Vector3(900, 82, 620), .6, steel);
  const towerBeacon = instances(lampGeo, redLight, [[900, 83, 620, 1.1, 1.1, 1.1]], false); beaconGroups.push(towerBeacon);
  // Floodlight masts use emissive heads rather than dozens of shadow-casting lights.
  const masts = [], heads = [];
  for (const z of [-770, -350, 150, 480]) { masts.push([420, 15, z, .8, 21, .8]); heads.push([420, 26, z, 8, 1, 2]); collision.push({type:'box',x:420,z,lo:4.6,hi:27,w:1,d:1}); }
  instances(boxGeo, steel, masts); instances(boxGeo, warmLight, heads, false);
  // Airport perimeter seawall, shoreline revetments, breakwater and approach-safe buoys.
  const walls = [];
  for (const x of [-750, 1310]) walls.push([x, 2, 0, 8, 4, 2350]);
  instances(boxGeo, concrete, walls);
  const buoys = [];
  for (let z = -5000; z < 6000; z += 950) buoys.push([2050, 2, z, 2.5, 4, 2.5]);
  instances(lampGeo, redLight, buoys, false);

  // Hong Kong-inspired vertical harbor: geometric facade grids, lit rooms and podiums.
  function facadeTexture() {
    const size = 128, data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const col = Math.floor(x / 8), row = Math.floor(y / 8);
      const pane = x % 8 > 1 && x % 8 < 7 && y % 8 > 1 && y % 8 < 6;
      const lit = hash(col + 94, row + 37) > .43;
      const i = (y * size + x) * 4;
      data[i] = pane ? (lit ? 202 : 98) : 123; data[i+1] = pane ? (lit ? 194 : 133) : 137; data[i+2] = pane ? (lit ? 178 : 158) : 139; data[i+3] = pane && lit ? 255 : 0;
    }
    const t = new THREE.DataTexture(data, size, size); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true; t.colorSpace = THREE.SRGBColorSpace; return t;
  }
  const facade = facadeTexture();
  const buildingMats = ['#849faa','#657e8d','#84938f','#566d7c','#afa99b'].map(c => {
    const m = mat(c, .42, .38); m.map = facade; m.emissiveMap = facade; m.emissive = new THREE.Color('#ffe1a6'); m.emissiveIntensity = .15; nightMaterials.push(m);
    // UVs repeat according to instance size: windows remain metre-scale on every tower.
    m.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
#ifdef USE_INSTANCING
 vec3 bs=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
 vec2 rep=vec2(abs(normal.z)>.5?bs.x:bs.z,bs.y)/64.;
 #ifdef USE_MAP
 vMapUv=uv*rep;
 #endif
 #ifdef USE_EMISSIVEMAP
 vEmissiveMapUv=uv*rep;
 #endif
#endif`);
    };
    m.customProgramCacheKey = () => 'strata-facade-v1'; return m;
  });
  const towers = buildingMats.map(() => []), podiums = [], roofs = [], roofBeacons = [];
  const roads = [];
  for (let z = -10500; z <= -1800; z += 370) roads.push([-5000, surfaceHeight(-5000, z) + .18, z, 4700, .1, 23]);
  for (let x = -7350; x <= -2800; x += 350) roads.push([x, surfaceHeight(x, -5100) + .20, -5100, 23, .1, 7500]);
  // Roads are split into terrain-conforming segments, not floating across hills.
  const roadParts = [];
  for (const [x,,z,w,,d] of roads) {
    const count = Math.ceil(Math.max(w,d) / 100);
    for(let i=0;i<count;i++) {
      const px = w>d ? x-w/2+(i+.5)*w/count : x;
      const pz = d>w ? z-d/2+(i+.5)*d/count : z;
      const h = surfaceHeight(px,pz);
      if(h>5 && h<75) roadParts.push([px,h+.18,pz,w>d?w/count:23,.15,d>w?d/count:23]);
    }
  }
  instances(boxGeo, mat('#42494a'), roadParts, false);
  let buildingCount = 0;
  for (let iz = 0; iz < 29; iz++) for (let ix = 0; ix < 19; ix++) {
    const x = -7550 + ix * 263 + rand(-45,45), z = -11350 + iz * 300 + rand(-48,48);
    const base = surfaceHeight(x,z);
    if(base<7 || base>115 || (Math.abs(x+5300)<170 && z>-7100 && z<-3700)) continue;
    const center = Math.exp(-((x+4300)**2/3500000+(z+4700)**2/7000000));
    const w = rand(42,98), d = rand(38,100), h = rand(35,125) + center * rand(40,215);
    towers[Math.floor(rand(0,towers.length))].push([x,base+h/2,z,w,h,d]);
    podiums.push([x,base+6,z,w+13,12,d+13]); roofs.push([x,base+h+1,z,w*.82,2,d*.82]);
    collision.push({type:'box',x,z,lo:base,hi:base+h+3,w:(w+13)/2,d:(d+13)/2});
    if(h>180) roofBeacons.push([x,base+h+4,z,1.5,1.5,1.5]);
    buildingCount++;
  }
  const cityMeshes = towers.map((t,i)=>instances(boxGeo,buildingMats[i],t));
  instances(boxGeo, concrete, podiums); const rooftopMesh = instances(boxGeo, steel, roofs); detailGroups.push(rooftopMesh);
  const cityBeaconMesh=instances(lampGeo, redLight, roofBeacons, false); beaconGroups.push(cityBeaconMesh);
  // Signature skyline: Harbor Needle (484m), triangular twin-spear financial tower.
  const needleX=-3550, needleZ=-4650, needleBase=surfaceHeight(needleX,needleZ);
  box(needleX,needleBase,needleZ,105,400,115,buildingMats[0],true);
  box(needleX,needleBase+400,needleZ,82,57,89,buildingMats[3],true);
  box(needleX,needleBase+457,needleZ,56,27,62,steel,true);
  instances(lampGeo,blueLight,[[needleX,needleBase+455,needleZ,45,.8,49]],false);
  const finX=-4750, finZ=-3600, finBase=surfaceHeight(finX,finZ);
  box(finX,finBase,finZ,78,315,78,buildingMats[3],true);
  box(finX-22,finBase+315,finZ,20,43,24,glass,true); box(finX+22,finBase+315,finZ,20,64,24,glass,true);
  for(const x of [finX-22,finX+22]) cylinderBetween(new THREE.Vector3(x,finBase+355,finZ),new THREE.Vector3(x,finBase+396,finZ),.9,steel);
  // External diagonal bracing evokes the city's faceted steel-and-glass landmarks.
  for(let i=0;i<4;i++) for(const front of [-1,1]) cylinderBetween(new THREE.Vector3(finX-39,finBase+i*75,finZ+front*40),new THREE.Vector3(finX+39,finBase+(i+1)*75,finZ+front*40),1.3,steel);
  // Waterfront promenade, cruise quay and container port on the sheltered eastern face.
  const quayX=-2550, quayZ=-5600;
  box(quayX,0,quayZ,165,9,1550,concrete,true);
  box(-2290,0,-5000,420,8,75,concrete,true);
  const containers=[];
  for(let r=0;r<6;r++) for(let c=0;c<16;c++) containers.push([-3100+r*23,12,-8200+c*18,13,6,6]);
  const containerMesh=instances(boxGeo,mat('#bb6346'),containers);detailGroups.push(containerMesh);
  for(const z of [-8050,-8350,-8650]) {
    box(-2700,8,z,11,75,11,red,true); box(-2670,70,z,145,7,8,red,true);
    cylinderBetween(new THREE.Vector3(-2700,80,z),new THREE.Vector3(-2600,70,z),.8,steel);
  }
  // Trees are instanced; coastal groves, forested Peak and eastern slopes.
  const trunks=[],crowns=[];
  for(let i=0;i<3600;i++) {
    const eastern=i>2700, x=eastern?rand(6100,14300):rand(-10300,-6200), z=eastern?rand(-16700,-3000):rand(-12200,-2300);
    const h=surfaceHeight(x,z); if(h<18||h>800)continue;
    const size=rand(7,18); trunks.push([x,h+size*.27,z,size*.08,size*.55,size*.08]); crowns.push([x,h+size*.75,z,size*.42,size*.72,size*.42]);
  }
  const treeTrunks=instances(new THREE.CylinderGeometry(1,1,1,5),mat('#635744'),trunks,false);
  const treeCrowns=instances(new THREE.IcosahedronGeometry(1,0),mat('#294834'),crowns,false); detailGroups.push(treeTrunks,treeCrowns);

  // Pearl Gate suspension bridge runs east-west, FAR WEST of the runway approach.
  // Span x=-9500..-2850, z=-11600, deck at 82m. Main towers reach 252m.
  const bridgeZ=-11600, bx0=-9500, bx1=-2850, deckY=82;
  box((bx0+bx1)/2,deckY,bridgeZ,bx1-bx0,9,32,dark,true);
  box((bx0+bx1)/2,deckY+9,bridgeZ-17,bx1-bx0,2,1.2,steel,true);
  box((bx0+bx1)/2,deckY+9,bridgeZ+17,bx1-bx0,2,1.2,steel,true);
  const towerXs=[-7700,-4550];
  for(const x of towerXs) {
    for(const dz of [-23,23]) box(x,0,bridgeZ+dz,17,252,17,concrete,true);
    for(const y of [100,225,245]) box(x,y,bridgeZ,22,10,64,concrete,true);
    instances(lampGeo,redLight,[[x,254,bridgeZ-23,1.8,1.8,1.8],[x,254,bridgeZ+23,1.8,1.8,1.8]],false);
  }
  const cableSegments=[],hangers=[];
  const spans=[[bx0,towerXs[0],97,248],[towerXs[0],towerXs[1],248,248],[towerXs[1],bx1,248,97]];
  for(const [a,b,ya,yb] of spans) for(const dz of [-20,20]) {
    const curve=[];
    for(let i=0;i<=54;i++) {
      const t=i/54, x=mix(a,b,t), sag=(a===towerXs[0]?128:50)*4*t*(1-t), y=mix(ya,yb,t)-sag;
      curve.push(new THREE.Vector3(x,y,bridgeZ+dz));
      if(i%2===0) { hangers.push([x,(y+deckY+9)/2,bridgeZ+dz,.65,y-deckY-9,.65]); collision.push({type:'box',x,z:bridgeZ+dz,lo:deckY+9,hi:y,w:.9,d:.9}); }
    }
    const geo=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curve),75,1.6,5,false);
    const mesh=new THREE.Mesh(geo,steel);root.add(mesh);cableSegments.push(mesh);
    for(let i=0;i<curve.length-1;i++) collision.push({type:'segment',a:curve[i],b:curve[i+1],r:2});
  }
  instances(boxGeo,steel,hangers);detailGroups.push(...cableSegments);
  const bridgeLamps=[];
  for(let x=bx0;x<bx1;x+=95) for(const dz of [-15,15])bridgeLamps.push([x,deckY+12,bridgeZ+dz,1,1,1]);
  instances(lampGeo,warmLight,bridgeLamps,false);
  // Two bridge-anchoring islets keep the towers visibly grounded.
  for(const x of towerXs)box(x,-1,bridgeZ,100,9,115,concrete,true);

  // Procedural ferries and freighters animate in safe water channels.
  const vessels=[];
  function vessel(x,z,length,width,kind) {
    const group=new THREE.Group();root.add(group);
    const hull=new THREE.Mesh(new THREE.BoxGeometry(width,kind==='ferry'?5:11,length),kind==='ferry'?white:dark);hull.position.y=kind==='ferry'?3:6;group.add(hull);
    const cabin=new THREE.Mesh(new THREE.BoxGeometry(width*.72,kind==='ferry'?6:18,length*(kind==='ferry'?.55:.18)),glass);cabin.position.set(0,kind==='ferry'?8:20,kind==='ferry'?0:length*.29);group.add(cabin);
    const roof=new THREE.Mesh(new THREE.BoxGeometry(width*.8,1,length*.58),white);roof.position.set(0,12,0);if(kind==='ferry')group.add(roof);
    if(kind!=='ferry')for(let i=0;i<7;i++){const c=new THREE.Mesh(new THREE.BoxGeometry(width*.75,10,length*.08),i%2?red:concrete);c.position.set(0,15,-length*.3+i*length*.075);group.add(c);}
    group.position.set(x,0,z);group.rotation.y=kind==='ferry'?.15:-.4;
    const wakeGeo=new THREE.PlaneGeometry(width*3,length*1.7);
    const wakeMat=new THREE.MeshBasicMaterial({color:'#aecacb',transparent:true,opacity:.15,depthWrite:false,side:THREE.DoubleSide});
    const wake=new THREE.Mesh(wakeGeo,wakeMat);wake.rotation.x=-Math.PI/2;wake.position.set(0,.12,length*.8);group.add(wake);
    vessels.push({group,x,z,speed:kind==='ferry'?10:3,length,width});
  }
  vessel(-1550,-4200,42,11,'ferry');vessel(-1800,-7300,55,13,'ferry');vessel(3500,-9600,235,37,'freighter');vessel(-11800,-10500,190,30,'freighter');

  // Infinite-looking water. World-space wave normals + sun/moon reflection path.
  const atmosphere = {
    top:{value:new THREE.Color()}, horizon:{value:new THREE.Color()}, sun:{value:new THREE.Vector3()}, sunColor:{value:new THREE.Color()},
    sunPower:{value:1}, night:{value:0}, time:{value:0}, eye:{value:new THREE.Vector3(1250,430,3200)}, cloudSteps:{value:12}, cloudCover:{value:.49},
    fogColor:{value:new THREE.Color()}, waterTint:{value:new THREE.Color()}
  };
  const waterMat=new THREE.ShaderMaterial({ uniforms:atmosphere, vertexShader:`varying vec3 wp;void main(){wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`precision highp float;varying vec3 wp;uniform vec3 eye,sun,sunColor,top,horizon,fogColor,waterTint;uniform float time,sunPower,night;${noiseGLSL}
void main(){
 float dist=length(eye-wp);vec2 p=wp.xz;float bend=n3(vec3(p*.00085,.13));p+=vec2(139.,-91.)*bend;
 float a=sin(dot(p,vec2(.031,.014))+time*1.3),b=sin(dot(p,vec2(-.017,.045))-time*1.7),c=sin(dot(p,vec2(.095,.077))+time*2.1);
 float fine=n3(vec3(p*.035,time*.08));float atten=1./(1.+dist*.00028);
 vec3 n=normalize(vec3((a*.049+b*.042+c*.021+(fine-.5)*.13)*atten,1.,(a*.04-b*.055+c*.023)*atten));
 vec3 v=normalize(eye-wp),r=reflect(-v,n);float fres=.025+.975*pow(1.-max(dot(v,n),0.),4.);
 vec3 reflected=mix(horizon,top,pow(max(r.y,0.),.65));
 float glitter=pow(max(dot(normalize(sun+v),n),0.),160.)*sunPower;
 float broad=pow(max(dot(r,sun),0.),28.)*sunPower*.18;
 vec3 color=mix(waterTint,reflected,fres*.58)+sunColor*(glitter*.88+broad*.72);
 float wave=.5+.5*sin(p.x*.14+p.y*.11+fine*8.+time*1.2);color+=vec3(.003,.005,.006)*wave*atten*(1.-night*.85);
 float distanceToEye=length(eye-wp);color=mix(color,fogColor,1.-exp(-distanceToEye*.000025));
 gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}` });
  const water=new THREE.Mesh(new THREE.PlaneGeometry(240000,240000),waterMat);water.rotation.x=-Math.PI/2;water.position.y=.02;water.name='procedural tidal sea';water.renderOrder=-5;root.add(water);

  // Atmospheric sky, with an independent real world-space cloud volume below.
  const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,depthTest:false,fog:false,uniforms:atmosphere,
    // Sky is a background, not distant geometry: keep it inside any camera far plane.
    vertexShader:`varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w;}`,
    fragmentShader:`precision highp float;varying vec3 ray;uniform vec3 top,horizon,sun,sunColor,eye,fogColor;uniform float sunPower,night,time,cloudCover;uniform int cloudSteps;${noiseGLSL}
void main(){vec3 rd=normalize(ray);float elevation=max(rd.y,0.);vec3 color=mix(horizon,top,pow(elevation,.48));
 float sd=dot(rd,sun);
 // Single-scattering approximation: wavelength-dependent extinction, Rayleigh and Henyey-Greenstein Mie phase functions.
 float airMass=1./(max(elevation,.015)+.18);vec3 betaR=vec3(.023,.055,.115);vec3 tr=exp(-betaR*airMass);float phaseR=.0596831*(1.+sd*sd);float g=.76;float phaseM=(1.-g*g)/max(.04,pow(1.+g*g-2.*g*sd,1.5))*.0795775;
 color=color*mix(vec3(1.),tr,.15*(1.-night))+(vec3(1.)-tr)*(phaseR*.8+sunColor*phaseM*.2)*(1.-night);
 color+=sunColor*(pow(max(sd,0.),420.)*.6+pow(max(sd,0.),12.)*.11)*sunPower;
 float disk=smoothstep(cos(.0065),cos(.0045),sd);color+=sunColor*disk*(night>.5?1.2:4.);
 if(night>.05){vec3 cell=floor(rd*1100.);float star=hash31(cell);float point=pow(max(0.,1.-length(fract(rd*1100.)-.5)*2.),10.);float twinkle=.72+.28*sin(time*.8+star*70.);color+=vec3(.66,.77,1.)*step(.9982,star)*point*twinkle*night*1.8*smoothstep(-.03,.12,rd.y);float milky=pow(max(0.,1.-abs(rd.x*.72+rd.y*.31+rd.z*.64)),22.);color+=vec3(.027,.030,.055)*milky*night*fb(rd*70.);}
 color=mix(fogColor,color,smoothstep(-.13,.025,rd.y));gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}` });
  const sky=new THREE.Mesh(new THREE.SphereGeometry(95000,32,20),skyMat);sky.renderOrder=-100;sky.frustumCulled=false;root.add(sky);

  // One volume draw, not stacks of billboard clouds. Density, erosion and light
  // attenuation sample separate depths. Entry-face depth testing approximates
  // terrain occlusion without requiring the host app to install a postprocess.
  const vn=64,vox=new Uint8Array(vn*vn*vn);for(let j=0;j<vox.length;j++)vox[j]=Math.floor(rng()*256);
  const vtex=new THREE.Data3DTexture(vox,vn,vn,vn);vtex.format=THREE.RedFormat;vtex.type=THREE.UnsignedByteType;vtex.wrapS=vtex.wrapT=vtex.wrapR=THREE.RepeatWrapping;vtex.minFilter=vtex.magFilter=THREE.LinearFilter;vtex.unpackAlignment=1;vtex.needsUpdate=true;atmosphere.vnoise={value:vtex};
  const cloudMat=new THREE.ShaderMaterial({uniforms:atmosphere,transparent:true,depthWrite:false,depthTest:true,side:THREE.DoubleSide,fog:false,
    vertexShader:`varying vec3 wp;void main(){wp=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);}`,
    fragmentShader:`precision highp float;varying vec3 wp;uniform vec3 eye,sun,sunColor,fogColor;uniform float night,time,cloudCover;uniform int cloudSteps;${noiseGLSL}
uniform highp sampler3D vnoise;float nv(vec3 q){return texture(vnoise,q/64.).r;}float density(vec3 p){vec3 q=vec3(p.x*.00065,p.y*.0014,p.z*.00065)+vec3(time*.002,0.,time*.0007);float shape=.57*nv(q)+.28*nv(q*2.03)+.15*nv(q*4.11);float detail=nv(p*.0031);float height=smoothstep(1250.,1450.,p.y)*(1.-smoothstep(1880.,2250.,p.y));return smoothstep(cloudCover,cloudCover+.20,shape-detail*.07)*height;}
void main(){bool inside=eye.y>1250.&&eye.y<2250.;if(inside==gl_FrontFacing)discard;
 vec3 rd=normalize(wp-eye);float ry=abs(rd.y)<.0001?(rd.y<0.?-.0001:.0001):rd.y;
 float lo=(1250.-eye.y)/ry,hi=(2250.-eye.y)/ry;float enter=max(0.,min(lo,hi)),exit=min(max(lo,hi),enter+16000.);if(exit<=enter)discard;
 float stepLen=(exit-enter)/float(cloudSteps),trans=1.;vec3 cloud=vec3(0.);
 for(int i=0;i<18;i++){if(i>=cloudSteps)break;float t=enter+(float(i)+.5)*stepLen;vec3 p=eye+rd*t;float den=density(p);float extinction=1.-exp(-den*stepLen*.0019);float shade=density(p+sun*280.);float illumination=.48+.52*exp(-shade*2.);vec3 cc=mix(vec3(.68,.74,.79),sunColor*.75+vec3(.25),.55)*illumination;cc=mix(cc,vec3(.045,.063,.10),night*.90);cc=mix(cc,fogColor,1.-exp(-t*.000022));cloud+=trans*extinction*cc;trans*=1.-extinction;if(trans<.025)break;}
 float alpha=1.-trans;if(alpha<.003)discard;gl_FragColor=vec4(cloud/max(alpha,.001),alpha);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`});cloudMat.forceSinglePass=true;
  const clouds=new THREE.Mesh(new THREE.BoxGeometry(120000,1000,120000),cloudMat);clouds.position.y=1750;clouds.renderOrder=10;clouds.name='raymarched 3D cloud volume';clouds.frustumCulled=false;root.add(clouds);

  const hemi=new THREE.HemisphereLight('#b1d4ef','#46533e',1.7);root.add(hemi);
  const sunLight=new THREE.DirectionalLight('#fff3d9',3);sunLight.castShadow=true;
  sunLight.shadow.mapSize.set(2048,2048);sunLight.shadow.camera.left=-1800;sunLight.shadow.camera.right=1800;sunLight.shadow.camera.top=1800;sunLight.shadow.camera.bottom=-1800;sunLight.shadow.camera.near=1;sunLight.shadow.camera.far=8500;
  sunLight.shadow.bias=-.00015;sunLight.shadow.normalBias=1.5;sunLight.shadow.radius=2.5;root.add(sunLight,sunLight.target);
  scene.fog=new THREE.FogExp2('#9fbfcf',.000032);
  if(renderer){renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMappingExposure=1;}
  const presets={
    day:{top:'#2d6dba',horizon:'#b9d5df',fog:'#a9c8d5',sun:[-.38,.78,-.50],sunColor:'#fff3db',power:1,night:0,ambient:1.5,direct:3.0,tint:'#123e4b',exposure:1,cover:.48},
    sunset:{top:'#304777',horizon:'#eebf9c',fog:'#a2a6ae',sun:[.75,.24,.63],sunColor:'#ffd5a7',power:1,night:.06,ambient:1.45,direct:2.1,tint:'#215369',exposure:1.08,cover:.51},
    night:{top:'#030916',horizon:'#172944',fog:'#122035',sun:[.32,.66,-.68],sunColor:'#b2d6ff',power:.14,night:1,ambient:.42,direct:.34,tint:'#071521',exposure:1.22,cover:.56}
  };
  let presetId='day',qualityId='auto',resolvedQuality='high';
  let qualityClock=0,frameMean=1/60,frames=0;
  const lightBase=new Map(nightMaterials.map(m=>[m,m.emissiveIntensity]));
  function setTime(id) {
    if(!presets[id])return false;
    presetId=id;const p=presets[id];
    atmosphere.top.value.set(p.top);atmosphere.horizon.value.set(p.horizon);atmosphere.fogColor.value.set(p.fog);atmosphere.waterTint.value.set(p.tint);
    atmosphere.sun.value.set(...p.sun).normalize();atmosphere.sunColor.value.set(p.sunColor);atmosphere.sunPower.value=p.power;atmosphere.night.value=p.night;atmosphere.cloudCover.value=p.cover;
    hemi.color.set(id==='sunset'?'#d3deef':p.horizon);hemi.groundColor.set(id==='night'?'#121822':'#565a47');hemi.intensity=p.ambient;
    sunLight.color.set(p.sunColor);sunLight.intensity=p.direct;scene.fog.color.set(p.fog);scene.fog.density=id==='night'?.000036:.000027;
    for(const m of nightMaterials){const base=lightBase.get(m);m.emissiveIntensity=buildingMats.includes(m)?mix(.06,1.05,p.night):base*mix(.35,1.4,p.night);}
    if(renderer)renderer.toneMappingExposure=p.exposure;
    return true;
  }
  function applyQuality(id) {
    if(resolvedQuality===id&&frames>0)return;
    resolvedQuality=id;const high=id==='high',low=id==='low';
    atmosphere.cloudSteps.value=high?18:low?6:11;
    detailGroups.forEach(g=>g.visible=!low);
    // Never hide collision-relevant architecture when reducing quality.
    cableSegments.forEach(g=>g.visible=true);
    if(renderer){
      renderer.shadowMap.enabled=!low;
      const size=high?2048:1024;
      if(sunLight.shadow.mapSize.x!==size){sunLight.shadow.mapSize.set(size,size);if(sunLight.shadow.map){sunLight.shadow.map.dispose();sunLight.shadow.map=null;}if(sunLight.shadow.mapPass){sunLight.shadow.mapPass.dispose();sunLight.shadow.mapPass=null;}}
      renderer.shadowMap.needsUpdate=true;
    }
  }
  function setQuality(id) {
    if(!['auto','high','medium','low'].includes(id))return false;
    qualityId=id;qualityClock=0;
    if(id==='auto'){
      const mobile=typeof navigator!=='undefined'&&/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
      applyQuality(mobile?'medium':'high');
    }else applyQuality(id);
    return true;
  }
  // Spatial bins keep several hundred architecture collisions cheap per frame.
  const bins=new Map(),binSize=450;
  function addBin(key,item){if(!bins.has(key))bins.set(key,[]);bins.get(key).push(item);}
  for(const c of collision){
    let xmin,xmax,zmin,zmax;
    if(c.type==='box'){xmin=c.x-c.w;xmax=c.x+c.w;zmin=c.z-c.d;zmax=c.z+c.d;}
    else{xmin=Math.min(c.a.x,c.b.x)-c.r;xmax=Math.max(c.a.x,c.b.x)+c.r;zmin=Math.min(c.a.z,c.b.z)-c.r;zmax=Math.max(c.a.z,c.b.z)+c.r;}
    for(let x=Math.floor(xmin/binSize);x<=Math.floor(xmax/binSize);x++)for(let z=Math.floor(zmin/binSize);z<=Math.floor(zmax/binSize);z++)addBin(`${x},${z}`,c);
  }
  const point=new THREE.Vector3(),ab=new THREE.Vector3(),ap=new THREE.Vector3();
  function hazards(x,y,z){
    if(!Number.isFinite(x+y+z))return false;
    const items=bins.get(`${Math.floor(x/binSize)},${Math.floor(z/binSize)}`);
    if(items)for(const c of items){
      if(c.type==='box'){if(Math.abs(x-c.x)<=c.w&&Math.abs(z-c.z)<=c.d&&y>=c.lo&&y<=c.hi)return true;}
      else{point.set(x,y,z);ab.subVectors(c.b,c.a);ap.subVectors(point,c.a);const t=clamp(ap.dot(ab)/ab.lengthSq(),0,1);ap.copy(c.a).addScaledVector(ab,t);if(ap.distanceToSquared(point)<=c.r*c.r)return true;}
    }
    for(const v of vessels){const dx=x-v.group.position.x,dz=z-v.group.position.z,c=Math.cos(v.group.rotation.y),s=Math.sin(v.group.rotation.y),lx=c*dx-s*dz,lz=s*dx+c*dz;if(Math.abs(lx)<v.width/2&&Math.abs(lz)<v.length/2&&y>=0&&y<30)return true;}
    return false;
  }
  function terrainHeight(x,z){
    if(!Number.isFinite(x+z))return 0;
    // Operational pavement is included: runway queries return EXACTLY 5 metres.
    if(Math.abs(x)<=30&&Math.abs(z)<=1500)return 5;
    if(Math.abs(x)<=42&&Math.abs(z)<=1550)return 4.90;
    if(Math.abs(x-170)<=13&&Math.abs(z)<=1575)return 4.94;
    if(Math.abs(x-485)<=282.5&&Math.abs(z+250)<=630)return 4.91;
    if(Math.abs(x-1130)<=85&&Math.abs(z+250)<=400)return 4.81;
    for(const cz of [-1370,-760,100,820,1370])if(Math.abs(x-92)<=90&&Math.abs(z-cz)<=12)return 4.96;
    return surfaceHeight(x,z);
  }
  function update(dt,position,timeSec){
    dt=clamp(Number.isFinite(dt)?dt:0,0,.2);
    const t=Number.isFinite(timeSec)?timeSec:atmosphere.time.value+dt;atmosphere.time.value=t;
    const p=position||atmosphere.eye.value;
    if(Number.isFinite(p.x+p.y+p.z))atmosphere.eye.value.copy(p);
    sky.position.copy(atmosphere.eye.value);
    clouds.position.x=p.x;clouds.position.z=p.z;
    water.position.x=Math.round(p.x/10000)*10000;water.position.z=Math.round(p.z/10000)*10000;
    // Shadow volume tracks pilot horizontally and vertically, quantized to texels.
    const texel=3600/sunLight.shadow.mapSize.x;
    const target=new THREE.Vector3(Math.round(p.x/texel)*texel,Math.max(0,p.y-200),Math.round(p.z/texel)*texel);
    sunLight.target.position.copy(target);sunLight.position.copy(target).addScaledVector(atmosphere.sun.value,5500);sunLight.target.updateMatrixWorld();
    for(const v of vessels){v.group.position.x=v.x+Math.sin(t*v.speed/6000)*300;v.group.position.z=v.z+Math.sin(t*v.speed/8000)*550;v.group.position.y=Math.sin(t*.7+v.x)*.3;v.group.rotation.z=Math.sin(t*.4+v.z)*.009;}
    for(let i=0;i<beaconGroups.length;i++)beaconGroups[i].visible=Math.sin(t*TAU*.7+i*1.4)>.15;
    if(dt>0){frameMean=mix(frameMean,dt,.025);qualityClock+=dt;frames++;}
    if(qualityId==='auto'&&qualityClock>8&&frames>100){qualityClock=0;if(frameMean>.034&&resolvedQuality!=='low')applyQuality(resolvedQuality==='high'?'medium':'low');else if(frameMean<.019&&resolvedQuality==='low')applyQuality('medium');else if(frameMean<.014&&resolvedQuality==='medium')applyQuality('high');}
  }
  setTime('day');setQuality('auto');update(0,new THREE.Vector3(1250,430,3200),0);
  return {update,setTime,setQuality,terrainHeight,runway,hazards,
    // Optional introspection is useful for HUD/help without coupling to the renderer.
    landmarks:{airport:[0,5,0],harborNeedle:[needleX,needleBase+484,needleZ],financialTower:[finX,finBase+396,finZ],victoriaPeak:[-8600,surfaceHeight(-8600,-8800),-8800],pearlGateBridge:[-6125,82,bridgeZ],snowCrown:[-3000,surfaceHeight(-3000,-34000),-34000]},
    get quality(){return resolvedQuality;},get timeOfDay(){return presetId;},group:root,
    dispose(){
      scene.remove(root);const geometries=new Set(),materials=new Set(),textures=new Set();
      root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material){for(const m of Array.isArray(o.material)?o.material:[o.material]){materials.add(m);for(const key of ['map','emissiveMap','normalMap','roughnessMap'])if(m[key])textures.add(m[key]);}}});
      geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());vtex.dispose();sunLight.shadow.dispose();
    }
  };
}
