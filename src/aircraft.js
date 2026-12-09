import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildFlagAircraft, FLAG_FLEET } from './flag-fleet.js';

/** Metres, CG origin; right +X, up +Y, nose -Z. groundHeight is CG height
 * above a flat runway with gear down. update accepts normalized controls.
 * Models are visual civil/non-combat aircraft, with no weapons or stores.
 */
const TAU = Math.PI * 2;
const clamp = (v, a = 0, b = 1) => THREE.MathUtils.clamp(Number.isFinite(v) ? v : 0, a, b);
const mat = (color, roughness = .44, metalness = .12, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
const palette = {
  cream: mat('#efe9d9', .4, .08), white: mat('#f4f5f0', .34, .14), burgundy: mat('#6c192d', .32, .17),
  red: mat('#bc3436', .38, .12), teal: mat('#087b81', .32, .2), navy: mat('#153743', .4, .1),
  gray: mat('#929ca4', .48, .38), lightGray: mat('#b9c2c9', .44, .35), darkGray: mat('#65717a', .5, .34),
  edge: mat('#3e4a52', .56, .24), black: mat('#131c22', .68, .05), rubber: mat('#181c20', .88, 0),
  silver: mat('#c2c9ce', .27, .74), glass: mat('#274d65', .16, .55, { transparent: true, opacity: .86 }),
  goldGlass: mat('#867d4a', .16, .64, { transparent: true, opacity: .86 }),
  cabin: mat('#17212c', .8, .02), seat: mat('#343b43', .9, .02),
};

function mesh(parent, geometry, material, position = [0, 0, 0], rotation = [0, 0, 0]) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(...position); m.rotation.set(...rotation); m.castShadow = true; m.receiveShadow = true;
  parent.add(m); return m;
}
function box(p, size, material, pos, rot) { return mesh(p, new THREE.BoxGeometry(...size), material, pos, rot); }
function sphere(p, size, material, pos, segments = 20) {
  const m = mesh(p, new THREE.SphereGeometry(1, segments, 12), material, pos); m.scale.set(...size); return m;
}
function tube(p, a, b, radius, material, r2 = radius, segments = 10) {
  const av = new THREE.Vector3(...a), bv = new THREE.Vector3(...b), d = bv.clone().sub(av);
  const m = mesh(p, new THREE.CylinderGeometry(r2, radius, d.length(), segments), material);
  m.position.copy(av.add(bv).multiplyScalar(.5)); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); return m;
}
function torus(p, radius, width, material, pos, rotation = [0, 0, 0]) {
  return mesh(p, new THREE.TorusGeometry(radius, width, 8, 40), material, pos, rotation);
}
function dynamic(p, pos = [0, 0, 0]) {
  const g = new THREE.Group(); g.position.set(...pos); g.userData.dynamic = true; p.add(g); return g;
}
// Ring loft: [z, half-width, half-height, vertical center]. Includes caps.
function loft(p, rings, material, segments = 40) {
  const v = [], ix = [];
  for (const [z, w, h, y] of rings) for (let j = 0; j < segments; j++) {
    const a = TAU * j / segments; v.push(Math.cos(a) * w, y + Math.sin(a) * h, z);
  }
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < segments; j++) {
    const a = i * segments + j, b = i * segments + (j + 1) % segments, c = b + segments, d = a + segments;
    ix.push(a, b, d, b, c, d);
  }
  const first = v.length / 3; v.push(0, rings[0][3], rings[0][0]);
  const last = v.length / 3; v.push(0, rings.at(-1)[3], rings.at(-1)[0]);
  for (let j = 0; j < segments; j++) { ix.push(first, (j + 1) % segments, j); ix.push(last, (rings.length - 1) * segments + j, (rings.length - 1) * segments + (j + 1) % segments); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.computeVertexNormals();
  return mesh(p, g, material);
}
// Airfoil sections [x, leading-edge z, chord, y, thickness ratio]. Rounded
// leading edge, sharp trailing edge, slight camber; not a box-shaped wing.
function airfoil(p, sections, material, samples = 22) {
  const vertices = [], indices = [], ring = 2 * samples;
  for (const [x, z, chord, y, thick = .12] of sections) {
    for (let k = 0; k < ring; k++) {
      const upper = k < samples, t = upper ? k / (samples - 1) : 1 - (k - samples) / (samples - 1);
      const h = 5 * thick * chord * (.2969 * Math.sqrt(t) - .126 * t - .3516 * t * t + .2843 * t ** 3 - .1036 * t ** 4);
      const camber = .017 * chord * Math.sin(Math.PI * t);
      vertices.push(x, y + camber + (upper ? h : -h), z + t * chord);
    }
  }
  for (let i = 0; i < sections.length - 1; i++) for (let j = 0; j < ring; j++) {
    const a = i * ring + j, b = i * ring + (j + 1) % ring, c = b + ring, d = a + ring;
    indices.push(a, d, b, b, d, c);
  }
  for (let j = 1; j < ring - 1; j++) { indices.push(0, j, j + 1); const s = (sections.length - 1) * ring; indices.push(s, s + j + 1, s + j); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3)); g.setIndex(indices); g.computeVertexNormals();
  // Mirrored section order reverses winding; double-sided avoids view-dependent loss.
  material.side = THREE.DoubleSide; return mesh(p, g, material);
}
function panel(p, points, material, thickness = .018) {
  const normal = new THREE.Vector3().crossVectors(new THREE.Vector3(...points[1]).sub(new THREE.Vector3(...points[0])), new THREE.Vector3(...points[2]).sub(new THREE.Vector3(...points[0]))).normalize();
  const v = [], ix = [], n = points.length;
  for (const side of [-1, 1]) for (const pt of points) v.push(pt[0] + normal.x * thickness * side / 2, pt[1] + normal.y * thickness * side / 2, pt[2] + normal.z * thickness * side / 2);
  for (let i = 1; i < n - 1; i++) { ix.push(0, i + 1, i, n, n + i, n + i + 1); }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; ix.push(i, j, n + i, j, n + j, n + i); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(ix); g.computeVertexNormals(); return mesh(p, g, material);
}
function outline(p, points, radius = .012, material = palette.edge, closed = true) {
  for (let i = 0; i < points.length - (closed ? 0 : 1); i++) tube(p, points[i], points[(i + 1) % points.length], radius, material);
}
function wheel(p, x, y, z, radius, width) {
  const g = new THREE.Group(); g.position.set(x, y, z); p.add(g);
  g.userData.dynamic = true; g.name = 'wheel'; g.userData.wheelRadius = radius;
  const tire = mesh(g, new THREE.CylinderGeometry(radius, radius, width, 24, 1), palette.rubber, [0, 0, 0], [0, 0, Math.PI / 2]);
  for (const s of [-1, 1]) {
    mesh(g, new THREE.CylinderGeometry(radius * .49, radius * .49, .025, 20), palette.silver, [s * (width / 2 + .008), 0, 0], [0, 0, Math.PI / 2]);
    torus(g, radius * .76, .012, palette.black, [s * width / 2, 0, 0], [0, Math.PI / 2, 0]);
  }
  return tire;
}
function lamp(p, pos, color, size, lights) {
  const m = sphere(p, [size, size * .7, size], mat(color, .25, .1, { emissive: color, emissiveIntensity: 2.4 }), pos, 12);
  m.userData.dynamic = true; lights.push(m); return m;
}
function gearLeg(p, x, z, top, bottom, radius, tireR, dual = false) {
  const g = dynamic(p, [x, top, z]);
  tube(g, [0, 0, 0], [0, bottom - top + tireR, 0], radius, palette.silver);
  tube(g, [.07, -.12, .02], [.07, (bottom - top + tireR) * .67, .02], radius * .7, palette.white);
  tube(g, [0, -.2, .12], [.04, (bottom - top + tireR) * .75, .22], radius * .35, palette.edge);
  const wheels = dual ? [-tireR * .56, tireR * .56] : [0];
  for (const wx of wheels) wheel(g, wx, bottom - top + tireR, 0, tireR, tireR * .58);
  return g;
}
function mergeStatic(root) {
  root.updateMatrixWorld(true); const buckets = new Map(), removals = [];
  const inverse = root.matrixWorld.clone().invert();
  root.traverse(o => {
    if (!o.isMesh) return;
    for (let a = o; a && a !== root; a = a.parent) if (a.userData.dynamic) return;
    const geometry = o.geometry.clone().applyMatrix4(inverse.clone().multiply(o.matrixWorld));
    // Normalize indexed/non-indexed and remove UVs (all finishes procedural).
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (g !== geometry) geometry.dispose();
    for (const key of Object.keys(g.attributes)) if (!['position', 'normal'].includes(key)) g.deleteAttribute(key);
    if (!buckets.has(o.material)) buckets.set(o.material, []); buckets.get(o.material).push(g); removals.push(o);
  });
  for (const o of removals) { o.removeFromParent(); o.geometry.dispose(); }
  for (const [material, geometries] of buckets) {
    const merged = mergeGeometries(geometries, false); if (merged) mesh(root, merged, material);
    for (const g of geometries) g.dispose();
  }
}
function jet(p, x, y, z, radius, length, bodyMat, fanAnim) {
  const engine = new THREE.Group(); engine.position.set(x, y, z); p.add(engine);
  loft(engine, [[-length * .5, radius * .89, radius * .89, 0], [-length * .42, radius, radius, 0], [length * .21, radius * .87, radius * .87, 0], [length * .5, radius * .59, radius * .59, 0]], bodyMat, 40);
  torus(engine, radius * .89, radius * .065, palette.silver, [0, 0, -length * .5]);
  mesh(engine, new THREE.CircleGeometry(radius * .82, 40), palette.black, [0, 0, -length * .505], [0, Math.PI, 0]);
  const fan = dynamic(engine, [0, 0, -length * .515]);
  for (let i = 0; i < 22; i++) {
    const a = i * TAU / 22;
    const blade = panel(fan, [[radius * .17, 0, 0], [radius * .77, -.07 * radius, 0], [radius * .77, .07 * radius, -.055], [radius * .24, .12 * radius, -.045]], palette.darkGray, .016);
    blade.rotation.z = a;
  }
  sphere(fan, [radius * .21, radius * .21, radius * .28], palette.silver, [0, 0, -.04]); fanAnim.push(fan);
  torus(engine, radius * .57, radius * .037, palette.edge, [0, 0, length * .5]);
  mesh(engine, new THREE.CircleGeometry(radius * .51, 24), palette.black, [0, 0, length * .51]);
  // Bypass/thrust reverser seams and pylon fairing.
  for (const zz of [-length * .18, length * .18]) torus(engine, radius * (zz < 0 ? .965 : .885), .011, palette.edge, [0, 0, zz]);
  return engine;
}
const glyphs = {
  S: [[1, 1], [0, 1], [0, .55], [1, .45], [1, 0], [0, 0]],
  T: [[0, 1], [1, 1], [.5, 1], [.5, 0]], R: [[0, 0], [0, 1], [.85, 1], [1, .75], [.85, .52], [0, .52], [.55, .52], [1, 0]],
  A: [[0, 0], [.5, 1], [1, 0], [.76, .45], [.24, .45]],
};
function lettering(p, text, side, y, z, height, material) {
  let cursor = z;
  for (const c of text) { const pts = glyphs[c]; if (pts) for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k]; tube(p, [side, y + a[1] * height, cursor + a[0] * height * .65], [side, y + b[1] * height, cursor + b[0] * height * .65], height * .038, material, height * .038, 6);
  } cursor += height * .87; }
}

