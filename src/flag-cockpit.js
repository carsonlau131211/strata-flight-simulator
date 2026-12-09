import * as T from 'three';
import { AIRPORTS, ENGINES, airportBy } from './atlas.js';

// Fictional entertainment instruments, not certified avionics or operational guidance.
// Root origin is the pilot's eye. The camera module owns its near/FOV/free-look.
const DEG = 180 / Math.PI, NM = 1852, FT = 3.2808399;
const clamp = T.MathUtils.clamp;
const number = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;
const wrap = v => ((v % 360) + 360) % 360;
const C = { bg:'#07131d', ink:'#e6f4ff', muted:'#94afc2', green:'#6effac', cyan:'#67deff', amber:'#ffd368', red:'#ff656b' };
const FONT = '"Noto Sans TC", "Microsoft JhengHei", sans-serif';
function text(c, s, x, y, size = 25, color = C.ink, align = 'left') {
  c.font = `600 ${Math.round(size*1.14)}px ${FONT}`; c.textAlign = align; c.textBaseline = 'middle';
  c.fillStyle = color; c.fillText(String(s), x, y);
}
function line(c, x, y, X, Y, color = C.ink, width = 3) {
  c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.moveTo(x,y); c.lineTo(X,Y); c.stroke();
}
function diamond(c, x, y, r, color, filled = false) {
  c.beginPath(); c.moveTo(x,y-r); c.lineTo(x+r,y); c.lineTo(x,y+r); c.lineTo(x-r,y); c.closePath();
  c.strokeStyle = color; c.fillStyle = color; c.lineWidth = 3; filled ? c.fill() : c.stroke();
}
function circle(c,x,y,r,color,filled=false) {
  c.beginPath(); c.arc(x,y,r,0,Math.PI*2); c.strokeStyle=color; c.fillStyle=color; c.lineWidth=3; filled?c.fill():c.stroke();
}
function base(c, title, right) {
  c.clearRect(0,0,1024,1024); c.fillStyle=C.bg; c.fillRect(0,0,1024,1024);
  c.fillStyle='#122634'; c.fillRect(0,0,1024,70);
  text(c,title,30,35,29,C.cyan); text(c,right,994,35,26,C.ink,'right');
}
function tape(c, x, value, step, scale, label, selected) {
  const y=485, top=190, h=570, w=164;
  c.fillStyle='#142b3a'; c.fillRect(x,top,w,h);
  c.save(); c.beginPath(); c.rect(x,top,w,h); c.clip();
  const range=h/(2*scale);
  for(let v=Math.floor((value-range)/step)*step; v<=value+range; v+=step) {
    if(v<0 && label==='IAS') continue;
    const yy=y+(value-v)*scale;
    line(c,x+w-22,yy,x+w,yy,C.muted,2); text(c,Math.round(v),x+w-30,yy,27,C.ink,'right');
  }
  if(Number.isFinite(selected)) {
    const yy=clamp(y+(value-selected)*scale,top+8,top+h-8);
    diamond(c,x+w-5,yy,13,C.cyan,true);
  }
  c.restore();
  c.fillStyle='#020a10'; c.fillRect(x-3,y-34,w+6,68); c.strokeStyle=C.ink; c.lineWidth=3; c.strokeRect(x-3,y-34,w+6,68);
  text(c,Math.round(value),x+w/2,y,38,C.ink,'center'); text(c,label,x+w/2,155,26,C.cyan,'center');
}

