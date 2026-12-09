import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TAU = Math.PI * 2, COUNT = 12;
const notify = value => {
  const el = typeof document !== 'undefined' && document.getElementById('sim');
  if (el) el.dataset.traffic = String(value);
};
function merged(parts) {
  const flat = parts.map(g => g.index ? g.toNonIndexed() : g);
  const result = mergeGeometries(flat, false);
  for (const g of new Set([...parts, ...flat])) g.dispose();
  result.computeBoundingSphere(); return result;
}
function box(x, y, z, w, h, d) { return new T.BoxGeometry(w, h, d).translate(x, y, z); }
function horizontal(points, y = 0, thickness = .28) {
  const shape = new T.Shape(); points.forEach(([x, z], i) => i ? shape.lineTo(x, z) : shape.moveTo(x, z)); shape.closePath();
  return new T.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 }).rotateX(Math.PI / 2).translate(0, y + thickness / 2, 0);
}
function airframe() {
  const profile = [[0,-22],[.45,-21.5],[1.4,-19.5],[2.1,-16],[2.2,-12],[2.2,11],[1.85,15],[1,19],[.12,21],[0,21.3]];
  const body = [new T.LatheGeometry(profile.map(([r, z]) => new T.Vector2(r, z)), 20).rotateX(Math.PI / 2)];
  const trim = [], dark = [];
  for (const sign of [-1, 1]) {
    body.push(horizontal([[sign*1.8,-5],[sign*22,4.5],[sign*23,7],[sign*2,5]], -.65));
    body.push(horizontal([[sign*1,13],[sign*8.4,17],[sign*8.4,19],[sign*.8,18]], 1.05, .2));
    // Twin turbofan nacelles and dark intakes, under the swept wings.
    body.push(new T.CylinderGeometry(1.16, 1.05, 5.2, 14).rotateX(Math.PI / 2).translate(sign*7.2,-2.1,-.5));
    body.push(box(sign*7.2,-1.25,-.2,.48,1.7,2.4));
    dark.push(new T.CircleGeometry(.93,14).rotateY(Math.PI).translate(sign*7.2,-2.1,-3.12));
    trim.push(new T.TorusGeometry(1.04,.12,5,14).translate(sign*7.2,-2.1,-3.13));
    trim.push(box(sign*22.5,.3,6,.25,2.1,1.9));
    // Forty small cabin panes plus a cockpit visor, all one shared dark batch.
    for(let j=0;j<20;j++) dark.push(box(sign*2.18,.65,-11+j*1.12,.09,.42,.58));
    dark.push(new T.SphereGeometry(1,8,5).scale(.42,.58,1.55).translate(sign*1.27,.75,-17.2));
    trim.push(box(sign*2.19,-.45,0,.08,.24,26));
  }
  const fin = new T.Shape(); fin.moveTo(10,1); fin.lineTo(16,9); fin.lineTo(19,9); fin.lineTo(20.5,1); fin.closePath();
  trim.push(new T.ExtrudeGeometry(fin,{depth:.38,bevelEnabled:false}).rotateY(-Math.PI/2).translate(.19,0,0));
  return { body: merged(body), trim: merged(trim), dark: merged(dark) };
}

// Stadium racetrack: two genuinely straight legs and tangent semicircle turns.
// Returns position and unit forward tangent without allocations.
function stadium(s, half, radius, out) {
  const straight = half * 2, arc = Math.PI * radius, length = straight * 2 + arc * 2;
  s = ((s % length) + length) % length;
  if (s < straight) { out.x = radius; out.z = half - s; out.vx = 0; out.vz = -1; out.turn = 0; }
  else if ((s -= straight) < arc) {
    const a = s / radius; out.x = radius * Math.cos(a); out.z = -half - radius * Math.sin(a);
    out.vx = -Math.sin(a); out.vz = -Math.cos(a); out.turn = Math.sin(a);
  } else if ((s -= arc) < straight) { out.x = -radius; out.z = -half + s; out.vx = 0; out.vz = 1; out.turn = 0; }
  else {
    const a = (s - straight) / radius; out.x = -radius * Math.cos(a); out.z = half + radius * Math.sin(a);
    out.vx = Math.sin(a); out.vz = Math.cos(a); out.turn = Math.sin(a);
  }
}

