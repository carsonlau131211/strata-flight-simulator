import * as T from 'three';

// Fictional arcade ground services, not operational guidance. North is local -Z.
const UP = new T.Vector3(0, 1, 0), TAU = Math.PI * 2;
const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
const clamp = T.MathUtils.clamp;
const mat = (color, extra = {}) => new T.MeshStandardMaterial({color, roughness:.48, metalness:.2, ...extra});
function box(parent, size, material, p = [0,0,0]) {
  const m = new T.Mesh(new T.BoxGeometry(...size), material); m.position.set(...p);
  m.castShadow = m.receiveShadow = true; parent.add(m); return m;
}
function group(parent, name) { const g = new T.Group(); g.name = name; parent.add(g); return g; }
function cylinder(parent, radius, height, material, p) {
  const m = new T.Mesh(new T.CylinderGeometry(radius,radius,height,12),material);
  m.position.set(...p); m.castShadow = true; parent.add(m); return m;
}
function beam(parent, material, thickness=.1) { return box(parent,[thickness,1,thickness],material); }
function link(m,a,b) { const d = b.clone().sub(a); m.position.copy(a).add(b).multiplyScalar(.5); m.scale.y = d.length(); m.quaternion.setFromUnitVectors(UP,d.normalize()); }

export class GroundService {
  constructor(scene) {
    this.scene = scene; this.root = group(scene,'ground-service'); this.root.visible = false;
    this._m = {white:mat(0xe7efef),steel:mat(0x697d86,{metalness:.7}),dark:mat(0x172c36),
      glass:mat(0x8ed9e5,{transparent:true,opacity:.34,roughness:.12,depthWrite:false,side:T.DoubleSide}),
      yellow:mat(0xffc42d),rubber:mat(0x141e25,{roughness:.92}),teal:mat(0x028d95),
      orange:mat(0xf78e40),lamp:mat(0xffc42d,{emissive:0xffa300,emissiveIntensity:1.5}),skin:mat(0xb97b53)};
    this._wheelMeshes = []; this._createBridge();
    this.tugRoot = this._createVehicle('yellow-tug',this._m.yellow,3.2,4.6);
    box(this.tugRoot,[2.9,.16,1.4],this._m.dark,[0,1.8,1]);
    this.towbar = beam(this.tugRoot,this._m.steel,.13);
    this.driver = group(this.tugRoot,'waving-driver');
    box(this.driver,[.48,.75,.4],this._m.orange,[.7,1.7,.9]);
    cylinder(this.driver,.19,.35,this._m.skin,[.7,2.25,.9]);
    this.waveArm = box(this.driver,[.15,.65,.15],this._m.orange,[1,2,.9]);
    this.cateringRoot = this._createVehicle('catering-truck',this._m.teal,2.8,5.6);
    this.lift = group(this.cateringRoot,'catering-lift');
    box(this.lift,[2.65,2.6,3.9],this._m.white,[0,1.4,.6]);
    box(this.lift,[2.7,.12,4.4],this._m.teal,[0,.03,.6]);
    box(this.lift,[.04,1.85,2.5],this._m.teal,[-1.35,1.5,.6]);
    this.foodDoor = box(this.lift,[.08,2.2,1.9],this._m.white,[-1.38,1.5,-.7]);
    this.scissors = Array.from({length:4},()=>beam(this.cateringRoot,this._m.steel,.13));
    this.baggageRoot = this._createVehicle('baggage-conveyor',this._m.orange,2,4);
    this.belt = group(this.baggageRoot,'moving-belt'); this.belt.position.set(0,1,0);
    box(this.belt,[1.45,.2,7.5],this._m.dark,[0,0,-1]);
    for (const x of [-.82,.82]) box(this.belt,[.08,.22,7.6],this._m.steel,[x,.1,-1]);
    this.bags = [];
    for(let i=0;i<4;i++) { const b=box(this.belt,[.65,.52,.65],i%2?this._m.teal:this._m.yellow); this.bags.push(b); }
    this.cart = group(this.baggageRoot,'luggage-trailer');
    box(this.cart,[2.5,.22,2.8],this._m.steel,[0,.55,4.4]);
    for(let i=0;i<6;i++)box(this.cart,[.68,.6,.6],i%2?this._m.teal:this._m.yellow,[(i%3-1)*.75,1,4+(i>2?.8:0)]);
    for(const x of [-1.2,1.2]) for(const z of [3.6,5.2])this._wheel(this.cart,x,z,.38);
    box(this.baggageRoot,[.1,.1,2],this._m.steel,[0,.48,2.7]);
    this._s = {bridge:'retracted',tug:'idle',vehicle:'idle',steer:0,status:'地勤待命',locked:false};
    this._carts = {catering:{root:this.cateringRoot,phase:'idle',progress:0,timer:0},baggage:{root:this.baggageRoot,phase:'idle',progress:0,timer:0}};
    this._attached = false; this._push = false; this._speed = 0; this._bridgeProgress = 0; this._clock = 0;
  }
  _wheel(parent,x,z,r=.45) {
    const wheel = cylinder(parent,r,.24,this._m.rubber,[x,r,z]); wheel.rotation.z=Math.PI/2;
    const hub = cylinder(parent,r*.45,.255,this._m.steel,[x,r,z]); hub.rotation.z=Math.PI/2;
    this._wheelMeshes.push(wheel); return wheel;
  }
  _createVehicle(name,color,width,length) {
    const g = group(this.root,name);
    box(g,[width,.65,length],color,[0,.9,0]);
    box(g,[width*.8,1.1,1.2],color,[0,1.5,-length*.3]);
    box(g,[width*.82,.66,.04],this._m.glass,[0,1.75,-length*.3-.61]);
    for(const x of [-width*.42,width*.42])for(const z of [-length*.32,length*.32])this._wheel(g,x,z);
    for(const x of [-width*.34,width*.34])box(g,[.25,.16,.08],this._m.lamp,[x,.9,-length/2-.02]);
    const beacon = cylinder(g,.15,.22,this._m.lamp,[0,2.22,-length*.3]); beacon.name='amber-beacon';
    return g;
  }
  _createBridge() {
    const m=this._m; this.bridgeRoot=group(this.root,'telescoping-glass-jetway');
    this.bridgeBase=group(this.bridgeRoot,'gate-rotunda');
    cylinder(this.bridgeBase,2.7,.3,m.steel,[0,.2,0]);
    cylinder(this.bridgeBase,.65,3,m.white,[0,1.7,0]);
    box(this.bridgeBase,[4.2,3,4.2],m.white,[0,4.2,0]);
    box(this.bridgeBase,[4.3,1.8,.05],m.glass,[0,4.4,2.13]);
    this.tunnels=[];
    for(let i=0;i<3;i++) {
      const g=group(this.bridgeRoot,`glass-telescope-${i}`);
      const w=3.6-i*.22;
      box(g,[1,.18,w],m.steel,[0,-1.45,0]); box(g,[1,.16,w],m.white,[0,1.45,0]);
      for(const z of [-w/2,w/2]) {
        box(g,[1,2.65,.035],m.glass,[0,0,z]);
        box(g,[1,.12,.07],m.steel,[0,.3,z]);
        for(const x of [-.48,0,.48])box(g,[.025,2.7,.05],m.white,[x,0,z]);
      }
      this.tunnels.push(g);
    }
    this.bridgeCab=group(this.bridgeRoot,'port-door-docking-cab');
    box(this.bridgeCab,[2.3,.16,3.7],m.steel,[0,-1.42,0]);
    box(this.bridgeCab,[2.3,.16,3.7],m.white,[0,1.4,0]);
    for(const z of [-1.8,1.8])box(this.bridgeCab,[2.3,2.65,.045],m.glass,[0,0,z]);
    for(const z of [-1.7,1.7])box(this.bridgeCab,[.4,2.9,.22],m.dark,[1.12,0,z]);
    this.bridgeLeg=beam(this.bridgeRoot,m.steel,.35);
    this.bridgeFoot=box(this.bridgeRoot,[2,.25,4],m.steel);
  }
  reset(f,air,airport,spawn) {
    this.f=f; this.air=air; this.airport=airport; this.spawn=spawn;
    this.root.visible=!!airport?.gate&&airport.id!=='carrier';
    if(airport?.gate)this.root.position.set(airport.gate.x,airport.y,airport.gate.z);
    this.length=Math.max(8,Number(air?.length)||25); this.span=Math.max(8,Number(air?.span)||25);
    this.radius=clamp(this.length*.052,.58,4.2);
    this._base=new T.Vector3(-Math.max(20,this.span*.56),5,-this.length*.33);
    this.bridgeBase.position.copy(this._base).setY(0);
    this._s={bridge:'retracted',tug:'idle',vehicle:'idle',steer:0,status:'地勤待命',locked:false};
    this._attached=this._push=false; this._speed=0; this._bridgeProgress=0; this._clock=0;
    this._lockHeading=f?.heading||0;
    this.tugRoot.position.copy(this._park('tug')); this.tugRoot.rotation.set(0,0,0);
    this.towbar.visible=false;
    for(const [key,c]of Object.entries(this._carts)) {c.phase='idle';c.progress=0;c.timer=0;c.root.position.copy(this._park(key));c.root.rotation.set(0,0,0);}
    this.lift.position.y=1; this.belt.rotation.x=0;this.foodDoor.rotation.y=0;this.waveArm.rotation.z=0;
    for(const c of Object.values(this._carts))c.deploy=0;
    this._renderBridge(); return this.state;
  }
  _park(key) {
    return key==='tug'?new T.Vector3(-12,0,-this.length*.65-15):new T.Vector3(this.span*.6+12,0,key==='catering'?-this.length*.55-12:this.length*.45+10);
  }
  _point(x,y,z) {
    return new T.Vector3(x,y,z).applyAxisAngle(UP,-(this.f?.heading||0)).add(this.f.pos).sub(this.root.position);
  }
  _door() { return this.air?.doorPort?.isVector3?this.air.doorPort.clone().applyAxisAngle(UP,-this.f.heading).add(this.f.pos).sub(this.root.position):this._point(-this.radius, .45, -this.length*.33); }
  _nose() {return this._point(0,-(this.f.config?.gearHeight||2)+.65,-this.length*.36);}
  _tugTarget() {return this._point(0,-(this.f.config?.gearHeight||2),-this.length*.36-4.1);}
  _eligible(gateOnly=true) {
    const f=this.f,a=this.airport;
    return !!(f&&a?.gate&&a.id!=='carrier'&&!f.crashed&&f.onGround&&f.gear>.95&&Math.abs(f.pos.y-(a.y+(f.config?.gearHeight||2)))<1.3&&
      Math.hypot(f.pos.x-a.gate.x,f.pos.z-a.gate.z)<(gateOnly?14:110));
  }
  _quiet() {return (this.f.throttle||0)<=.035&&!this.f.afterburner&&(this.f.vel?.length()||0)<.35;}
  _say(text) {this._s.status=text;return text;}
  command(key) {
    if(!['bridge','catering','baggage','call','straight','left','right','stop','disconnect'].includes(key))return this._say('未知地勤指令');
    if(!this.f||!this.airport)return this._say('請先選擇停機位');
    if(this.airport.id==='carrier')return this._say('航艦甲板不提供空橋、餐飲、行李或拖車服務');
    if(key==='bridge'&&['docked','extending'].includes(this._s.bridge)) {this._s.bridge='retracting';return this._say('空橋撤離中，請保持停車');}
    if((key==='catering'||key==='baggage')&&this._carts[key].phase!=='idle') {this._carts[key].phase='returning';this._carts[key].progress=0;return this._say(key==='catering'?'餐飲車撤離中':'行李車撤離中');}
    if(key==='disconnect') {
      if(this._s.tug==='idle'||this._s.tug==='departing')return this._say('拖車尚未連接');
      this._push=false;this._speed=0;if(this._eligible(false)){this.f.vel.set(0,0,0);this.f.brake=true;}this._attached=false;this.towbar.visible=false;
      this._s.tug='departing';this._s.steer=0;this._refreshLock();
      return this._say('拖車已脫離，地勤揮手道別');
    }
    if(key==='stop') {
      this._push=false;this._speed=0;
      if(this._attached&&this._eligible(false)) {this.f.vel.set(0,0,0);this._s.tug='stopped';this.f.brake=true;return this._say('後推已停止，拖車仍連接');}
      if(this._s.tug==='approaching'){this._s.tug='departing';return this._say('已取消拖車呼叫');}
      return this._say('拖車待命，飛機未由地勤控制');
    }
    if(['straight','left','right'].includes(key)) {
      if(!this._attached||!this._eligible(false))return this._say('請先呼叫並連接拖車');
      if(this._s.bridge!=='retracted'||Object.values(this._carts).some(c=>c.phase!=='idle'))return this._say('請先撤離空橋及服務車');
      if((this.f.throttle||0)>.035||this.f.afterburner)return this._say('後推鎖定：請將引擎推力歸零');
      this._s.steer=key==='left'?-1:key==='right'?1:0;this._push=true;this._s.tug='pushing';this.f.brake=false;
      return this._say(key==='left'?'後推中：機尾向左':key==='right'?'後推中：機尾向右':'直線後推中');
    }
    if(!this._eligible())return this._say('服務不可用：請在所選停機位停妥，飛行中不會移動飛機');
    if(!this._quiet())return this._say('地勤安全鎖：請先停車並將引擎推力歸零');
    if(Math.abs(wrap(this.f.heading))>.18)return this._say('請在停機位朝北停妥後再呼叫服務');
    if(key==='call') {
      if(this._s.bridge!=='retracted'||Object.values(this._carts).some(c=>c.phase!=='idle'))return this._say('請先撤離空橋及服務車，再呼叫拖車');
      if(this._s.tug!=='idle')return this._say('拖車已在服務中');
      this._lockHeading=this.f.heading;this._s.tug='approaching';this._refreshLock();return this._say('黃色拖車正駛向前起落架');
    }
    if(this._s.tug!=='idle')return this._say('拖車服務期間不可接駁空橋或服務車');
    this._lockHeading=this.f.heading;
    if(key==='bridge') {this._s.bridge='extending';this._refreshLock();return this._say('玻璃空橋伸展至前方左側艙門');}
    this._carts[key].phase='approaching';this._carts[key].timer=0;this._refreshLock();
    return this._say(key==='catering'?'餐飲升降車正駛向右側艙門':'行李輸送車正駛向貨艙');
  }
  _refreshLock() {
    this._s.vehicle=Object.entries(this._carts).filter(([,c])=>c.phase!=='idle').map(([k,c])=>`${k}:${c.phase}`).join(',')||'idle';
    this._s.locked=this._eligible(false)&&(this._s.bridge!=='retracted'||this._attached||this._s.tug==='approaching'||Object.values(this._carts).some(c=>c.phase!=='idle'));
  }
  _travel(g,target,dt,speed) {
    const d=target.clone().sub(g.position);d.y=0;const distance=d.length();
    if(distance<.04){g.position.copy(target);return true;}
    g.rotation.y=Math.atan2(-d.x,-d.z);g.position.addScaledVector(d,Math.min(distance,speed*dt)/distance);g.position.y=0;
    return distance<=speed*dt;
  }
  _renderBridge() {
    if(!this.f)return;
    const door=this._door(), base=this._base.clone();base.y=Math.max(3,door.y);
    const end=base.clone().lerp(door,this._bridgeProgress);
    if(this._bridgeProgress<.02)end.x+=4;
    const d=end.clone().sub(base),len=Math.max(4,d.length()),yaw=Math.atan2(-d.z,d.x);
    for(let i=0;i<3;i++) {const g=this.tunnels[i];g.position.copy(base).addScaledVector(d,(i+.5)/3);g.rotation.y=yaw;g.scale.x=len/3+.8;}
    this.bridgeCab.position.copy(end);this.bridgeCab.rotation.y=-(this.f.heading||0);
    this.bridgeFoot.position.copy(end).setY(.25);
    link(this.bridgeLeg,end.clone().setY(.5),end.clone().setY(Math.max(.6,end.y-1.4)));
    this.bridgeCab.visible=true;
    this.root.userData.bridgeProgress=this._bridgeProgress;
    this.root.userData.doorTarget=door.toArray();this.root.userData.bridgeEnd=end.toArray();
  }
  _renderCarts(dt) {
    for(const [key,c]of Object.entries(this._carts)) {
      const target=this._point(this.radius+2, -(this.f.config?.gearHeight||2), key==='catering'?-this.length*.33:-this.length*.08);
      if(c.phase==='approaching') {
        // Follow a dogleg outside the wing before moving inward to the forward fuselage.
        const side=this._point(this.span*.62+9,-(this.f.config?.gearHeight||2),-this.length*.6-9);
        const forward=this._point(this.radius+2,-(this.f.config?.gearHeight||2),-this.length*.6-9);
        const route=c.progress===0?side:c.progress===1?forward:target;
        if(this._travel(c.root,route,dt,3.2)) {c.progress++;if(c.progress>=3){c.phase='servicing';c.progress=0;c.root.rotation.y=-this.f.heading;}}
      } else if(c.phase==='servicing') {
        c.timer+=dt;
        if(c.timer>16)c.phase='returning';
      } else if(c.phase==='returning') {
        // Back out ahead of the wing, then return outside its span.
        const forward=this._point(this.radius+2,-(this.f.config?.gearHeight||2),-this.length*.6-9);
        const side=this._point(this.span*.62+9,-(this.f.config?.gearHeight||2),-this.length*.6-9);
        const route=c.progress===0?forward:c.progress===1?side:this._park(key);
        if(this._travel(c.root,route,dt,3.5)){c.progress++;if(c.progress>=3){c.phase='idle';c.progress=0;c.timer=0;this._say(key==='catering'?'餐飲補給完成，車輛已撤離':'行李裝卸完成，車輛已撤離');}}
      }
      const working=c.phase==='servicing';
      const desired=working?1:0;c.deploy??=0;c.deploy=T.MathUtils.damp(c.deploy,desired,2,dt);
      if(key==='catering') {
        const h=1+c.deploy*Math.max(0,this._door().y-2.6);this.lift.position.y=h;
        this.foodDoor.rotation.y=c.deploy*-Math.PI*.48;
        for(let i=0;i<4;i++){const x=i<2?-1.05:1.05,s=i%2?1:-1;link(this.scissors[i],new T.Vector3(x,1,-1.3*s),new T.Vector3(x,h+.1,1.3*s));}
      } else {
        this.belt.rotation.x=-c.deploy*.32;
        for(let i=0;i<this.bags.length;i++){const b=this.bags[i];b.position.set(i%2?.25:-.25,.43,-4.1+((i*1.6+(working?this._clock*1.5:0))%6.4));}
      }
    }
  }
  step(dt,f) {
    if(f!==this.f||!this.root.visible||!Number.isFinite(dt)||dt<=0)return false;
    dt=Math.min(dt,.25);this._clock+=dt;
    if(!this._eligible(false)) {
      if(this._attached||this._s.tug==='approaching'||['extending','docked'].includes(this._s.bridge)||Object.values(this._carts).some(c=>['approaching','servicing'].includes(c.phase))){this._push=false;this._attached=false;this._speed=0;this._s.tug='departing';this.towbar.visible=false;
        if(this._s.bridge!=='retracted')this._s.bridge='retracting';
        for(const c of Object.values(this._carts))if(c.phase!=='idle'){c.phase='returning';c.progress=2;}
        this._say('已取消地勤：飛機離開服務範圍');}
      this._refreshLock();this._s.locked=false;
    }
    if(this._s.bridge==='extending'){this._bridgeProgress=Math.min(1,this._bridgeProgress+dt*.22);if(this._bridgeProgress===1){this._s.bridge='docked';this._say('空橋已接駁，引擎與移動已鎖定');}}
    if(this._s.bridge==='retracting'){this._bridgeProgress=Math.max(0,this._bridgeProgress-dt*.25);if(this._bridgeProgress===0){this._s.bridge='retracted';this._say('空橋已完全撤離');}}
    this._renderBridge();this._renderCarts(dt);
    if(this._s.tug==='approaching'&&this._eligible()) {
      if(this._travel(this.tugRoot,this._tugTarget(),dt,3.2)){this._attached=true;this._s.tug='connected';this.towbar.visible=true;this._say('拖車已連接，可選擇直線或左右後推');}
    }
    if(this._s.tug==='departing') {
      this.waveArm.rotation.z=-.8+Math.sin(this._clock*7)*.45;
      if(this._travel(this.tugRoot,this._park('tug'),dt,3.4)){this._s.tug='idle';this.waveArm.rotation.z=0;}
    }
    this._refreshLock();const take=this._s.locked&&this._eligible(false);
    if(take) {
      // Ground equipment is a hard engine interlock; caller must skip f.update when true.
      f.throttle=0;f.afterburner=false;f.augment=0;f.gear=1;f.onGround=true;f.stall=false;f.pitch=0;f.roll=0;
      const old=f.pos.clone();
      if(this._attached&&this._push) {
        this._speed=Math.min(2.1,this._speed+dt*.7);
        // Reverse bicycle approximation: tail-left = negative world X at heading zero.
        const wheelbase=Math.max(5,this.length*.46);
        f.heading=wrap(f.heading-this._s.steer*this._speed/wheelbase*.58*dt);
        f.vel.set(-Math.sin(f.heading)*this._speed,0,Math.cos(f.heading)*this._speed);
        f.pos.addScaledVector(f.vel,dt);this._lockHeading=f.heading;
        if(Math.hypot(f.pos.x-this.airport.gate.x,f.pos.z-this.airport.gate.z)>Math.min(90,this.airport.length*.18)) {
          this._push=false;this._speed=0;f.vel.set(0,0,0);f.brake=true;this._s.tug='stopped';this._say('已到達後推範圍邊界，請脫離拖車');
        }
      } else {f.heading=this._lockHeading;f.vel.set(0,0,0);f.brake=true;this._speed=0;}
      f.pos.y=this.airport.y+(f.config?.gearHeight||2);f.distance=(f.distance||0)+f.pos.distanceTo(old);
      f._old?.copy(old);f._time=(f._time||0)+dt;
      if(f._orientation)f._orientation();else if(f.quat)f.quat.setFromEuler(new T.Euler(0,-f.heading,0,'YXZ'));
      if(f._telemetry)f._telemetry();else {f.speed=f.vel.length();f.hdg=(f.heading*180/Math.PI+360)%360;f.ias=f.speed*1.94384449;f.altitude=f.pos.y*3.2808399;f.vs=0;}
      f.info=this._s.status;
    }
    if(this._attached) {
      this.tugRoot.position.copy(this._tugTarget());this.tugRoot.rotation.y=-f.heading;
      const nose=this._nose().sub(this.tugRoot.position).applyAxisAngle(UP,f.heading);
      link(this.towbar,new T.Vector3(0,.65,1.9),nose);
    }
    for(const wheel of this._wheelMeshes)wheel.rotation.x+=dt*(this._push?this._speed/.45:1.8);
    this.root.userData.ground={...this.state,attached:this._attached,speed:this._speed,catering:this._carts.catering.phase,baggage:this._carts.baggage.phase};
    return take;
  }
  get state() {this._refreshLock();return {...this._s};}
  dispose() {
    this.scene.remove(this.root);const geometries=new Set(),materials=new Set();
    this.root.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);});
    geometries.forEach(g=>g.dispose());materials.forEach(m=>m.dispose());
  }
}