export class GlassCockpit {
  constructor(scene) {
    if(!scene?.add) throw new TypeError('GlassCockpit requires a Three.js scene');
    this.scene=scene; this.root=new T.Group(); this.root.name='STRATA GlassCockpit'; this.root.visible=false;
    this.root.userData.camera={near:0.035,fov:61,pitch:-5/DEG,eyeLocal:[0,0,0],forward:[0,0,-1]};
    this._disposed=false; this._clock=0; this._elapsed=0; this._frames=0; this._wasActive=false; this._id='';
    this._gear=1; this._n1=0; this._lastHeading=null; this._turn=0; this._diagnostics={active:false,frames:0};
    this._tmp=new T.Vector3(); this._geometries=new Set(); this._materials=new Set();
    const material=(color,metalness=0,roughness=.8)=>{
      const m=new T.MeshStandardMaterial({color,metalness,roughness}); this._materials.add(m); return m;
    };
    const dark=material(0x17232e), trim=material(0x334550,.32,.55), black=material(0x080d12), metal=material(0x71818e,.7,.32);
    this._mesh=(geo,mat,x,y,z,parent=this.root)=>{
      this._geometries.add(geo); const m=new T.Mesh(geo,mat); m.position.set(x,y,z); parent.add(m); return m;
    };
    const box=(w,h,d,x,y,z,mat=dark,parent=this.root)=>this._mesh(new T.BoxGeometry(w,h,d),mat,x,y,z,parent);
    // Thick glareshield, inset panel, side walls and centre console leave upper sky open.
    box(2.1,.14,.42,0,-.14,-1.61,black);
    box(2.04,.69,.19,0,-.52,-1.57,dark);
    box(2.18,.12,.62,0,-.89,-1.4,trim);
    box(.19,.66,1.18,-1.10,-.62,-1.11,dark); box(.19,.66,1.18,1.10,-.62,-1.11,dark);
    box(.30,.42,.74,.79,-1.03,-.91,black);
    for(const x of [-1.08,1.08]) {
      const pillar=box(.055,.86,.065,x,.22,-1.65,trim); pillar.rotation.z=x<0?-.24:.24;
    }
    this.screens=[];
    for(const [i,name] of ['PFD','ND','EICAS'].entries()) {
      const x=(i-1)*.655;
      box(.63,.59,.07,x,-.50,-1.43,black);
      const canvas=document.createElement('canvas'); canvas.width=canvas.height=1024;
      canvas.setAttribute('aria-label',`STRATA ${name} 即時儀表`);
      const ctx=canvas.getContext('2d',{alpha:false});
      if(!ctx) throw new Error('GlassCockpit requires a working Canvas2D context');
      const texture=new T.CanvasTexture(canvas); texture.colorSpace=T.SRGBColorSpace;
      texture.generateMipmaps=false; texture.minFilter=T.LinearFilter; texture.magFilter=T.LinearFilter;
      const mat=new T.MeshBasicMaterial({map:texture,toneMapped:false}); this._materials.add(mat);
      const mesh=this._mesh(new T.PlaneGeometry(.606,.551),mat,x,-.49,-1.355);
      mesh.name=`glass-${name}`; this.screens.push({name,canvas,ctx,texture,mesh});
      for(const sx of [-1,1]) {
        const knob=this._mesh(new T.CylinderGeometry(.020,.020,.025,12),metal,x+sx*.27,-.808,-1.38);
        knob.rotation.x=Math.PI/2;
      }
    }
    // A proper column-mounted moving yoke; light aircraft/airshow variant has a stick.
    this.yoke=new T.Group(); this.yoke.position.set(-.60,-.86,-1.16); this.root.add(this.yoke);
    const column=this._mesh(new T.CylinderGeometry(.026,.033,.37,12),metal,0,-.12,0,this.yoke);
    column.rotation.x=.58;
    box(.27,.035,.035,0,.065,-.105,black,this.yoke);
    for(const x of [-.14,.14]) {
      const grip=box(.048,.15,.056,x,.10,-.105,black,this.yoke); grip.rotation.z=x<0?-.18:.18;
    }
    box(.072,.062,.043,0,.065,-.092,trim,this.yoke);
    this.stick=new T.Group(); this.stick.position.copy(this.yoke.position); this.root.add(this.stick);
    this._mesh(new T.CylinderGeometry(.019,.025,.24,12),metal,0,-.04,0,this.stick);
    box(.055,.11,.07,0,.11,0,black,this.stick);
    this.thrustLevers=[];
    for(let i=0;i<4;i++) {
      const lever=new T.Group(); lever.position.set(.68+i*.065,-.86,-.85); this.root.add(lever);
      box(.016,.15,.021,0,.045,0,metal,lever); box(.048,.035,.047,0,.12,0,black,lever); this.thrustLevers.push(lever);
    }
    // Detented flap selector and gear handle are separate, moving physical controls.
    this.flapLever=new T.Group(); this.flapLever.position.set(.97,-.81,-1.15); this.root.add(this.flapLever);
    box(.016,.10,.022,0,0,0,metal,this.flapLever); box(.055,.032,.032,0,.058,0,trim,this.flapLever);
    this.gearHandle=new T.Group(); this.gearHandle.position.set(1,-.45,-1.32); this.root.add(this.gearHandle);
    this._mesh(new T.CylinderGeometry(.027,.027,.025,12),metal,0,0,0,this.gearHandle).rotation.x=Math.PI/2;
    for(let i=0;i<8;i++) box(.032,.026,.024,-.85+i*.11,-.112,-1.37,trim);
    scene.add(this.root);
    // Off-screen but accessible output, no parent UI takeover or global listeners.
    this._output=document.createElement('output'); this._output.dataset.glassDiagnostics='true';
    this._output.setAttribute('aria-label','玻璃座艙即時資料'); this._output.setAttribute('aria-live','off');
    this._output.style.cssText='position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;pointer-events:none';
    const sim=document.querySelector('#sim'); (sim || document.body)?.append(this._output);
    if(sim) sim.dataset.glassFrames='0';
  }