function cessna(root, animation, lights) {
  loft(root, [[-4.14, .035, .08, -.12], [-3.8, .34, .37, -.12], [-2.95, .51, .48, -.06], [-2.05, .56, .56, 0], [-1.2, .59, .69, .09], [-.1, .55, .62, .09], [1.2, .4, .42, .02], [2.6, .21, .24, .07], [3.65, .09, .17, .19], [4.14, .025, .09, .23]], palette.cream, 36);
  // Cowling seams and nose ventilation slots.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) box(root, [.018, .095, .10], palette.black, [side * .474, -.07, -3.11 + i * .16]);
    outline(root, [[side * .48, .21, -3.1], [side * .54, .27, -2.25], [side * .54, -.29, -2.25], [side * .48, -.26, -3.1]], .01, palette.burgundy);
    // Two side windows and a clearly modeled hinged door.
    const frontWindow = [[side * .573, .24, -1.95], [side * .49, .66, -1.52], [side * .56, .65, -.69], [side * .596, .22, -.67]];
    const rearWindow = [[side * .557, .25, -.57], [side * .53, .62, -.55], [side * .47, .52, .25], [side * .50, .24, .29]];
    for (const pts of [frontWindow, rearWindow]) { panel(root, pts, palette.glass); outline(root, pts, .023, palette.cream); }
    outline(root, [[side * .565, .21, -1.94], [side * .555, -.42, -1.9], [side * .554, -.45, -.62], [side * .596, .19, -.62]], .007, palette.burgundy);
    tube(root, [side * .6, .01, -.92], [side * .6, .01, -.70], .022, palette.silver);
    // Tapering burgundy cheatline, highlighted by a narrow scarlet accent.
    panel(root, [[side * .52, -.10, -2.67], [side * .591, -.03, -1.75], [side * .55, -.05, 0], [side * .22, .09, 2.64], [side * .21, -.025, 2.64], [side * .55, -.20, 0], [side * .588, -.19, -1.75]], palette.burgundy);
    outline(root, [[side * .526, -.085, -2.6], [side * .60, -.01, -1.65], [side * .555, -.025, 0], [side * .23, .105, 2.55]], .018, palette.red, false);
  }
  for (const side of [-1, 1]) {
    const windshield = [[0, .69, -1.59], [side * .47, .62, -1.58], [side * .54, .25, -2.12], [0, .32, -2.17]];
    panel(root, windshield, palette.glass); outline(root, windshield, .025, palette.cream);
  }
  box(root, [.97, .17, .14], palette.cabin, [0, .14, -1.91]);
  for (const side of [-1, 1]) {
    airfoil(root, [[side * .43, -1.65, 1.65, .77, .12], [side * 4.65, -1.63, 1.57, .90, .12], [side * 5.45, -1.43, 1.19, .95, .11]], palette.cream);
    airfoil(root, [[side * 5.43, -1.43, 1.19, .95, .11], [side * 5.5, -1.36, 1.07, .94, .1]], palette.burgundy);
    tube(root, [side * .50, -.40, -.70], [side * 3.57, .80, -.82], .037, palette.cream);
    tube(root, [side * .53, -.39, -.70], [side * 3.60, .79, -.35], .018, palette.silver);
    outline(root, [[side * .65, .812, -.43], [side * 2.85, .881, -.41]], .008, palette.edge, false);
    const flap = dynamic(root, [side * .63, .79, -.43]);
    airfoil(flap, [[0, 0, .44, 0, .065], [side * 2.20, .025, .42, .063, .065]], palette.cream); animation.flaps.push({ node: flap, sign: 1, max: .65 });
    const ail = dynamic(root, [side * 3.06, .865, -.34]);
    airfoil(ail, [[0, 0, .29, 0, .06], [side * 2.10, .08, .23, .058, .06]], palette.cream); animation.ailerons.push({ node: ail, side });
    lamp(root, [side * 5.5, .96, -1.24], side < 0 ? '#ff233f' : '#34ffae', .055, lights);
    airfoil(root, [[side * .10, 2.80, 1.18, .29, .09], [side * 1.7, 3.1, .76, .35, .08]], palette.cream);
    const elev = dynamic(root, [side * .13, .29, 3.62]); airfoil(elev, [[0, 0, .36, 0, .07], [side * 1.52, .15, .25, .06, .07]], palette.burgundy); animation.elevators.push(elev);
    // Fixed sprung main gear, sculpted wheel pants, and tread-visible wheels.
    tube(root, [side * .42, -.38, .25], [side * 1.03, -1.05, .43], .045, palette.silver);
    panel(root, [[side * .41, -.39, .1], [side * 1.02, -1.07, .26], [side * 1.04, -1.07, .56], [side * .43, -.39, .39]], palette.cream, .038);
    wheel(root, side * 1.04, -1.08, .43, .27, .19);
    sphere(root, [.18, .19, .48], palette.cream, [side * 1.04, -.99, .40]);
    panel(root, [[side * 1.21, -1.02, .06], [side * 1.22, -.94, .18], [side * 1.20, -.99, .70]], palette.burgundy);
  }
  panel(root, [[0, .22, 2.58], [0, 1.73, 3.29], [0, 1.92, 3.88], [0, .26, 4.06]], palette.cream, .11);
  panel(root, [[.058, 1.37, 3.13], [.058, 1.72, 3.31], [.058, 1.86, 3.88], [.058, 1.48, 3.94]], palette.burgundy);
  panel(root, [[-.058, 1.37, 3.13], [-.058, 1.72, 3.31], [-.058, 1.86, 3.88], [-.058, 1.48, 3.94]], palette.burgundy);
  const rudder = dynamic(root, [0, .31, 3.83]); panel(rudder, [[0, 0, 0], [0, 1.55, 0], [0, 1.44, .17], [0, 0, .28]], palette.cream, .075); animation.rudders.push(rudder);
  tube(root, [0, -.39, -2.57], [0, -1.12, -2.50], .047, palette.silver); wheel(root, 0, -1.12, -2.5, .23, .14);
  sphere(root, [.145, .16, .36], palette.cream, [0, -1.04, -2.56]);
  torus(root, .32, .015, palette.edge, [0, -.12, -3.77]);
  const prop = dynamic(root, [0, -.12, -4.0]); animation.props.push(prop);
  for (const s of [-1, 1]) {
    panel(prop, [[-.06, s * .11, 0], [-.10, s * .52, -.035], [-.045, s * .96, -.02], [.035, s * 1.00, .015], [.115, s * .54, .035], [.07, s * .11, 0]], palette.black, .03);
    panel(prop, [[-.045, s * .84, -.025], [-.045, s * .96, -.025], [.035, s * 1.0, -.025], [.071, s * .85, -.025]], palette.cream, .033);
  }
  sphere(prop, [.18, .18, .27], palette.silver, [0, 0, -.04]);
  tube(root, [0, .7, -.12], [0, 1.23, -.04], .012, palette.edge);
  tube(root, [0, .42, 1.62], [0, .85, 1.95], .012, palette.cream);
  lamp(root, [0, 1.9, 3.85], '#ff3c31', .045, lights);
  lamp(root, [0, .23, 4.13], '#eaf4ff', .035, lights);
  sphere(root, [.09, .09, .032], mat('#fff5cb', .2, .1, { emissive: '#fff2ba', emissiveIntensity: 1.7 }), [-.20, -.12, -3.80]);
  return { span: 11, length: 8.28, eye: new THREE.Vector3(-.29, .43, -1.29), groundHeight: 1.35 };
}