export class AirTraffic {
  constructor(scene) {
    this.scene = scene; this.root = new T.Group(); this.root.name = 'STRATA civil air traffic';
    this.root.userData.visualOnly = true; scene.add(this.root);
    this._contacts = Array.from({length:COUNT},(_,i)=>({id:`CIV-${String(i+1).padStart(2,'0')}`,x:0,y:0,z:0,heading:0}));
    this.routes = Array.from({length:COUNT},(_,i)=>({half:1900+(i%4)*620,radius:1600+(i%3)*680,speed:118+(i%5)*13,angle:i*.71,phase:i/COUNT,altitude:1050+i*145,scale:.83+(i%3)*.16}));
    const model = airframe();
    this.materials = [
      new T.MeshStandardMaterial({color:'#e9eeef',roughness:.44,metalness:.25}),
      new T.MeshStandardMaterial({color:'#ffffff',roughness:.4,metalness:.32}),
      new T.MeshStandardMaterial({color:'#192d3a',roughness:.3,metalness:.35}),
      new T.MeshBasicMaterial({color:new T.Color(3,.035,.025),toneMapped:false}),
      new T.MeshBasicMaterial({color:new T.Color(.025,2.8,.12),toneMapped:false}),
      new T.MeshBasicMaterial({color:new T.Color(3.8,3.8,3.6),toneMapped:false})
    ];
    const lamp = new T.SphereGeometry(.24,6,4);
    const configs = [[model.body,0,COUNT],[model.trim,1,COUNT],[model.dark,2,COUNT],[lamp,3,COUNT*2],[lamp,4,COUNT],[lamp,5,COUNT*2]];
    this.batches = configs.map(([g,m,n])=>{
      const mesh = new T.InstancedMesh(g,this.materials[m],n);
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage); mesh.frustumCulled=false;
      // No extra shadow maps or per-aircraft lights, just six draw calls.
      mesh.castShadow=false; mesh.receiveShadow=true; this.root.add(mesh); return mesh;
    });
    const colors=['#168c88','#d6743f','#287aa4','#9d677e'];
    for(let i=0;i<COUNT;i++) this.batches[1].setColorAt(i,new T.Color(colors[i%colors.length]));
    this.dummy=new T.Object3D(); this.local=new T.Object3D(); this.matrix=new T.Matrix4(); this.sample={};
    this.center=new T.Vector3(); this.target=new T.Vector3(); this.clock=0; this.initialized=false; this.disposed=false;
    this.reset();
  }

  get contacts() { return this._contacts; }

  // Explicit reset is a spawn/session boundary. Airport selection during flight
  // does NOT reset: the formation's base migrates continuously at <=65 m/s.
  reset(airport = null, time = 0) {
    if(this.disposed) return;
    this.center.set(airport?.x||0,airport?.y||0,airport?.z||0);
    this.target.copy(this.center); this.clock=Number.isFinite(time)?time:0;
    this.initialized=!!airport;
    this._write(); notify(COUNT);
  }

  update(dt, f, airport, time = 0) {
    if(this.disposed) return;
    dt=T.MathUtils.clamp(Number.isFinite(dt)?dt:0,0,.25);
    if(airport && Number.isFinite(airport.x+airport.z)) {
      this.target.set(airport.x,Number.isFinite(airport.y)?airport.y:0,airport.z);
      if(!this.initialized) { this.center.copy(this.target); this.initialized=true; }
    } else if(!this.initialized && f?.pos && Number.isFinite(f.pos.x+f.pos.z)) {
      this.center.set(f.pos.x,0,f.pos.z); this.target.copy(this.center); this.initialized=true;
    }
    const dx=this.target.x-this.center.x,dz=this.target.z-this.center.z,d=Math.hypot(dx,dz);
    const step=Math.min(d,65*dt), k=d>0?step/d:0;
    this.center.x+=dx*k; this.center.z+=dz*k;
    this.center.y+=T.MathUtils.clamp(this.target.y-this.center.y,-12*dt,12*dt);
    // Optional absolute simulation seconds let peers use the same seed/epoch.
    this.clock=arguments.length>=4 && Number.isFinite(time) ? time : this.clock+dt;
    this._write(); notify(COUNT);
  }

  _write() {
    const p=this.sample, t=this.clock;
    for(let i=0;i<COUNT;i++) {
      const route=this.routes[i], length=4*route.half+TAU*route.radius;
      stadium(route.phase*length+t*route.speed,route.half,route.radius,p);
      const c=Math.cos(route.angle),s=Math.sin(route.angle);
      const vx=c*p.vx+s*p.vz,vz=-s*p.vx+c*p.vz;
      const contact=this._contacts[i];
      contact.x=this.center.x+c*p.x+s*p.z;
      contact.z=this.center.z-s*p.x+c*p.z;
      contact.y=this.center.y+route.altitude+75*Math.sin(t*.009+i*.8);
      const heading=Math.atan2(vx,-vz);
      contact.heading=(heading*180/Math.PI+360)%360;
      this.dummy.position.set(contact.x,contact.y,contact.z);
      // Three's local -Z forward needs the negative of clockwise compass heading.
      this.dummy.rotation.set(0,-heading,p.turn * .16,'YXZ');
      this.dummy.scale.setScalar(route.scale); this.dummy.updateMatrix();
      for(let batch=0;batch<3;batch++) this.batches[batch].setMatrixAt(i,this.dummy.matrix);
      this._light(3,i*2,-22.6,.35,6.2,1);
      this._light(3,i*2+1,0,2.1,2,Math.sin(t*TAU+i*.37)>.82?1:.35);
      this._light(4,i,22.6,.35,6.2,1);
      const flash=((t+i*.11)%1.2+1.2)%1.2<.09;
      this._light(5,i*2,0,1.2,21.2,.75);
      this._light(5,i*2+1,0,1.5,-19,flash?1.25:.15);
    }
    for(const mesh of this.batches) mesh.instanceMatrix.needsUpdate=true;
  }

  _light(batch,index,x,y,z,scale) {
    this.local.position.set(x,y,z); this.local.scale.setScalar(scale); this.local.updateMatrix();
    this.matrix.multiplyMatrices(this.dummy.matrix,this.local.matrix);
    this.batches[batch].setMatrixAt(index,this.matrix);
  }

  dispose() {
    if(this.disposed) return;
    this.scene.remove(this.root);
    for(const geometry of new Set(this.batches.map(m=>m.geometry))) geometry.dispose();
    for(const material of this.materials) material.dispose();
    for(const mesh of this.batches) mesh.dispose();
    this.root.clear(); this.disposed=true; notify(0);
  }
}