  get diagnostics() { return this._diagnostics; }

  update(dt,flight,air,options={}) {
    if(this._disposed) return;
    const active=Boolean(options.active && flight && air);
    this.root.visible=active;
    if(!active) { this._wasActive=false; this._clock=0; this._diagnostics={...this._diagnostics,active:false}; return; }
    dt=clamp(number(dt),0,1);
    this._elapsed+=dt;
    this.root.quaternion.copy(flight.quat);
    const eye=air.eye || {x:0,y:0,z:0};
    this._tmp.set(number(eye.x),number(eye.y),number(eye.z)).applyQuaternion(flight.quat);
    this.root.position.copy(flight.pos).add(this._tmp);
    const id=flight.id || flight.config?.id || 'b738';
    const engines=ENGINES[id] || 2;
    if(this._id!==id) { this._id=id; this._gear=clamp(number(flight.gear,1),0,1); this._n1=clamp(number(flight.throttle),0,1); this._lastHeading=null; }
    const heading=wrap(number(flight.hdg,number(flight.heading)*DEG));
    if(this._lastHeading!==null && dt>0) {
      const rate=(((heading-this._lastHeading+540)%360)-180)/dt;
      this._turn+=(clamp(rate,-20,20)-this._turn)*(1-Math.exp(-dt*3));
    }
    this._lastHeading=heading;
    const throttle=clamp(number(flight.throttle),0,1);
    this._n1+=(throttle-this._n1)*(1-Math.exp(-dt/1.3));
    const gearTarget=flight.config?.fixedGear?1:clamp(number(flight.gear),0,1);
    this._gear+=clamp(gearTarget-this._gear,-dt*.55,dt*.55);
    const input=options.input || {};
    const pitchInput=clamp(number(input.pitch,number(input.pitchInput)),-1,1);
    const rollInput=clamp(number(input.roll,number(input.rollInput)),-1,1);
    this.yoke.visible=id!=='f18' && id!=='f22'; this.stick.visible=!this.yoke.visible;
    this.yoke.rotation.z=-rollInput*.50; this.yoke.rotation.x=pitchInput*.17;
    this.yoke.position.z=-1.16+pitchInput*.065;
    this.stick.rotation.z=-rollInput*.30; this.stick.rotation.x=pitchInput*.28;
    this.thrustLevers.forEach((lever,i)=>{lever.visible=i<engines; lever.rotation.x=-throttle*.70;});
    const flaps=clamp(Math.round(number(flight.flaps)),0,4);
    this.flapLever.rotation.x=flaps*.19; this.gearHandle.position.y=-.36-this._gear*.18;
    this._clock+=dt;
    if(!this._wasActive || this._clock+1e-9>=1/12) {
      this._clock=this._wasActive?this._clock%(1/12):0;
      this._paint(flight,{...options,heading,engines,flaps,time:number(options.time,this._elapsed)});
    }
    this._wasActive=true;
  }