function airliner(root, animation, lights) {
  loft(root, [[-19.75, .05, .12, -.24], [-19.2, .55, .60, -.18], [-18.1, 1.12, 1.14, -.10], [-16.7, 1.69, 1.58, 0], [-14.0, 1.87, 1.86, 0], [11.6, 1.87, 1.86, 0], [14.7, 1.47, 1.40, .23], [17.4, .76, .77, .47], [19.1, .18, .34, .63], [19.75, .025, .09, .70]], palette.white, 48);
  // Full length teal cheatline, lower belly and tapered tail accents.
  for (const side of [-1, 1]) {
    panel(root, [[side * 1.695, -.62, -15.4], [side * 1.87, -.50, -13.9], [side * 1.87, -.50, 11.6], [side * 1.17, .13, 15.8], [side * 1.10, -.02, 15.8], [side * 1.79, -.77, 11.6], [side * 1.79, -.77, -13.9]], palette.teal);
    outline(root, [[side * 1.81, -.41, -14.0], [side * 1.83, -.41, 11.5], [side * 1.2, .21, 15.55]], .024, palette.navy, false);
    for (let i = 0; i < 42; i++) {
      const z = -13.5 + i * .60;
      if ([-14.25, -6.3, -.55, 10.85].some(d => Math.abs(z - d) < .58)) continue;
      // Each oval window has its own dark inset and polished reveal.
      sphere(root, [.032, .165, .112], palette.silver, [side * 1.77, .59, z], 12);
      sphere(root, [.039, .142, .09], palette.glass, [side * 1.797, .59, z], 12);
    }
    for (const z of [-14.3, 10.9]) {
      const pts = [[side * 1.87, -.42, z - .40], [side * 1.77, 1.10, z - .40], [side * 1.77, 1.10, z + .4], [side * 1.87, -.42, z + .4]];
      outline(root, pts, .017, palette.edge); sphere(root, [.045, .15, .10], palette.glass, [side * 1.807, .68, z]);
      box(root, [.035, .055, .21], palette.silver, [side * 1.88, .08, z + .16]);
    }
    for (const z of [-1.2, -.1]) outline(root, [[side * 1.81, .07, z - .31], [side * 1.755, .96, z - .31], [side * 1.755, .96, z + .31], [side * 1.81, .07, z + .31]], .012, palette.edge);
    lettering(root, 'STRATA', side * 1.53, 1.10, -10.75, .53, palette.teal);
    // Six-panel flight-deck glazing, with pale framing.
    const wind = [[side * .07, 1.02, -18.47], [side * .75, .91, -18.4], [side * 1.14, 1.20, -17.60], [side * .08, 1.40, -17.45]];
    const corner = [[side * .81, .93, -18.36], [side * 1.32, .72, -17.65], [side * 1.57, 1.02, -16.79], [side * 1.19, 1.20, -17.55]];
    const rear = [[side * 1.37, .74, -17.59], [side * 1.58, .67, -16.73], [side * 1.66, 1.02, -16.55], [side * 1.58, 1.08, -16.80]];
    for (const pts of [wind, corner, rear]) { panel(root, pts, palette.glass, .025); outline(root, pts, .031, palette.white); }
    airfoil(root, [[side * 1.40, -3.0, 7.0, -.60, .14], [side * 6.0, -.80, 4.3, -.23, .13], [side * 12.8, 3.30, 2.52, .51, .105], [side * 16.65, 5.23, 1.32, 1.0, .085]], palette.white);
    // Bare-metal leading edge and layered coroguard upper panels.
    airfoil(root, [[side * 1.44, -3.01, .31, -.57, .11], [side * 6.0, -.81, .24, -.20, .11], [side * 16.64, 5.22, .10, 1.01, .09]], palette.silver);
    panel(root, [[side * 2.0, -.24, -1.65], [side * 6.0, .065, .20], [side * 14.5, .85, 4.89], [side * 14.6, .83, 5.53], [side * 6.0, .04, 2.63], [side * 2.0, -.24, 3.53]], palette.lightGray, .015);
    for (let i = 0; i < 5; i++) {
      const x = 4 + i * 2.1, y = -.38 + x * .083, z = -.45 + x * .37;
      outline(root, [[side * x, y + .13, z], [side * x, y + .13, z + 1.05]], .012, palette.edge, false);
    }
    // Upward swept blended winglet, teal outside with bright cap.
    panel(root, [[side * 16.56, .97, 5.20], [side * 17.90, 3.10, 6.33], [side * 17.72, 3.53, 6.72], [side * 16.61, 1.05, 6.52]], palette.teal, .09);
    outline(root, [[side * 16.57, 1.02, 5.2], [side * 17.9, 3.1, 6.33], [side * 17.72, 3.53, 6.72]], .03, palette.silver, false);
    lamp(root, [side * 17.76, 3.46, 6.63], side < 0 ? '#ff2443' : '#2affa2', .12, lights);
    const flap = dynamic(root, [side * 2.15, -.47, 2.95]);
    airfoil(flap, [[0, 0, 1.0, 0, .065], [side * 4.5, .42, .87, .35, .06], [side * 8.7, 1.96, .63, .72, .06]], palette.white); animation.flaps.push({ node: flap, sign: 1, max: .65 });
    const aileron = dynamic(root, [side * 11.3, .50, 5.19]);
    airfoil(aileron, [[0, 0, .48, 0, .06], [side * 4.75, 1.06, .32, .45, .055]], palette.white); animation.ailerons.push({ node: aileron, side });
    const spoiler = dynamic(root, [side * 4.45, -.015, 1.84]);
    panel(spoiler, [[0, 0, 0], [side * 3.95, .34, 1.15], [side * 3.95, .34, 1.78], [0, 0, .80]], palette.lightGray, .027); animation.brakes.push(spoiler);
    for (const x of [3.5, 6.8, 10.0]) sphere(root, [.13, .18, .95], palette.white, [side * x, -.66 + x * .084, 3.6 + x * .18]);
    panel(root, [[side * 4.5, -.48, -2.5], [side * 4.5, -1.55, -3.4], [side * 4.5, -1.49, -.5], [side * 4.5, -.45, 1.0]], palette.white, .31);
    jet(root, side * 4.65, -1.58, -2.80, 1.03, 3.65, palette.white, animation.fans);
    airfoil(root, [[side * .45, 12.8, 4.85, .53, .11], [side * 6.50, 16.0, 1.66, 1.15, .09]], palette.white);
    airfoil(root, [[side * .45, 12.79, .21, .57, .08], [side * 6.49, 15.99, .10, 1.17, .08]], palette.silver);
    const elev = dynamic(root, [side * .65, .53, 16.65]); airfoil(elev, [[0, 0, .91, 0, .08], [side * 5.65, .39, .59, .58, .08]], palette.white); animation.elevators.push(elev);
    const leg = gearLeg(root, side * 2.43, 1.40, -1.10, -3.2, .10, .57, true); animation.gear.push({ node: leg, side, axis: 'z', angle: side * 1.40 });
    box(leg, [.10, 1.0, .92], palette.white, [side * .23, -.42, 0]);
    outline(root, [[side * 1.1, -1.73, .37], [side * 2.94, -1.08, .37], [side * 2.94, -1.08, 2.40], [side * 1.1, -1.73, 2.40]], .022, palette.edge);
  }
  panel(root, [[0, .95, 11.50], [0, 7.10, 15.22], [0, 7.75, 17.03], [0, 1.01, 18.37]], palette.teal, .25);
  for (const side of [-1, 1]) {
    panel(root, [[side * .132, 2.20, 13.36], [side * .132, 5.77, 15.37], [side * .132, 6.42, 16.82], [side * .132, 3.40, 15.92]], palette.white, .012);
    panel(root, [[side * .145, 2.2, 13.36], [side * .145, 4.7, 15.16], [side * .145, 4.9, 15.92], [side * .145, 3.4, 15.92]], palette.navy, .015);
  }
  const rudder = dynamic(root, [0, 1.30, 17.05]); panel(rudder, [[0, 0, 0], [0, 6.37, -.03], [0, 6.31, .28], [0, 0, 1.11]], palette.teal, .17); animation.rudders.push(rudder);
  const nose = gearLeg(root, 0, -14.0, -1.25, -3.2, .085, .39, true); animation.gear.push({ node: nose, axis: 'x', angle: -1.42 });
  for (const side of [-1, 1]) box(nose, [.055, .61, .90], palette.white, [side * .35, -.17, .03]);
  tube(root, [0, 1.85, -7.4], [0, 2.48, -7.18], .05, palette.white);
  sphere(root, [.19, .15, .38], palette.white, [0, 1.87, 6.2]);
  lamp(root, [0, 1.91, -.4], '#ff4232', .10, lights); lamp(root, [0, -1.85, -.1], '#ff4232', .085, lights);
  lamp(root, [0, .75, 19.65], '#e6f4ff', .08, lights);
  return { span: 35.8, length: 39.5, eye: new THREE.Vector3(-.54, 1.0, -16.86), groundHeight: 3.2 };
}

