import * as T from 'three';
import {createAircraft} from './aircraft.js';

import {FLEET_IDS} from './atlas.js';
const LABELS=Object.fromEntries(FLEET_IDS.map(id=>[id,id==='f22'?'F-22':id.toUpperCase()]));
const SEND_MS=80, INTERPOLATION_MS=120, STALE_MS=5000;

// The factory owns fresh geometry, lights and flame finishes per instance, but
// its non-emissive standard-material palette is module-shared. Never dispose it.
export function disposeWingAircraft(model){
  if(!model)return;
  model.root.removeFromParent();
  const geometries=new Set(),materials=new Set();
  model.root.traverse(o=>{
    if(o.geometry)geometries.add(o.geometry);
    for(const m of (Array.isArray(o.material)?o.material:[o.material])){
      if(m&&(m.isMeshBasicMaterial||(m.emissive&&m.emissive.getHex()!==0)))materials.add(m);
    }
  });
  for(const g of geometries)g.dispose();
  for(const m of materials)m.dispose();
}

export function validWingPose(p){
  return !!p&&Object.hasOwn(LABELS,p.id)&&Array.isArray(p.p)&&p.p.length===3&&p.p.every(Number.isFinite)&&
    Array.isArray(p.q)&&p.q.length===4&&p.q.every(Number.isFinite)&&Math.hypot(...p.q)>.5&&
    typeof p.gear==='boolean'&&Number.isFinite(p.aug);
}