  _paint(f,o) {
    let airport=typeof o.airport==='string'?airportBy(o.airport):(o.airport || AIRPORTS[0]);
    const cfg=typeof o.ils==='object' && o.ils?o.ils:{};
    const threshold={x:number(cfg.thresholdX,airport.x),y:number(cfg.thresholdY,airport.y),z:number(cfg.thresholdZ,airport.z+airport.length/2)};
    const dist=f.pos.z-threshold.z, cross=f.pos.x-threshold.x;
    const loc=Math.atan2(cross,Math.max(1,dist))*DEG;
    const gs=Math.atan2(f.pos.y-threshold.y-number(cfg.crossingHeight,15),Math.max(1,dist))*DEG-number(cfg.slope,3);
    const ilsEnabled=Boolean(o.ils), valid=ilsEnabled && dist>0 && dist<25000;
    const p={ias:Math.max(0,number(f.ias,number(f.speed)*1.94384449)),alt:number(f.altitude,f.pos.y*FT),vs:number(f.vs,number(f.vel?.y)*FT*60),pitch:number(f.pitch)*DEG,roll:number(f.roll),heading:o.heading};
    const ap=o.ap?.state || o.ap || {};
    const gear=this._gear>=.98?'放下':this._gear<=.02?'收起':'轉換中';
    const fuel=Number.isFinite(f.fuel)?clamp(f.fuel,0,1):null;
    const close=Math.hypot(f.pos.x-airport.x,f.pos.z-airport.z)<airport.length+2500;
    const agl=number(f.agl,number(f.radioAltitude,close?f.pos.y-airport.y:Infinity));
    const terrain=Boolean(f.terrainWarning || (!f.onGround && agl<90 && p.vs<-800));
    const d={active:true,frames:++this._frames,aircraft:this._id,engines:o.engines,prop:this._id==='c172',fuel,flaps:o.flaps,flapDetents:[0,1,2,3,4],gear,gearPosition:this._gear,threeGreens:this._gear>=.98,stall:Boolean(f.stall && !f.onGround),terrain,airport:airport.id,threshold,ils:{enabled:ilsEnabled,valid,loc,gs,distance:dist},dme:Math.hypot(cross,dist,f.pos.y-threshold.y)/NM,heading:p.heading,predictedHeading:wrap(p.heading+this._turn*10),traffic:[],waypoints:[],n1:[]};
    this._pfd(this.screens[0].ctx,p,d,ap);
    this._nd(this.screens[1].ctx,f,p,d,o,airport);
    this._eicas(this.screens[2].ctx,f,d,o);
    for(const screen of this.screens) screen.texture.needsUpdate=true;
    this._diagnostics=d; this.root.userData.glass=d;
    const sim=document.querySelector('#sim');
    if(sim) { sim.dataset.glassFrames=String(this._frames); sim.dataset.glassAirport=airport.id; }
    this._output.textContent=`${this._id.toUpperCase()}；空速 ${Math.round(p.ias)} 節；高度 ${Math.round(p.alt)} 呎；航向 ${Math.round(p.heading)}；目標 ${airport.code}；引擎 ${d.engines}；燃油 ${fuel===null?'資料未提供':Math.round(fuel*100)+'%'}；襟翼 ${d.flaps}/4；起落架 ${gear}；交通 ${d.traffic.length}；${d.stall?'失速警告；':''}${d.terrain?'地形警告；':''}畫面 ${this._frames}`;
  }