function raptor(root, animation, lights) {
  // Chined cross-sections with hard-faceted shoulders, rather than a tube.
  const hull = loft(root, [[-9.46, .015, .025, -.06], [-8.8, .33, .22, -.04], [-7.2, .66, .40, 0], [-5.6, .97, .50, .03], [-3.5, 1.33, .57, 0], [-1.6, 1.73, .52, -.04], [2.2, 1.80, .51, -.06], [5.8, 1.45, .43, -.06], [7.65, 1.09, .31, -.05], [8.45, .76, .27, -.06]], palette.gray, 12);
  hull.geometry = hull.geometry.toNonIndexed(); hull.geometry.computeVertexNormals();
  // Radar nose finish and sharply defined upper chine rails.
  loft(root, [[-9.46, .02, .02, -.06], [-8.8, .333, .223, -.04], [-7.7, .54, .33, -.01]], palette.lightGray, 12);
  for (const side of [-1, 1]) {
    panel(root, [[side * .12, .04, -9.10], [side * .64, .20, -7.20], [side * 1.03, .31, -5.18], [side * 2.25, .17, -1.55], [side * 1.72, .30, 3.88], [side * .91, .26, 5.38]], palette.lightGray, .034);
    panel(root, [[side * .84, -.13, -5.83], [side * 1.29, .27, -4.60], [side * 2.25, .18, -1.50], [side * 2.11, -.35, -.55], [side * 1.11, -.41, -4.95]], palette.darkGray, .055);
    // Diverterless inlet surround, recessed dark intake and visible compressor.
    const intake = [[side * 1.05, .13, -4.05], [side * 1.91, .11, -3.31], [side * 1.86, -.50, -3.30], [side * 1.03, -.43, -4.02]];
    panel(root, intake, palette.edge, .06); outline(root, intake, .066, palette.lightGray);
    const inset = intake.map(pt => [pt[0], pt[1] * .79 - .022, pt[2] + .09]); panel(root, inset, palette.black, .014);
    const fan = dynamic(root, [side * 1.47, -.16, -3.82]); fan.scale.set(.52, .52, .52); fan.rotation.y = -side * .70;
    for (let i = 0; i < 14; i++) { const b = box(fan, [.025, .66, .02], palette.darkGray, [0, 0, .03]); b.rotation.z = i * TAU / 14; }
    sphere(fan, [.12, .12, .16], palette.edge, [0, 0, -.025]); animation.fans.push(fan);
    // Diamond-planform, airfoil-section main wing.
    airfoil(root, [[side * 1.40, -2.05, 8.7, -.04, .055], [side * 3.20, -.70, 6.2, .02, .052], [side * 6.78, 2.58, 1.15, .12, .047]], palette.gray);
    panel(root, [[side * 1.9, .19, -1.34], [side * 3.18, .18, -.45], [side * 6.51, .15, 2.69], [side * 4.6, .19, 3.69], [side * 2.1, .22, 4.73]], palette.lightGray, .025);
    panel(root, [[side * 2.1, .237, 2.40], [side * 4.6, .20, 2.91], [side * 5.4, .18, 3.30], [side * 3.32, .22, 4.86]], palette.darkGray, .014);
    outline(root, [[side * 1.41, .075, -2.06], [side * 3.19, .11, -.70], [side * 6.78, .13, 2.58]], .028, palette.edge, false);
    outline(root, [[side * 2.0, .24, 1.8], [side * 3.7, .20, 2.14], [side * 5.95, .16, 3.08]], .015, palette.edge, false);
    for (const x of [2.7, 3.5, 4.3]) outline(root, [[side * x, .245, .25 + x * .39], [side * x, .245, 1.3 + x * .39]], .008, palette.edge, false);
    const flaperon = dynamic(root, [side * 2.30, .08, 4.59]);
    panel(flaperon, [[0, 0, 0], [side * 2.36, .02, -.91], [side * 2.91, .03, -.86], [side * .32, 0, 1.00]], palette.gray, .08);
    animation.flaps.push({ node: flaperon, sign: 1, max: .43 }); animation.flaperons.push({ node: flaperon, side });
    const aileron = dynamic(root, [side * 4.95, .115, 3.36]);
    panel(aileron, [[0, 0, 0], [side * 1.56, 0, -.50], [side * 1.77, 0, .34], [side * .2, 0, .86]], palette.darkGray, .055); animation.ailerons.push({ node: aileron, side });
    // Twin canted vertical stabilizers, shaded inset facets and movable rudders.
    const fin = new THREE.Group(); fin.position.set(side * 1.45, .27, 3.89); fin.rotation.z = -side * .43; root.add(fin);
    panel(fin, [[0, 0, 0], [0, 3.13, 1.28], [0, 3.28, 2.51], [0, .07, 3.74]], palette.gray, .15);
    for (const face of [-1, 1]) {
      panel(fin, [[face * .083, .43, .67], [face * .083, 2.93, 1.43], [face * .083, 2.94, 2.21], [face * .083, .67, 2.28]], palette.lightGray);
      outline(fin, [[face * .096, .59, 1.03], [face * .096, 2.48, 1.64], [face * .096, 2.46, 1.91]], .012, palette.edge, false);
      // Civil demonstrator marking: two small teal bars, no military insignia.
      panel(fin, [[face * .10, 1.40, 1.41], [face * .10, 1.56, 1.46], [face * .10, 1.55, 1.90], [face * .10, 1.39, 1.87]], palette.teal);
    }
    const rudder = dynamic(fin, [0, .11, 2.55]); panel(rudder, [[0, 0, 0], [0, 3.04, 0], [0, 2.98, .14], [0, 0, 1.05]], palette.darkGray, .10); animation.rudders.push(rudder);
    const tail = dynamic(root, [side * 1.40, .02, 6.08]);
    airfoil(tail, [[0, -.78, 3.35, 0, .05], [side * 3.65, .89, 1.23, -.05, .045]], palette.gray); animation.elevators.push(tail);
    outline(tail, [[0, .075, -.79], [side * 3.65, .02, .89], [side * 3.65, .02, 2.10]], .024, palette.edge, false);
    panel(tail, [[side * .31, .086, .01], [side * 2.92, .031, 1.25], [side * 1.92, .047, 2.12], [side * .31, .086, 2.40]], palette.lightGray, .02);
    const main = gearLeg(root, side * 1.46, 1.1, -.35, -2.18, .075, .37); animation.gear.push({ node: main, axis: 'z', angle: side * 1.47 });
    panel(main, [[side * .13, -.11, -.5], [side * .13, -1.22, -.38], [side * .13, -1.30, .39], [side * .13, -.17, .54]], palette.gray, .045);
    outline(root, [[side * .71, -.45, .34], [side * 1.59, -.50, .33], [side * 1.69, -.45, 1.81], [side * .78, -.45, 2.15]], .023, palette.edge);
    // Rectangular, petal-layered exhaust nozzles, open black inner throat.
    const nozzle = new THREE.Group(); nozzle.position.set(side * .86, -.05, 7.28); root.add(nozzle);
    for (const sy of [-1, 1]) {
      panel(nozzle, [[-.66, sy * .32, 0], [.66, sy * .32, 0], [.58, sy * .27, 1.40], [-.58, sy * .27, 1.40]], palette.darkGray, .07);
      for (let i = 0; i < 8; i++) {
        const x = -.64 + i * .16;
        panel(nozzle, [[x, sy * .355, .23], [x + .145, sy * .355, .23], [x + .13, sy * .305, 1.48], [x + .014, sy * .305, 1.48]], i % 2 ? palette.silver : palette.gray, .028);
      }
    }
    for (const sx of [-1, 1]) box(nozzle, [.09, .62, 1.35], palette.edge, [sx * .64, 0, .67]);
    box(nozzle, [1.13, .46, .06], palette.black, [0, 0, 1.30]);
    const flame = dynamic(root, [side * .86, -.05, 8.68]);
    const fm = new THREE.MeshBasicMaterial({ color: '#6b9fff', transparent: true, opacity: .65, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const flameMesh = loft(flame, [[0, .51, .19, 0], [.35, .40, .21, 0], [.95, .38, .17, 0], [1.75, .24, .12, 0], [3.7, .007, .007, 0]], fm, 16); flameMesh.castShadow = false;
    const core = loft(flame, [[0, .36, .13, 0], [.55, .25, .12, 0], [2.65, .002, .002, 0]], new THREE.MeshBasicMaterial({ color: '#d8f2ff', transparent: true, opacity: .76, blending: THREE.AdditiveBlending, depthWrite: false }), 12); core.castShadow = false;
    for (let i = 0; i < 4; i++) { const ring = torus(flame, .23 - i * .035, .023, fm, [0, 0, .45 + i * .52]); ring.scale.y = .49; ring.castShadow = false; }
    animation.flames.push(flame);
    lamp(root, [side * 6.73, .15, 3.28], side < 0 ? '#ff3148' : '#48ffae', .075, lights);
  }
  // Cockpit tub, pilot seats, and a faceted gold-coated canopy with framing.
  box(root, [.81, .10, 2.0], palette.cabin, [0, .43, -4.65]);
  box(root, [.50, .52, .35], palette.seat, [0, .72, -4.05], [-.12, 0, 0]);
  box(root, [.72, .16, .31], palette.edge, [0, .62, -5.35], [.18, 0, 0]);
  const canopy = loft(root, [[-6.06, .05, .05, .39], [-5.67, .39, .35, .49], [-5.0, .53, .60, .55], [-4.18, .51, .62, .56], [-3.35, .31, .37, .54], [-3.01, .035, .04, .48]], palette.goldGlass, 16);
  // Hide the lower canopy under the fuselage; outline base and windshield hoop.
  for (const side of [-1, 1]) outline(root, [[side * .04, .42, -6.06], [side * .37, .44, -5.67], [side * .51, .47, -5.0], [side * .50, .48, -4.18], [side * .30, .49, -3.35], [side * .03, .49, -3.01]], .035, palette.edge, false);
  outline(root, [[-.42, .49, -5.44], [-.30, .89, -5.44], [0, 1.035, -5.44], [.30, .89, -5.44], [.42, .49, -5.44]], .022, palette.edge, false);
  outline(root, [[0, 1.165, -4.99], [0, 1.185, -4.18], [0, .93, -3.36]], .008, palette.lightGray, false);
  // Flush service panels, sawtooth seams, no external combat equipment.
  for (const side of [-1, 1]) {
    outline(root, [[side * .22, .523, -.45], [side * .70, .484, -.64], [side * 1.10, .40, -.28], [side * .94, .43, 1.25], [side * .22, .525, 1.15]], .012, palette.edge);
    outline(root, [[side * .28, .53, 2.01], [side * .52, .51, 2.13], [side * .67, .49, 1.98], [side * .91, .45, 2.14], [side * 1.13, .40, 2.0]], .013, palette.edge, false);
    for (let i = 0; i < 6; i++) box(root, [.16, .017, .045], palette.edge, [side * .83, .45, .25 + i * .13]);
  }
  const nose = gearLeg(root, 0, -4.8, -.35, -2.18, .067, .28); animation.gear.push({ node: nose, axis: 'x', angle: -1.45 });
  panel(nose, [[.15, -.05, -.40], [.15, -.87, -.37], [.15, -.87, .35], [.15, -.05, .48]], palette.gray, .04);
  lamp(root, [0, .55, 2.94], '#ff4d3c', .06, lights); lamp(root, [0, .07, 8.45], '#edf6ff', .065, lights);
  return { span: 13.56, length: 18.92, eye: new THREE.Vector3(0, .86, -4.66), groundHeight: 2.18 };
}

export function createAircraft(id = 'c172') {
  const builders = { c172: cessna, b738: airliner, f22: raptor };
  if (!builders[id] && !FLAG_FLEET[id]) throw new Error(`Unknown aircraft '${id}'.`);
  const root = new THREE.Group(); root.name = `STRATA ${id}`;
  const animation = { props: [], fans: [], flaps: [], flaperons: [], ailerons: [], elevators: [], rudders: [], gear: [], doors: [], brakes: [], flames: [] };
  const lights = [], dimensions = builders[id] ? builders[id](root, animation, lights) : buildFlagAircraft(id, root, animation, lights, {palette,loft,airfoil,panel,box,sphere,tube,torus,dynamic,jet,gearLeg,wheel,lamp,outline});
  for (const f of animation.fans) f.name = 'fan';
  for (const p of animation.props) p.name = 'prop';
  root.userData = { ...root.userData, aircraftId: id, groundHeight: dimensions.groundHeight, groundOriginHeight: dimensions.groundHeight, units: 'metres', visualOnly: true };
  // Clone once per model, preserving batching but never sharing mutable paint.
  const materials = new Map(), wheels = [];
  const roles = new Map([[palette.teal,'accent'],[palette.burgundy,'accent'],[palette.red,'accent'],[palette.navy,'dark'],[palette.white,'body'],[palette.cream,'body']]);
  root.traverse(o => {
    if (o.name === 'wheel') wheels.push(o);
    if (!o.isMesh) return;
    if (!materials.has(o.material)) { const m=o.material.clone(); m.userData.liveryRole=roles.get(o.material); materials.set(o.material,m); }
    o.material=materials.get(o.material);
  });
  mergeStatic(root);
  const movingAssemblies = [];
  root.traverse(o => { if (o.isGroup && o.userData.dynamic) movingAssemblies.push(o); });
  for (const assembly of movingAssemblies) mergeStatic(assembly);
  const smooth = { gear: 1, flap: 0, brake: 0, pitch: 0, roll: 0, yaw: 0, throttle: 0 };
  let clock = 0;
  function update(dt = 0, state = {}) {
    dt = clamp(dt, 0, .15); clock = Number.isFinite(state.time) ? state.time : clock + dt;
    const easing = 1 - Math.exp(-dt * 5), gearEase = 1 - Math.exp(-dt * 2.7);
    const targetGear = state.gear === undefined ? 1 : clamp(Number(state.gear));
    smooth.gear += (targetGear - smooth.gear) * gearEase;
    smooth.flap += (clamp(state.flaps) - smooth.flap) * easing;
    smooth.brake += (clamp(state.brake) - smooth.brake) * easing;
    for (const [key, input] of [['pitch', 'pitchInput'], ['roll', 'rollInput'], ['yaw', 'yawInput']]) smooth[key] += (clamp(state[input], -1, 1) - smooth[key]) * easing;
    smooth.throttle += (clamp(state.throttle) - smooth.throttle) * easing;
    for (const prop of animation.props) prop.rotation.z = (prop.rotation.z + dt * (22 + smooth.throttle * 175)) % TAU;
    for (const fan of animation.fans) fan.rotation.z = (fan.rotation.z + dt * (8 + smooth.throttle * 115)) % TAU;
    for (const flap of animation.flaps) flap.node.rotation.x = smooth.flap * flap.max;
    for (const a of animation.flaperons) a.node.rotation.x += a.side * smooth.roll * .20;
    for (const a of animation.ailerons) a.node.rotation.x = a.side * smooth.roll * .31;
    for (const e of animation.elevators) e.rotation.x = -smooth.pitch * .28;
    for (const r of animation.rudders) r.rotation.y = -smooth.yaw * .34;
    for (const g of animation.gear) { g.node.rotation[g.axis] = (1 - smooth.gear) * g.angle; g.node.visible = smooth.gear > .025; }
    for (const d of animation.doors) d.node.rotation.z = d.side * smooth.gear * 1.18;
    for (const w of wheels) w.rotation.x = (w.rotation.x + dt * clamp(state.speed,0,400) / w.userData.wheelRadius) % TAU;
    for (const b of animation.brakes) b.rotation.x = -smooth.brake * .91;
    const ab = clamp(Number(state.afterburner));
    for (let i = 0; i < animation.flames.length; i++) {
      const f = animation.flames[i]; f.visible = ab > .02;
      f.scale.set(1 + Math.sin(clock * 41 + i) * .045, 1 + Math.sin(clock * 33 + i * 2) * .05, (.3 + ab * .7) * (1 + Math.sin(clock * 57 + i) * .085));
    }
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i], c = light.material.color;
      // Red beacons pulse; port and starboard lamps remain steady.
      const beacon = Math.abs(light.position.x) < .01 && c.r > c.g * 1.5;
      light.material.emissiveIntensity = beacon ? 1.1 + 3.0 * Math.pow(Math.max(0, Math.sin(clock * TAU * .9)), 12) : 2.4;
    }
  }
  const liveries = { jade:{body:'#f4f5f0',accent:'#087b81',dark:'#153743'}, ember:{body:'#fff0df',accent:'#b34b24',dark:'#51252d'}, ocean:{body:'#e6eff6',accent:'#265fb6',dark:'#142e59'} };
  function setLivery(key = 'jade') {
    if (!liveries[key]) throw new Error(`Unknown livery '${key}'. Expected jade, ember or ocean.`);
    for (const m of materials.values()) if (m.userData.liveryRole) m.color.set(liveries[key][m.userData.liveryRole]);
    root.userData.livery = key; return key;
  }
  function diagnostics() { return { id,livery:root.userData.livery,engines:animation.props.length+animation.fans.length,fanAngles:animation.fans.map(f=>f.rotation.z),propAngles:animation.props.map(f=>f.rotation.z),flapAngles:animation.flaps.map(f=>f.node.rotation.x),gearAngles:animation.gear.map(g=>g.node.rotation[g.axis]),gearVisible:animation.gear.map(g=>g.node.visible),wheelAngles:wheels.map(w=>w.rotation.x),doorAngles:animation.doors.map(d=>d.node.rotation.z),afterglow:animation.flames.map(f=>f.visible),smooth:{...smooth} }; }
  setLivery('jade');
  update(0, { gear: 1 });
  return { root, update, setLivery, diagnostics, ...dimensions, groundOriginHeight: dimensions.groundHeight };
}
