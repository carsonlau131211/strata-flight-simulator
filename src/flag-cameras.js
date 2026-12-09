import * as T from 'three';
import {nearestAirport} from './atlas.js';

const clamp = T.MathUtils.clamp, DOWN = 5 * Math.PI / 180;
const LABELS = ['駕駛艙','機翼窗景','環繞追蹤','塔台追蹤','機腹起落架','自由無人機'];
const Y = new T.Vector3(0, 1, 0);
function rounded(s, x, y, w, h, r) {
  s.moveTo(x+r,y); s.lineTo(x+w-r,y); s.quadraticCurveTo(x+w,y,x+w,y+r);
  s.lineTo(x+w,y+h-r); s.quadraticCurveTo(x+w,y+h,x+w-r,y+h);
  s.lineTo(x+r,y+h); s.quadraticCurveTo(x,y+h,x,y+h-r);
  s.lineTo(x,y+r); s.quadraticCurveTo(x,y,x+r,y); return s;
}

/** Standalone scene cameras. Call after synchronising the aircraft's world pose. */
export class FlightCameras {
  constructor(scene, camera, domElement) {
    this.scene=scene; this.camera=camera; this.domElement=domElement;
    this.mode=3; this.allowDrag=true; this._disposed=false; this._drag=null;
    this._yaw=0; this._pitch=.24; this._zoom=1; this._lookYaw=0; this._lookPitch=0;
    this._droneYaw=0; this._dronePitch=0; this._droneReady=false;
    this._flight=null; this._wasGround=null; this._serial=0; this._emitted=0;
    this._v=new T.Vector3(); this._target=new T.Vector3(); this._q=new T.Quaternion();
    this._euler=new T.Euler(0,0,0,'YXZ'); this._dummy=new T.Object3D();
    this._window=new T.Group(); this._window.name='STRATA 星側圓角舷窗';
    const shape=rounded(new T.Shape(),-.72,-.51,1.44,1.02,.19);
    // The closed path becomes a real aperture, not a photograph or screen overlay.
    shape.holes.push(rounded(new T.Path(),-.25,-.14,.50,.28,.065));
    const rim=new T.Mesh(new T.ExtrudeGeometry(shape,{depth:.035,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:.015,bevelThickness:.012,curveSegments:12}),
      new T.MeshStandardMaterial({color:0xd9e2df,roughness:.62,metalness:.12,side:T.DoubleSide}));
    rim.position.z=-.46; this._window.add(rim);
    const sealShape=rounded(new T.Shape(),-.266,-.156,.532,.312,.081);
    sealShape.holes.push(rounded(new T.Path(),-.246,-.136,.492,.272,.061));
    const seal=new T.Mesh(new T.ShapeGeometry(sealShape,18),new T.MeshBasicMaterial({color:0x253637,side:T.DoubleSide}));
    seal.position.z=-.433; this._window.add(seal); scene.add(this._window);
    this._window.visible=false;
    this._smoke=new T.InstancedMesh(new T.IcosahedronGeometry(1,1),new T.MeshBasicMaterial({color:0xc4c9ca,transparent:true,opacity:.32,depthWrite:false}),64);
    this._smoke.name='接地輪胎煙霧'; this._smoke.frustumCulled=false; this._smoke.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this._particles=Array.from({length:64},()=>({age:99,life:1,p:new T.Vector3(),v:new T.Vector3(),size:1}));
    this._smoke.visible=false; scene.add(this._smoke);
    this._heat=new T.InstancedMesh(new T.TorusGeometry(1,.027,4,24),new T.MeshBasicMaterial({color:0xf3e8cc,transparent:true,opacity:.115,depthWrite:false,side:T.DoubleSide}),32);
    this._heat.name='引擎熱流波紋';this._heat.frustumCulled=false;this._heat.instanceMatrix.setUsage(T.DynamicDrawUsage);this._heat.visible=false;scene.add(this._heat);
    this._heat.material.forceSinglePass=true;
    this._heatTime=0;this._heatAnchors=[];
    this._handlers={pointerdown:e=>this._down(e),pointermove:e=>this._move(e),pointerup:e=>this._up(e),pointercancel:e=>this._up(e),lostpointercapture:e=>this._up(e),wheel:e=>this._wheel(e)};
    for(const [name,fn] of Object.entries(this._handlers)) domElement?.addEventListener(name,fn,{passive:false});
    this._publish();
  }
  get diagnostics() { return {mode:this.mode,label:LABELS[this.mode-1],dragging:!!this._drag,yaw:this._yaw,pitch:this._pitch,zoom:this._zoom,windowVisible:this._window.visible,smokeActive:this._particles.filter(p=>p.age<p.life).length,touchdowns:this._serial,particlesEmitted:this._emitted,heatEngines:this._heatAnchors.length,heatVisible:this._heat.visible,exteriorVisible:this.mode!==1,droneReady:this._droneReady}; }
  _publish() { const sim=this.domElement?.closest?.('#sim') || globalThis.document?.querySelector?.('#sim'); if(sim)sim.dataset.camera=String(this.mode); }
  select(number) {
    const n=Number(number); if(!Number.isInteger(n)||n<1||n>6)return this.mode;
    if(n!==this.mode) { this._drag=null; if(n===6)this._droneReady=false; }
    this.mode=n; this._window.visible=n===2; this._publish();
    this._lens(n===1?.035:n===2?.04:n===5?.08:.35,n===1?61:n===2?66:n===5?76:58);
    return n;
  }
  reset(number=this.mode) {
    this._yaw=0; this._pitch=.24; this._zoom=1; this._lookYaw=this._lookPitch=0;
    this._droneReady=false; this._flight=null; this._wasGround=null; this._drag=null;
    for(const p of this._particles)p.age=99; this._smoke.visible=false;
    this._heat.visible=false;this._heatTime=0;
    return this.select(number);
  }
  _lens(near,fov) { if(this.camera.near!==near||Math.abs(this.camera.fov-fov)>.001){this.camera.near=near;this.camera.fov=fov;this.camera.updateProjectionMatrix();} }
  _heatStep(dt,f,air) {
    this._heatTime+=dt;
    if(this._heatAir!==air){
      this._heatAir=air;this._heatAnchors=[];air.root?.updateMatrixWorld(true);
      air.root?.traverse(o=>{
        if(!o.isGroup)return;
        const exits=o.children.filter(c=>c.geometry?.type==='CircleGeometry');
        if(exits.length>=2){
          const exit=exits.reduce((a,b)=>a.position.z>b.position.z?a:b);
          const p=exit.getWorldPosition(new T.Vector3());air.root.worldToLocal(p);
          this._heatAnchors.push({p,r:exit.geometry.parameters.radius});
        }else{
          // Fleet batches static casing geometry, but retains the animated fan pivot.
          const fan=o.children.find(c=>c.isGroup&&c.userData.dynamic&&Math.abs(c.position.x)<.01&&Math.abs(c.position.y)<.01&&c.position.z<-.1);
          if(!fan||o===air.root||o.userData.dynamic)return;
          const p=o.localToWorld(new T.Vector3(0,0,-fan.position.z*.99));air.root.worldToLocal(p);
          this._heatAnchors.push({p,r:Math.max(.25,new T.Box3().setFromObject(fan).getSize(new T.Vector3()).length()*.24)});
        }
      });
      this._heatAnchors=this._heatAnchors.slice(0,4);
    }
    this._heat.visible=this.mode!==1&&!f.crashed&&(f.throttle??0)>.15&&this._heatAnchors.length>0;
    if(!this._heat.visible)return;
    for(let i=0;i<32;i++){
      const anchor=this._heatAnchors[Math.floor(i/8)];
      if(anchor){
        const phase=(i%8/8+this._heatTime*.7)%1,r=anchor.r*(1+phase*.9);
        this._dummy.position.copy(anchor.p);this._dummy.position.z+=phase*(2.8+anchor.r*2);
        this._dummy.position.x+=Math.sin(this._heatTime*11+i)*.025*phase;
        this._local(this._dummy.position,f);this._dummy.quaternion.copy(f.quat);
        this._dummy.scale.set(r,r*(.92+.08*Math.sin(this._heatTime*9+i)),r);
      }else{this._dummy.position.set(0,-1e8,0);this._dummy.scale.setScalar(0);}
      this._dummy.updateMatrix();this._heat.setMatrixAt(i,this._dummy.matrix);
    }
    this._heat.instanceMatrix.needsUpdate=true;
    // The particle dummy's orientation must not leak into world-space smoke.
    this._dummy.quaternion.identity();
  }
  _ignore(e) { return !this.allowDrag || e.target?.closest?.('#touchpad,#joyring,.stick,[data-hold],input,select,button,textarea,[data-camera-ignore]'); }
  _down(e) {
    if(this._disposed||this._ignore(e)||this._drag||![1,3,6].includes(this.mode)||(e.pointerType==='mouse'&&e.button!==0))return;
    this._drag={id:e.pointerId,x:e.clientX,y:e.clientY}; this.domElement?.setPointerCapture?.(e.pointerId); e.preventDefault();
  }
  _move(e) {
    if(!this._drag||e.pointerId!==this._drag.id)return;
    if(!this.allowDrag){this._up(e);return;}
    const dx=(e.clientX-this._drag.x)*.005,dy=(e.clientY-this._drag.y)*.005;
    this._drag.x=e.clientX;this._drag.y=e.clientY;
    if(this.mode===1){this._lookYaw-=dx;this._lookPitch=clamp(this._lookPitch-dy,-1.25,1.25);}
    if(this.mode===3){this._yaw-=dx;this._pitch=clamp(this._pitch+dy,-1.36,1.36);}
    if(this.mode===6){this._droneYaw-=dx;this._dronePitch=clamp(this._dronePitch-dy,-1.5,1.5);}
    e.preventDefault();
  }
  _up(e) { if(e.pointerId===this._drag?.id){this._drag=null;try{if(this.domElement?.hasPointerCapture?.(e.pointerId))this.domElement.releasePointerCapture(e.pointerId);}catch{}} }
  _wheel(e) { if(this.mode!==3||this._ignore(e))return;this._zoom=clamp(this._zoom*Math.exp(clamp(e.deltaY,-300,300)*.0015),.32,5);e.preventDefault(); }
  _local(v,f) { return v.applyQuaternion(f.quat).add(f.pos); }
  _floor(p,world) {
    const taxi=world?.taxiSurface?.(p.x,p.z); if(Number.isFinite(taxi))return taxi;
    const runway=world?.runwayAt?.(p.x,p.z);
    if(runway&&Math.abs(p.x-(runway.x||0))<runway.width/2&&Math.abs(p.z-(runway.z||0))<runway.length/2)return runway.y??0;
    const h=world?.terrainHeight?.(p.x,p.z); return Number.isFinite(h)?h:-Infinity;
  }
  _touchdown(f,air,world) {
    if(this._flight!==f){this._flight=f;this._wasGround=!!f.onGround;}
    if(!this._wasGround&&f.onGround&&!f.crashed&&(f.gear>.5||f.config?.fixedGear)&&(f.speed??f.vel?.length()??0)>6){
      this._serial++;
      const h=f.config?.gearHeight??Math.max(1.3,air.span*.09),x=air.span*(f.id==='c172'?.0945:.068),z=air.length*(f.id==='c172'?.052:.035);
      const contacts=[];
      air.root?.updateMatrixWorld(true);
      air.root?.traverse(o=>{
        if(o.name!=='wheel'||!Number.isFinite(o.userData.wheelRadius))return;
        const center=o.getWorldPosition(new T.Vector3()),local=air.root.worldToLocal(center.clone());
        if(local.z< -air.length*.1)return; // Exclude the nose axle.
        center.y-=o.userData.wheelRadius-.12;contacts.push(center);
      });
      if(!contacts.length)for(const side of [-1,1])contacts.push(this._local(new T.Vector3(side*x,-h+.12,z),f));
      const perWheel=Math.max(3,Math.min(18,Math.floor(36/contacts.length)));
      for(const contact of contacts){
        const floor=this._floor(contact,world); if(Number.isFinite(floor)&&Math.abs(floor-contact.y)<h+1)contact.y=floor+.13;
        for(let i=0;i<perWheel;i++){
          const p=this._particles[this._emitted++%64],a=i*2.39996;
          p.age=0;p.life=1.6+(i%7)*.1;p.size=Math.max(.12,air.span*.008)*(1+(i%3)*.25);p.p.copy(contact);
          p.v.set(Math.cos(a)*1.2,.8+(i%4)*.25,Math.sin(a)*1.2).addScaledVector(f.vel??this._v.set(0,0,0),.025);
        }
      }
    }
    this._wasGround=!!f.onGround;
  }
  _particlesStep(dt) {
    let count=0;
    for(let i=0;i<this._particles.length;i++){
      const p=this._particles[i];p.age+=dt;
      if(p.age<p.life){count++;p.p.addScaledVector(p.v,dt);this._dummy.position.copy(p.p);const fade=1-p.age/p.life;this._dummy.scale.setScalar(p.size*(1+p.age*3)*Math.min(1,fade*4));}
      else {this._dummy.position.set(0,-1e8,0);this._dummy.scale.setScalar(0);}
      this._dummy.updateMatrix();this._smoke.setMatrixAt(i,this._dummy.matrix);
    }
    this._smoke.instanceMatrix.needsUpdate=true;this._smoke.visible=count>0&&this.mode!==1;
  }
  update(dt,flight,air,{world,airport,input,held,allowDrag=true,remote,remoteSize}={}) {
    if(this._disposed||!flight?.pos||!flight?.quat||!air)return;
    dt=Number.isFinite(dt)?clamp(dt,0,.25):0;this.allowDrag=allowDrag;
    if(!allowDrag&&this._drag)this._up({pointerId:this._drag.id});
    this._touchdown(flight,air,world);this._particlesStep(dt);
    this._heatStep(dt,flight,air);
    const c=this.camera,span=air.span||12,length=air.length||12;
    if(air.root)air.root.visible=this.mode!==1;
    c.up.copy(Y);this._window.visible=this.mode===2;
    if(this.mode===1){
      this._lens(.035,61);c.position.copy(air.eye).applyQuaternion(flight.quat).add(flight.pos);
      this._euler.set(-DOWN+this._lookPitch,this._lookYaw,0,'YXZ');this._q.setFromEuler(this._euler);c.quaternion.copy(flight.quat).multiply(this._q);
    }else if(this.mode===2){
      this._lens(.04,66);
      const radius=Math.max(.55,span*.048);
      const windowY=Math.max(.32,radius*.24),windowZ=-length*.12;
      if(this._windowAir!==air){
        this._windowAir=air;this._windowX=radius*1.12;
        if(air.root){
          air.root.updateMatrixWorld(true);
          const origin=this._local(new T.Vector3(span,windowY,windowZ),flight);
          const direction=new T.Vector3(-1,0,0).applyQuaternion(flight.quat);
          const hits=new T.Raycaster(origin,direction,0,span).intersectObject(air.root,true);
          if(hits.length){const p=air.root.worldToLocal(hits[0].point.clone());this._windowX=p.x+.07;}
        }
      }
      c.position.copy(this._local(this._v.set(this._windowX,windowY,windowZ),flight));
      this._target.copy(this._local(this._v.set(span*.34,-span*.032,length*.04),flight));
      c.up.set(0,1,0).applyQuaternion(flight.quat);c.lookAt(this._target);
      this._window.position.copy(c.position);this._window.quaternion.copy(c.quaternion);
    }else if(this.mode===3){
      this._lens(.35,58);
      const heading=Number.isFinite(flight.heading)?flight.heading:(flight.hdg||0)*Math.PI/180;
      const distance=Math.max(span*1.35,length*1.4)*this._zoom*Math.max(1,1.15/c.aspect);
      this._v.set(Math.sin(this._yaw-heading)*Math.cos(this._pitch),Math.sin(this._pitch),Math.cos(this._yaw-heading)*Math.cos(this._pitch)).multiplyScalar(distance);
      c.position.copy(flight.pos).add(this._v);c.position.y=Math.max(c.position.y,this._floor(c.position,world)+.7);
      this._target.copy(this._local(this._v.set(0,span*.04,-length*.08),flight));c.lookAt(this._target);
    }else if(this.mode===4){
      const target=remote?.isVector3?remote:flight.pos,a=nearestAirport(target);
      c.position.set(a.tower.x,a.tower.y,a.tower.z);this._target.copy(target);c.lookAt(this._target);
      const dist=c.position.distanceTo(target),fit=(remote?.isVector3&&remoteSize>0?remoteSize:Math.max(span,length))*1.45/Math.max(.5,c.aspect);
      this._lens(.35,clamp(2*Math.atan(fit/Math.max(1,dist))/T.MathUtils.DEG2RAD,1.5,68));
    }else if(this.mode===5){
      this._lens(.08,76);const h=flight.config?.gearHeight??Math.max(1.3,span*.09);
      c.position.copy(this._local(this._v.set(span*.13,-h*.72,length*.24),flight));
      c.position.y=Math.max(c.position.y,this._floor(c.position,world)+.25);
      this._target.copy(this._local(this._v.set(span*.055,-h*.85,-length*.07),flight));
      c.up.set(0,1,0).applyQuaternion(flight.quat);c.lookAt(this._target);
    }else if(this.mode===6){
      this._lens(.35,58);
      if(!this._droneReady){c.position.copy(flight.pos).add(this._v.set(span*.8,span*.5,length));c.lookAt(flight.pos);this._euler.setFromQuaternion(c.quaternion,'YXZ');this._droneYaw=this._euler.y;this._dronePitch=this._euler.x;this._droneReady=true;}
      const has=k=>held?.has?.(k)||!!held?.[k];
      const side=Number(!!has('ArrowRight'))-Number(!!has('ArrowLeft')),forward=Number(!!has('ArrowUp'))-Number(!!has('ArrowDown'));
      this._v.set(side,0,-forward);if(this._v.lengthSq()>1)this._v.normalize();
      this._v.applyAxisAngle(Y,this._droneYaw);this._v.y=Number(!!has('PageUp'))-Number(!!has('PageDown'));
      c.position.addScaledVector(this._v,dt*(has('ShiftLeft')||has('ShiftRight')?90:30));
      c.position.y=Math.max(c.position.y,this._floor(c.position,world)+.5);
      this._euler.set(this._dronePitch,this._droneYaw,0,'YXZ');c.quaternion.setFromEuler(this._euler);
    }
    c.updateMatrixWorld();this._publish();
  }
  dispose() {
    if(this._disposed)return;this._disposed=true;
    for(const [name,fn] of Object.entries(this._handlers))this.domElement?.removeEventListener(name,fn);
    this._window.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});this.scene.remove(this._window,this._smoke);
    this.scene.remove(this._heat);this._heat.geometry.dispose();this._heat.material.dispose();
    this._smoke.geometry.dispose();this._smoke.material.dispose();this._drag=null;
  }
}