  _pfd(c,p,d,ap) {
    base(c,'主要飛行顯示',`${d.airport.toUpperCase()} · 36`);
    text(c,[ap.alt?'高度保持':'手動',ap.spd?'速度保持':'',ap.nav?'導航':'',ap.ils?'進場':''].filter(Boolean).join('  '),512,108,23,C.green,'center');
    const cx=504,cy=485,r=265;
    c.save(); c.beginPath(); c.rect(215,200,570,560); c.clip();
    c.translate(cx,cy); c.rotate(-p.roll); c.translate(0,clamp(p.pitch,-90,90)*9);
    c.fillStyle='#2e80b9'; c.fillRect(-1500,-2000,3000,2000);
    c.fillStyle='#795035'; c.fillRect(-1500,0,3000,2000);
    line(c,-1500,0,1500,0,'#f6e6c0',4);
    for(let a=-90;a<=90;a+=5) {
      if(a===0) continue;
      const y=-a*9,w=a%10===0?91:48;
      if(a<0) c.setLineDash([12,7]);
      line(c,-w,y,-18,y); line(c,18,y,w,y); c.setLineDash([]);
      if(a%10===0) {text(c,Math.abs(a),-w-12,y,23,C.ink,'right');text(c,Math.abs(a),w+12,y,23);}
    }
    c.restore();
    for(const a of [-60,-45,-30,-20,-10,0,10,20,30,45,60]) {
      const t=a/DEG, rr=a%30===0?23:12;
      line(c,cx+Math.sin(t)*(r-rr),cy-Math.cos(t)*(r-rr),cx+Math.sin(t)*r,cy-Math.cos(t)*r,C.ink,3);
    }
    const a=clamp(p.roll,-Math.PI/2,Math.PI/2);
    diamond(c,cx+Math.sin(a)*(r-34),cy-Math.cos(a)*(r-34),10,C.ink,true);
    line(c,cx-105,cy,cx-35,cy,C.amber,7); line(c,cx+35,cy,cx+105,cy,C.amber,7);
    line(c,cx-35,cy,cx-35,cy+18,C.amber,7); line(c,cx+35,cy,cx+35,cy+18,C.amber,7); circle(c,cx,cy,5,C.amber,true);
    tape(c,28,p.ias,10,5.0,'IAS',ap.spd?ap.spdKt:undefined);
    tape(c,810,p.alt,200,.29,'ALT · FT',ap.alt?ap.altFt:undefined);
    text(c,`VSI ${p.vs>0?'+':''}${Math.round(p.vs/10)*10}`,510,795,27,C.ink,'center');
    const vsi=clamp(p.vs/3000,-1,1); line(c,985,295,985,680,C.muted,3); line(c,974,485-vsi*175,1005,485-vsi*175,C.green,6);
    text(c,`HDG ${Math.round(p.heading).toString().padStart(3,'0')}°`,512,843,30,C.cyan,'center');
    text(c,`ILS ${d.airport.toUpperCase()} 36`,30,895,27,d.ils.valid?C.green:C.muted);
    const lc=512,ly=925;
    line(c,lc-160,ly,lc+160,ly,C.green,3);
    for(let i=-2;i<=2;i++) circle(c,lc+i*65,ly,4,C.green);
    line(c,749,ly-82,749,ly+52,C.green,3);
    for(let i=-2;i<=2;i++) circle(c,749,ly-16+i*28,3,C.green);
    if(d.ils.valid) {
      // Indicators command toward runway/path (right of centreline -> marker left).
      diamond(c,lc-clamp(d.ils.loc/2.5,-1,1)*130,ly,12,C.green,true);
      diamond(c,749,ly-16+clamp(d.ils.gs/.7,-1,1)*55,11,C.green,true);
      text(c,`LOC ${d.ils.loc.toFixed(2)}°  GS ${d.ils.gs.toFixed(2)}°`,512,993,23,C.green,'center');
    } else text(c,d.ils.enabled?'訊號範圍外':'ILS 關閉',512,985,25,C.muted,'center');
    if(d.stall || d.terrain) {c.fillStyle='#5b1721';c.fillRect(280,164,455,50);text(c,d.stall?'失速 STALL':'地形 TERRAIN',508,189,29,C.red,'center');}
  }