export class WingScene{
  constructor(net,getLocal,{now=()=>performance.now(),setTimer=(fn,ms)=>setInterval(fn,ms),clearTimer=id=>clearInterval(id)}={}){
    this.net=net;this.getLocal=getLocal;this.now=now;this.setTimer=setTimer;this.clearTimer=clearTimer;
    this.localStatus='hangar';this.remoteStatus='none';this.samples=[];this.model=null;this.timer=null;
    this.lastSend=-Infinity;this.statusKnown=false;this.scene=null;this.requestRender=null;
    this.pos=new T.Vector3();this.quat=new T.Quaternion();this.projected=new T.Vector3();this.cameraPoint=new T.Vector3();
    this.onPose=e=>this.receivePose(e.detail);
    this.onStatus=e=>this.receiveStatus(e.detail);
    this.onState=()=>this.connectionChanged();
    net.addEventListener('pose',this.onPose);net.addEventListener('status',this.onStatus);net.addEventListener('state',this.onState);
    this.makeHUD();
  }
  makeHUD(){
    if(typeof document==='undefined')return;
    if(!document.getElementById('wing-scene-style')){
      const s=document.createElement('style');s.id='wing-scene-style';
      s.textContent=`#wing-hud{position:fixed;z-index:8;top:88px;right:22px;max-width:240px;padding:9px 12px;border:1px solid #69e2d675;border-radius:8px;background:#102c35d9;color:#b9fff5;font:11px/1.6 monospace;letter-spacing:.06em;pointer-events:none}#wing-hud[hidden],#wing-tag[hidden]{display:none!important}#wing-hud strong{display:block;color:#74eadd;font-size:10px;letter-spacing:.15em}#wing-hud[data-remote=paused]{border-color:#ffc58188;color:#ffdda9}#wing-tag{position:fixed;z-index:7;color:#9ffff1;background:#102c35c9;border:1px solid #62e4ce99;border-radius:5px;padding:4px 7px;font:10px/1.4 monospace;white-space:nowrap;pointer-events:none;transform:translate(-50%,-100%)}#wing-tag[data-edge=true]{border-style:dashed}#wing-tag[data-paused=true]{color:#ffdda9;border-color:#ffc58188}@media(max-width:700px){#wing-hud{top:80px;right:10px;max-width:190px;font-size:10px}}`;
      document.head.append(s);
    }
    this.hud=document.createElement('div');this.hud.id='wing-hud';this.hud.hidden=true;
    this.hud.dataset.remote='none';this.hud.dataset.model='';this.hud.dataset.position='';
    const title=document.createElement('strong');title.textContent='WING / 協同自由飛行';
    this.detail=document.createElement('span');this.hud.append(title,this.detail);
    this.tag=document.createElement('div');this.tag.id='wing-tag';this.tag.hidden=true;
    document.body.append(this.hud,this.tag);
  }
  attach(scene,requestRender){this.scene=scene;this.requestRender=requestRender;}
  connected(){return this.net.state.phase==='connected';}
  connectionChanged(){
    this.stopTimer();
    // Each peer session starts clean, including replacement peers and errors.
    this.clearRemote();this.remoteStatus='none';this.statusKnown=false;
    if(this.connected()){
      this.net.sendStatus(this.localStatus);this.startTimer();
    }
    this.refreshHUD();this.requestRender?.();
  }
  setLocalStatus(status){
    this.localStatus=status;
    this.stopTimer();
    if(this.connected())this.net.sendStatus(status);
    if(status==='hangar'){this.dropModel();if(this.tag)this.tag.hidden=true;}
    this.startTimer();this.refreshHUD();
  }
  startTimer(){
    if(this.timer!==null||!this.connected()||this.localStatus!=='flying')return;
    // Wall-clock sampling is independent of RAF/physics. No catch-up bursts.
    this.timer=this.setTimer(()=>this.sendLocalPose(),SEND_MS);
    this.sendLocalPose();
  }
  stopTimer(){if(this.timer!==null){this.clearTimer(this.timer);this.timer=null;}}
  sendLocalPose(){
    const local=this.getLocal(),now=this.now();
    if(!this.connected()||this.localStatus!=='flying'||!local.active||!local.running||!local.flight||local.flight.crashed||now-this.lastSend<SEND_MS-1)return;
    const f=local.flight;this.lastSend=now;
    this.net.sendPose({id:f.id,p:f.pos.toArray(),q:f.quat.toArray(),gear:f.gear>.5,aug:T.MathUtils.clamp(f.augment||0,0,1)});
  }
  receivePose(p){
    if(!this.connected()||!validWingPose(p)||(this.statusKnown&&this.remoteStatus==='hangar'))return;
    const time=this.now();
    const sample={time,id:p.id,p:new T.Vector3(...p.p),q:new T.Quaternion(...p.q).normalize(),gear:p.gear,aug:T.MathUtils.clamp(p.aug,0,1)};
    const previous=this.samples.at(-1);
    if(previous&&(previous.id!==p.id||previous.p.distanceTo(sample.p)>1500))this.clearRemote();
    if(!this.statusKnown)this.remoteStatus='flying';
    this.samples.push(sample);if(this.samples.length>24)this.samples.shift();
    this.refreshHUD();this.requestRender?.();
  }
  receiveStatus(status){
    if(!this.connected()||!['hangar','paused','flying'].includes(status))return;
    if(status==='hangar'||(this.remoteStatus==='hangar'&&status==='flying'))this.clearRemote();
    this.statusKnown=true;this.remoteStatus=status;
    if(status==='paused'&&this.samples.length>1)this.samples=[this.samples.at(-1)];
    this.refreshHUD();this.requestRender?.();
  }
  dropModel(){disposeWingAircraft(this.model);this.model=null;}
  clearRemote(){this.samples.length=0;this.dropModel();if(this.tag)this.tag.hidden=true;}
  latest(){return this.samples.at(-1);}
  refreshHUD(){
    if(!this.hud)return;
    const local=this.getLocal(),latest=this.latest();
    this.hud.hidden=!local.active||!this.connected();
    this.hud.dataset.remote=this.connected()?this.remoteStatus:'none';
    this.hud.dataset.model=latest?.id||'';
    this.hud.dataset.position=latest?latest.p.toArray().map(v=>Math.round(v)).join(','):'';
    const name=this.net.state.role==='host'?'STRATA 02':'STRATA 01';
    const state={none:'等待另一位飛行員',hangar:'在機庫選擇飛機',paused:'已暫停',flying:'飛行中'}[this.remoteStatus];
    const distance=latest&&local.flight?latest.p.distanceTo(local.flight.pos):null;
    const d=distance===null?'':distance>=1000?` · ${(distance/1000).toFixed(1)} km`:` · ${Math.round(distance)} m`;
    const stale=latest&&this.remoteStatus==='flying'&&this.now()-latest.time>STALE_MS;
    this.hud.dataset.stale=String(!!stale);
    this.detail.textContent=`${name} · ${state}${latest?` · ${LABELS[latest.id]}`:''}${d}${stale?' · 等待訊號':''}`;
    if(this.remoteStatus==='hangar'||this.remoteStatus==='none'||!local.active||stale){if(this.tag)this.tag.hidden=true;}
  }
  update(dt,camera){
    const latest=this.latest(),local=this.getLocal();
    const visible=this.connected()&&local.active&&this.localStatus!=='hangar'&&latest&&['flying','paused'].includes(this.remoteStatus)&&
      (this.remoteStatus==='paused'||this.now()-latest.time<=STALE_MS);
    if(!visible){if(this.model)this.model.root.visible=false;this.refreshHUD();return;}
    if(!this.scene)return;
    if(!this.model||this.model.root.userData.aircraftId!==latest.id){
      this.dropModel();this.model=createAircraft(latest.id);this.model.root.name='Cooperative wingman';
      // A peer may already be paused with gear up when the local pilot launches.
      for(let i=0;i<20;i++)this.model.update(.15,{gear:latest.gear?1:0,afterburner:latest.aug,time:0});
      this.scene.add(this.model.root);
    }
    const target=this.remoteStatus==='paused'?latest.time:this.now()-INTERPOLATION_MS;
    let a=this.samples[0],b=a;
    for(const sample of this.samples){if(sample.time<=target)a=sample;else{b=sample;break;}b=sample;}
    const mix=a===b?0:T.MathUtils.clamp((target-a.time)/Math.max(1,b.time-a.time),0,1);
    this.pos.copy(a.p).lerp(b.p,mix);this.quat.copy(a.q).slerp(b.q,mix);
    this.model.root.position.copy(this.pos);this.model.root.quaternion.copy(this.quat);this.model.root.visible=true;
    this.model.update(this.remoteStatus==='paused'?0:dt,{gear:latest.gear?1:0,afterburner:latest.aug,throttle:.65});
    this.refreshHUD();this.placeTag(camera,local.flight);
  }
  placeTag(camera,flight){
    if(!this.tag||!camera||!flight)return;
    camera.updateMatrixWorld();
    this.projected.copy(this.pos);this.projected.y+=Math.max(4,this.model.span*.22);
    this.cameraPoint.copy(this.projected).applyMatrix4(camera.matrixWorldInverse);
    this.projected.project(camera);
    const behind=this.cameraPoint.z>=0;
    let x=this.projected.x,y=this.projected.y;
    if(behind){x=-this.cameraPoint.x;y=-this.cameraPoint.y;if(Math.abs(x)+Math.abs(y)<.001)y=-1;}
    const edge=behind||Math.abs(x)>.88||Math.abs(y)>.72;
    if(edge){const scale=Math.max(Math.abs(x)/.88,Math.abs(y)/.72,1);x/=scale;y/=scale;}
    this.tag.style.left=`${(x*.5+.5)*innerWidth}px`;this.tag.style.top=`${(-y*.5+.5)*innerHeight}px`;
    this.tag.dataset.edge=String(edge);this.tag.dataset.paused=String(this.remoteStatus==='paused');
    const name=this.net.state.role==='host'?'STRATA 02':'STRATA 01';
    const distance=this.pos.distanceTo(flight.pos);
    this.tag.textContent=`${edge?'◇ ':''}${name} / ${LABELS[this.latest().id]} · ${distance>=1000?(distance/1000).toFixed(1)+' km':Math.round(distance)+' m'}${this.remoteStatus==='paused'?' · 暫停':''}`;
    this.tag.hidden=false;
  }
  prepareSpawn(flight,world){
    if(!this.connected()||this.net.state.role!=='guest')return false;
    const runway=world.runwayAt?.(flight.pos.x,flight.pos.z)||world.runway||{x:0,z:0,length:3000,width:60,y:5};
    if(flight.spawn==='runway'){
      // A 737 cannot fit beside another 737 on a 60 m runway. Stay on centreline.
      const remote=this.latest();let z=flight.pos.z;
      if(remote&&Math.abs(remote.p.x-runway.x)<runway.width/2&&Math.abs(remote.p.z-runway.z)<runway.length/2&&Math.abs(remote.p.y-runway.y)<10)z=remote.p.z;
      flight.pos.x=runway.x;
      flight.pos.z=z+140<runway.z+runway.length/2-45?z+140:z-140;
    }else if(flight.spawn==='approach'){
      // Keep the original ILS centreline and 3-degree glideslope intact.
      flight.pos.z+=160;flight.pos.y+=Math.tan(3*Math.PI/180)*160;
    }else{
      const right=new T.Vector3(Math.cos(flight.heading),0,Math.sin(flight.heading));
      flight.pos.addScaledVector(right,45);
    }
    flight._telemetry();return true;
  }
  destroy(){
    this.stopTimer();this.clearRemote();
    this.net.removeEventListener('pose',this.onPose);this.net.removeEventListener('status',this.onStatus);this.net.removeEventListener('state',this.onState);
    this.hud?.remove();this.tag?.remove();
  }
}