  _nd(c,f,p,d,o,airport) {
    base(c,'導航顯示',`航向 ${Math.round(p.heading).toString().padStart(3,'0')}°`);
    const cx=512,cy=508,r=345,range=10*NM,ang=p.heading/DEG;
    for(const rr of [r*.5,r]) circle(c,cx,cy,rr,'#254657');
    line(c,cx,cy-r,cx,cy+r,'#254657',2); line(c,cx-r,cy,cx+r,cy,'#254657',2);
    for(let hdg=0;hdg<360;hdg+=10) {
      const a=(hdg-p.heading)/DEG, big=hdg%30===0;
      line(c,cx+Math.sin(a)*r,cy-Math.cos(a)*r,cx+Math.sin(a)*(r+(big?15:8)),cy-Math.cos(a)*(r+(big?15:8)),C.muted,2);
      if(big) text(c,({0:'N',90:'E',180:'S',270:'W'})[hdg] || hdg/10,cx+Math.sin(a)*(r+39),cy-Math.cos(a)*(r+39),26,C.ink,'center');
    }
    text(c,'▲',cx,cy-r-62,30,C.amber,'center');
    const pa=(d.predictedHeading-p.heading)/DEG;
    c.save(); c.setLineDash([10,8]); line(c,cx,cy,cx+Math.sin(pa)*r*.82,cy-Math.cos(pa)*r*.82,C.cyan,4);c.restore();
    text(c,`預測 ${Math.round(d.predictedHeading).toString().padStart(3,'0')}°`,30,110,24,C.cyan);
    text(c,'10 NM',994,110,26,C.muted,'right');
    const project=(x,z)=>{
      const dx=x-f.pos.x,dz=z-f.pos.z;
      const right=dx*Math.cos(ang)+dz*Math.sin(ang),forward=dx*Math.sin(ang)-dz*Math.cos(ang);
      let px=right/range*r,py=-forward/range*r;
      const length=Math.hypot(px,py),offScale=length>r-18;
      if(offScale) {px*= (r-18)/length;py*= (r-18)/length;}
      return {x:cx+px,y:cy+py,offScale,distance:Math.hypot(dx,dz)/NM};
    };
    const airports=Array.isArray(o.airports)?o.airports:AIRPORTS;
    for(const a of airports) {
      const point=project(a.x,a.z); d.waypoints.push({id:a.id,...point});
      diamond(c,point.x,point.y,11,a.id===airport.id?C.green:C.cyan);
      text(c,a.code || a.id,point.x+15,point.y-15,22,a.id===airport.id?C.green:C.cyan);
    }
    const target=project(airport.x,airport.z+airport.length/2);
    c.save();c.setLineDash([8,9]);line(c,cx,cy,target.x,target.y,C.green,2);c.restore();
    const traffic=Array.isArray(o.traffic)?o.traffic:Array.isArray(o.traffic?.targets)?o.traffic.targets:[];
    const labels=d.waypoints.map(p=>({x:p.x+15,y:p.y-15}));
    for(const [i,t] of traffic.entries()) {
      const pos=t.pos || t.position || t;
      if(!Number.isFinite(pos.x) || !Number.isFinite(pos.z)) continue;
      const point=project(pos.x,pos.z),id=String(t.id ?? i+1);
      const relAlt=Math.round((number(pos.y)-f.pos.y)*FT/100);
      // Separate labels without moving their true target symbols or hiding traffic.
      let labelX=point.x+14,labelY=point.y-13;
      for(let attempt=0;attempt<32;attempt++) {
        const overlaps=labels.some(l=>Math.abs(l.x-labelX)<100 && Math.abs(l.y-labelY)<54);
        if(!overlaps) break;
        const theta=attempt*Math.PI*.63,offset=32+attempt*7;
        labelX=clamp(point.x+Math.cos(theta)*offset,60,850);
        labelY=clamp(point.y+Math.sin(theta)*offset,185,815);
      }
      labels.push({x:labelX,y:labelY});
      d.traffic.push({id,...point,labelX,labelY,altitude:number(pos.y),relativeHundreds:relAlt});
      diamond(c,point.x,point.y,9,C.ink);
      if(Math.hypot(labelX-point.x,labelY-point.y)>40)line(c,point.x,point.y,labelX-5,labelY,C.muted,1);
      text(c,id,labelX,labelY,24,C.ink);
      text(c,`${relAlt>=0?'+':''}${relAlt}`,labelX,labelY+28,22,C.muted);
    }
    c.beginPath();c.moveTo(cx,cy-21);c.lineTo(cx-16,cy+17);c.lineTo(cx,cy+9);c.lineTo(cx+16,cy+17);c.closePath();c.fillStyle=C.amber;c.fill();
    text(c,`${airport.code} · ${airport.name}`,30,910,30,C.green);
    text(c,`DME ${d.dme.toFixed(1)} NM`,30,957,30,C.ink);
    text(c,`交通 ${d.traffic.length}  /  高度差 ×100 FT`,994,957,23,C.muted,'right');
    text(c,'北向跑道 36 · 虛構遊戲導航',30,996,22,C.muted);
  }

  _eicas(c,f,d,o) {
    base(c,d.prop?'螺旋槳動力 / 系統':'引擎 / 系統',this._id.toUpperCase());
    text(c,d.prop?'RPM / EGT':'N1 % / EGT',512,114,28,C.cyan,'center');
    const count=d.engines;
    for(let i=0;i<count;i++) {
      const x=100+(i+.5)*(824/count),y=275,r=count===4?82:115;
      const n1=clamp(18+this._n1*81-(i%2)*.6,0,100),egt=Math.round(280+this._n1*430+i*3);
      d.n1.push(n1);
      c.strokeStyle='#264454';c.lineWidth=13;c.beginPath();c.arc(x,y,r,Math.PI*.75,Math.PI*2.25);c.stroke();
      c.strokeStyle=C.green;c.beginPath();c.arc(x,y,r,Math.PI*.75,Math.PI*.75+n1/100*Math.PI*1.5);c.stroke();
      const a=Math.PI*.75+n1/100*Math.PI*1.5;
      line(c,x,y,x+Math.cos(a)*r*.86,y+Math.sin(a)*r*.86,C.ink,4);
      text(c,`${d.prop?'PROP':'ENG'} ${i+1}`,x,y-r-32,26,C.muted,'center');
      text(c,d.prop?Math.round(650+this._n1*2050):n1.toFixed(1),x,y+51,34,C.ink,'center');
      text(c,`${egt}°`,x,433,30,C.green,'center');
    }
    text(c,d.prop?'螺旋槳轉速 · 虛構遊戲數值':'N1 / EGT · 虛構遊戲數值',512,483,23,C.muted,'center');
    line(c,35,519,989,519,'#284455',2);
    text(c,'燃油',40,565,32,C.ink);
    text(c,d.fuel===null?'—':`${Math.round(d.fuel*100)}%`,970,565,36,d.fuel!==null && d.fuel<.15?C.amber:C.green,'right');
    c.fillStyle='#203744';c.fillRect(185,551,530,28);
    if(d.fuel!==null){c.fillStyle=d.fuel<.15?C.amber:C.green;c.fillRect(185,551,530*d.fuel,28);}
    text(c,'襟翼',40,647,30,C.ink);
    for(let i=0;i<5;i++) {
      const x=290+i*120; circle(c,x,647,20,i===d.flaps?C.green:C.muted,i===d.flaps);
      text(c,i,x,689,27,i===d.flaps?C.green:C.muted,'center');
    }
    text(c,'起落架',40,755,30,C.ink);text(c,d.gear,970,755,30,d.gear==='轉換中'?C.amber:C.green,'right');
    for(const [i,label] of ['左','前','右'].entries()) {
      const x=350+i*145; circle(c,x,760,23,d.threeGreens?C.green:d.gear==='轉換中'?C.amber:'#314651',true);
      text(c,label,x,805,25,C.muted,'center');
    }
    const messages=[];
    if(d.stall)messages.push(['失速 STALL',C.red]);
    if(d.terrain)messages.push(['地形 TERRAIN',C.red]);
    if(d.fuel!==null && d.fuel<.15)messages.push(['低燃油',C.amber]);
    if(f.crashed)messages.push(['飛行已結束',C.amber]);
    if(!messages.length)messages.push(['系統正常',C.green]);
    messages.slice(0,3).forEach(([s,col],i)=>text(c,s,512,879+i*43,30,col,'center'));
    text(c,`推力 ${Math.round(clamp(number(f.throttle),0,1)*100)}%`,35,994,24,C.muted);
  }

  dispose() {
    if(this._disposed) return;
    this._disposed=true; this.root.removeFromParent(); this._output.remove();
    for(const s of this.screens) s.texture.dispose();
    for(const g of this._geometries)g.dispose();
    for(const m of this._materials)m.dispose();
    this._diagnostics={...this._diagnostics,active:false,disposed:true};
  }
}
