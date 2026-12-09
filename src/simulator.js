import {AIRPORTS,NAMES,airportBy,nearestAirport} from './atlas.js';
import {extendAirports} from './flag-airports.js';
import {GlassCockpit} from './flag-cockpit.js';
import {FlightCameras} from './flag-cameras.js';
import {FlightDirector} from './flag-ap.js';
import {GroundService} from './flag-ground.js';
import {FlagRenderer} from './flag-render.js';
import {AirTraffic} from './flag-traffic.js';
import {spawnFlight,launchDeck,deckStep} from './flag-ops.js';
import {renderFlagState} from './flag-ui.js';
import * as T from 'three';
import {createWorld} from './world.js';
import {createAircraft} from './aircraft.js';
import {drawHUD} from './instruments.js';
import {EngineAudio} from './audio.js';
import {SonicFX} from './sonic-fx.js';
import {wingNet} from './wing-net.js';
import {WingScene} from './wing-scene.js';
const $=s=>document.querySelector(s), clamp=T.MathUtils.clamp, rad=Math.PI/180;
const tools={gear:'起落架',flaps:'襟翼',brake:'煞車',ils:'ILS',mouse:'滑鼠'};
const held=new Set(), aircraft=new Map(),physdt=1/120;
let r,scene,world,camera,frame=0,old=0,acc=0,tm=0,drawclock=0,stepUI=0,framecount=0,perfT=0,autoElapsed=0,dpr=1,lastfps=0,lastlanding=null,downPoint=null,stickX=0,stickY=0,mouseMode=false,view=0,isILS=false,active=false,running=false,quality='auto',aq='high',lighting='sunset',id='c172',spawn='harbor',flight,air,ilsGroup,callbacks,wasLost=false,hudOpts={},lastHud=-1;
const audio=new EngineAudio(), chaseQ=new T.Quaternion(),tmp=new T.Vector3(),look=new T.Vector3(),ahead=new T.Vector3(),axisY=new T.Vector3(0,1,0),followQ=new T.Quaternion(),camPos=new T.Vector3();
const input={pitch:0,roll:0,yaw:0,thrust:0}, modelCtrl={};
const coarse=matchMedia('(pointer:coarse)').matches;
const fxOptions={view:'chase',quality:'high',reducedMotion:false};
const motionPref=matchMedia('(prefers-reduced-motion: reduce)');
let camRig,glass,ground,grade,traffic,depart=AIRPORTS[0],dest=depart,paint="jade",subject="self",drawSerial=0,touchAt=-1;const director=new FlightDirector();
let fx=null, seenBoom=0, eventTime=-Infinity, panelState='';
const wingScene=new WingScene(wingNet,()=>({active,running,flight}));
function resetSonic(){fx?.reset();seenBoom=0;eventTime=-Infinity;panelState='';$('#machdeck').hidden=id!=='f22';$('#machdeck').dataset.regime='';$('#machdeck').dataset.passes='0'}
function machDeck(){
  if(id!=='f22'||!flight)return;
  const deck=$('#machdeck'), m=flight.mach, crossed=tm-eventTime<2.4;
  const stage=crossed?'boom':m>=1?'super':m>=.85?'trans':'sub';
  $('#machnum').textContent=(m<1?Math.floor(m*100)/100:m).toFixed(2);
  if(stage!==panelState){panelState=stage;deck.dataset.regime=stage;$('#machstage').textContent=({sub:'次音速',trans:'跨音速',boom:'音障突破',super:'超音速'})[stage]}
  $('#machrail').style.setProperty('--progress',Math.max(0,Math.min(1,(m-.8)/.4))*100+'%');
}
function sonicFrame(dt){
  const v=view===1?'cockpit':view===3?'orbit':'chase';
  audio.update(dt,flight,id,v);
  if(!fx||id!=='f22')return;
  fxOptions.view=v;fxOptions.quality=quality==='auto'?aq:quality;fxOptions.reducedMotion=motionPref.matches;
  if(flight.boomSerial>seenBoom && !flight.crashed && !flight.onGround){
    seenBoom=flight.boomSerial;eventTime=tm;fx.trigger(flight);audio.playSonicBoom(v);
    $('#machdeck').dataset.passes=String(seenBoom);machDeck();
    toast('MACH 1.00  /  音障突破',2300);
  }
  fx.update(dt,flight,fxOptions);
  const age=tm-eventTime;
  if(age>=0&&age<.58&&!fxOptions.reducedMotion){
    // A short damped pressure pulse after the normal camera pose is rebuilt.
    const env=(1-age/.58)**2*(v==='cockpit'?.32:1);
    camera.rotateZ(.0048*env*Math.sin(39*age));camera.rotateX(.0038*env*Math.sin(54*age));
  }
}
let timer=0;export function toast(text,ms=2600){clearTimeout(timer);const el=$('#toast');el.textContent=text;el.classList.add('show');timer=setTimeout(()=>el.classList.remove('show'),ms)}
function makeILS(){const g=new T.BufferGeometry(),pts=[];for(let d=200;d<=8000;d+=260){let z=1500+d,y=5+15+Math.tan(3*rad)*d,w=27+d*.002,h=11+d*.001;for(let xsign of [-1,1])for(let ysign of [-1,1]){let x=w*xsign,j=y+h*ysign;pts.push(x*.69,j,z,x,j,z,x,j,z,x,y+.56*h*ysign,z)}}g.setAttribute('position',new T.Float32BufferAttribute(pts,3));return new T.LineSegments(g,new T.LineBasicMaterial({color:0x90ffca,transparent:true,opacity:.65,toneMapped:false,depthWrite:false}))}
function setup(){r=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'high-performance',stencil:false});r.outputColorSpace=T.SRGBColorSpace;r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1;r.shadowMap.enabled=true;r.shadowMap.type=T.PCFSoftShadowMap;$('#scene').append(r.domElement);scene=new T.Scene();camera=new T.PerspectiveCamera(58,1,.75,140000);world=createWorld(scene,r);extendAirports(scene,world);grade=new FlagRenderer(r,scene,camera);traffic=new AirTraffic(scene);glass=new GlassCockpit(scene);camRig=new FlightCameras(scene,camera,r.domElement);ground=new GroundService(scene);ilsGroup=makeILS();scene.add(ilsGroup);wingScene.attach(scene,()=>{if(active&&!running&&!wasLost&&flight){wingScene.update(0,camera);grade.render()}});r.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();wasLost=true;pause();wingScene.setLocalStatus('hangar');callbacks.error('繪圖裝置已中斷。請重新載入遊戲，並嘗試「效能」畫質。')});addEventListener('resize',resize);}
function resize(){if(!r||!active)return;const W=innerWidth,H=innerHeight;r.setPixelRatio(dpr);r.setSize(W,H,false);grade?.resize(W,H,dpr);camera.aspect=W/H;camera.updateProjectionMatrix();const h=$('#hud'),hd=Math.min(devicePixelRatio||1,1.75);h.width=Math.round(W*hd);h.height=Math.round(H*hd);lastHud=-1;}
function qTarget(q){return q==='low'?.8:q==='medium'?1.05:q==='high'?Math.min(devicePixelRatio||1,1.8):1}
function applyQ(q){const actual=q==='auto'?aq:q;dpr=qTarget(actual);if(actual==='low')dpr=Math.min(dpr,devicePixelRatio||1);world?.setQuality(actual);grade?.setQuality(actual);resize()}
export function setQuality(q){quality=q;aq=coarse?'medium':'high';autoElapsed=0;applyQ(quality)}
export function setTime(t){lighting=t;world?.setTime(t)}
export function mute(on){audio.setMuted(on)}
export function audioGesture(){try{let a=audio.init();if(a?.catch)a.catch(()=>{})}catch{}}
export function bindGame(cbs){callbacks=cbs;document.addEventListener('keydown',e=>{if(!active||e.target.matches('input,select,textarea'))return;const k=e.code;if(!running)return;if(/^Digit[1-6]$/.test(k)||/^Numpad[1-6]$/.test(k)){e.preventDefault();if(!e.repeat)flagCommand('cam',Number(k.slice(-1)));return}if(['Tab','MetaLeft','MetaRight','AltLeft','AltRight'].includes(k))return;let act=({Escape:'pause',KeyP:'pause',KeyG:'gear',KeyF:'flaps',KeyB:'brake',KeyC:'cobra',KeyI:'ils',KeyT:'weather',KeyV:'cam',KeyM:'mouse',KeyH:'guide'})[k];if(act){e.preventDefault();if(!e.repeat)action(act);return}if(['KeyW','KeyS','KeyA','KeyD','KeyQ','KeyE','ShiftLeft','ShiftRight','ControlLeft','ControlRight','ArrowUp','ArrowDown','ArrowRight','ArrowLeft','PageUp','PageDown'].includes(k)){e.preventDefault();held.add(k)}});addEventListener('keyup',e=>held.delete(e.code));addEventListener('blur',()=>{clearControls();if(running)action('pause')});document.addEventListener('visibilitychange',()=>{if(document.hidden&&running)action('pause')});document.querySelectorAll('[data-hold]').forEach(b=>{b.addEventListener('pointerdown',e=>{e.preventDefault();b.setPointerCapture(e.pointerId);held.add(b.dataset.hold)});for(const ev of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(ev,()=>held.delete(b.dataset.hold))});const sceneEl=$('#scene'),pad=$('#touchpad');for(const el of [sceneEl,pad]){el.addEventListener('pointerdown',e=>{if(!running||downPoint||(!mouseMode&&e.pointerType==='mouse')||(e.pointerType!=='mouse'&&el!==pad))return;e.preventDefault();el.setPointerCapture(e.pointerId);const rect=$('.stick').getBoundingClientRect();downPoint={id:e.pointerId,x:el===pad?rect.left+rect.width/2:e.clientX,y:el===pad?rect.top+rect.height/2:e.clientY,pad:el===pad};if(el===sceneEl){const ring=$('#joyring');ring.style.cssText=`display:block;left:${e.clientX-50}px;top:${e.clientY-50}px`;}move(e)});el.addEventListener('pointermove',move);for(const ev of ['pointerup','pointercancel','lostpointercapture'])el.addEventListener(ev,e=>{if(downPoint?.id===e.pointerId)releaseStick()})}}
function move(e){if(!downPoint||e.pointerId!==downPoint.id)return;const R=downPoint.pad?35:48,dx=(e.clientX-downPoint.x)/R,dy=(e.clientY-downPoint.y)/R,n=Math.max(1,Math.hypot(dx,dy));stickX=dx/n;stickY=dy/n;const b=downPoint.pad?$('#touchpad b'):$('#joyring b');b.style.left=`calc(50% + ${stickX*R*.8}px)`;b.style.top=`calc(50% + ${stickY*R*.8}px)`}
function releaseStick(){downPoint=null;stickX=stickY=0;$('#joyring').style.display='none';$('#touchpad b').style.cssText=''}
function clearControls(){held.clear();releaseStick()}
export async function start(opts){if(wasLost)throw Error('WebGL 裝置已失去連線，請重新載入。');id=opts.id;spawn=opts.spawn;quality=opts.quality;lighting=opts.time;depart=airportBy(opts.airport);if(spawn==='sonic')depart=AIRPORTS[0];dest=depart;paint=['jade','ember','ocean'].includes(opts.livery)?opts.livery:'jade';subject='self';await new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok)));if(!r)setup();active=true;if(air)air.root.visible=false;if(!aircraft.has(id)){const a=createAircraft(id);aircraft.set(id,a);scene.add(a.root)}if(id==='f22'&&!fx)fx=new SonicFX(scene);resetSonic();air=aircraft.get(id);air.root.visible=true;air.setLivery?.(paint);flight=spawnFlight(id,spawn,depart);flight.livery=paint;if(spawn!=='gate')wingScene.prepareSpawn(flight,world);ground.reset(flight,air,depart,spawn);director.reset(flight,dest);traffic.reset(depart,0);if(id==='f22')flight.condensation=spawn==='sonic'?1:.8;isILS=spawn==='approach';view=spawn==='sonic'?3:opts.view>=1&&opts.view<=6?Number(opts.view):spawn==='gate'?1:3;camRig.reset(view);drawSerial=0;touchAt=-1;tm=acc=perfT=drawclock=stepUI=framecount=0;lastHud=-1;lastfps=0;lastlanding=null;autoElapsed=0;setQuality(quality);setTime(lighting);clearControls();chaseQ.copy(flight.quat);$('#sim').hidden=false;$('#home').hidden=true;document.body.style.overflow='hidden';document.querySelector('[data-act="cobra"]').hidden=id!=='f22';$('#callsign').textContent=`STRATA ${wingNet.state.phase==='connected'&&wingNet.state.role==='guest'?'02':'01'} / ${NAMES[id]}`;resize();updateView(1);world.update(0,flight.pos,0);wingScene.update(0,camera);grade.render();running=true;wingScene.setLocalStatus('flying');old=performance.now();cancelAnimationFrame(frame);frame=requestAnimationFrame(loop);paintReadouts();toast(spawn==='sonic'?(coarse?'長按 THR + 加到全推力，觀察 Mach 1 時的衝擊波。':'按住 Shift 加到全推力，觀察 Mach 1 時的衝擊波。'):spawn==='gate'?'按 3 檢視機外；展開「地勤與後推」呼叫服務。':spawn==='runway'?'按住 Shift 增加推力，加速後按 S 輕拉機頭。':spawn==='approach'?'沿綠色引導框進場，接近跑道時稍稍抬頭。':coarse?'拖動左側搖桿飛行；右側調整推力與方向舵。':'A / D 滾轉轉彎，S 抬頭，W 低頭。',5200);return flight}
export function pause(){if(!active)return;wingScene.sendLocalPose();running=false;wingScene.setLocalStatus(flight?.crashed?'hangar':'paused');cancelAnimationFrame(frame);audio.pause();clearControls();acc=0;callbacks.save?.(flight,tm)}
export function resume(){if(!active||running||flight.crashed||wasLost)return;audioGesture();running=true;wingScene.setLocalStatus('flying');old=performance.now();acc=0;frame=requestAnimationFrame(loop)}
export function leave(){if(active)pause();active=running=false;wingScene.setLocalStatus('hangar');if(flight&&glass)glass.update(0,flight,air,{active:false,airport:dest,airports:AIRPORTS,traffic:[],input,ils:false,time:tm,ap:director.state,quality:'low'});fx?.reset();$('#machdeck').hidden=true;$('#sim').hidden=true;$('#home').hidden=false;document.body.style.overflow='';$('#toast').classList.remove('show')}
export function isActive(){return active}
export function action(a){if(!active||!running)return;switch(a){case'pause':pause();callbacks.pause();return;case'guide':pause();callbacks.guide();return;case'gear':flight.toggleGear();toast(id==='c172'?'Cessna 172 配備固定式起落架':flight.onGround?'地面鎖定：起落架不可收起':'起落架指令已送出');break;case'flaps':flight.cycleFlaps();toast(`襟翼：第 ${flight.flaps} 段`);break;case'brake':flight.toggleBrake();toast(`${flight.onGround?'輪煞車':id==='c172'?'模擬阻力板':'空氣煞車'} ${flight.brake?'開啟':'解除'}`);break;case'cobra':if(id==='f22')toast(flight.cobra()?'眼鏡蛇展示機動':'請在足夠高度、適中空速下啟動；兩次機動需間隔冷卻。');break;case'weather':setTime(({day:'sunset',sunset:'night',night:'day'})[lighting]);callbacks.time(lighting);toast(({day:'白天',sunset:'黃昏',night:'星夜'})[lighting]);break;case'cam':flagCommand('cam',view%6+1);break;case'ils':isILS=!isILS;toast(`ILS 36 進場引導：${isILS?'開啟':'關閉'}`);break;case'mouse':mouseMode=!mouseMode;clearControls();toast(mouseMode?'按住畫面並拖曳控制，鬆開回中。':'已切回鍵盤');break}paintReadouts()}
function controls(){const free=view===6;const has=(...v)=>v.some(k=>!(free&&k.startsWith('Arrow'))&&held.has(k))?1:0;input.pitch=clamp(has('KeyS','ArrowDown')-has('KeyW','ArrowUp')+stickY,-1,1);input.roll=clamp(has('KeyD','ArrowRight')-has('KeyA','ArrowLeft')+stickX,-1,1);input.yaw=has('KeyE')-has('KeyQ');input.thrust=has('ShiftLeft','ShiftRight')-has('ControlLeft','ControlRight')}
function updateView(dt){
 const remote=subject==='peer'&&wingScene.model?.root.visible?wingScene.model.root.position:null;
 air.root.position.copy(flight.pos);air.root.quaternion.copy(flight.quat);air.root.visible=view!==1;
 Object.assign(modelCtrl,{gear:flight.gear,flaps:flight.flaps/4,brake:Number(flight.brake),throttle:flight.throttle,afterburner:flight.augment??0,pitchInput:input.pitch,rollInput:input.roll,yawInput:input.yaw,time:tm,speed:flight.speed});air.update(dt,modelCtrl);
 const radarBase=nearestAirport(flight.pos);traffic.update(dt,flight,radarBase,tm);
 camRig.update(dt,flight,air,{world,airport:nearestAirport(remote||flight.pos),input,held,allowDrag:!mouseMode,remote,remoteSize:remote?Math.max(wingScene.model.span,wingScene.model.length):0});
 glass.update(dt,flight,air,{active:view===1,airport:dest,airports:AIRPORTS,traffic:traffic.contacts,input,ils:isILS||director.state.ils,time:tm,ap:director.state,quality:quality==='auto'?aq:quality});
 ilsGroup.position.set(dest.x,dest.y-5,dest.z+dest.length/2-1500);ilsGroup.visible=isILS||director.state.ils;
 const hud=$('#hud');hud.style.visibility=view===3?'':'hidden';
}
const camNames=['','玻璃駕駛艙','機翼舷窗','機尾環繞','塔台追蹤','起落架特寫','自由無人機'];
function flagReadout(){if(!flight||!ground)return;const a=director.state,g=ground.state,sim=$('#sim');const sets={camera:view,airport:depart.id,target:dest.id,aircraft:id,livery:paint,groundTug:g.tug,groundBridge:g.bridge,groundStatus:g.status,steer:g.steer,coord:flight.pos.toArray().map(v=>v.toFixed(2)).join(','),heading:flight.hdg.toFixed(2),apMode:a.mode,apPhase:a.phase,fuel:flight.fuel.toFixed(6),grounded:flight.onGround,renderedFrames:drawSerial,cameraWorld:camera.position.toArray().map(n=>n.toFixed(2)).join(','),cameraFov:camera.fov.toFixed(2),cameraNear:camera.near.toFixed(3),deckAction:flight.deckAction};for(const [k,v] of Object.entries(sets))sim.dataset[k]=String(v??'');
 renderFlagState({camera:view,airport:depart.id,nearest:nearestAirport(flight.pos).id,target:dest.id,plane:id,livery:paint,ap:a,ground:g,traffic:traffic.contacts.length,subject,onGround:flight.onGround,speed:flight.speed,fuel:flight.fuel,isGate:spawn==='gate'&&depart.id!=='carrier'});}
export function flagCommand(key,val){if(!active||!flight||!running)return;let msg='';
 if(key==='cam'){const n=Number(val);if(!(n>=1&&n<=6&&Number.isInteger(n)))return;view=n;camRig.select(n);msg=n+' / '+camNames[n];if(n===6)msg+=' · 方向鍵移動，Page Up／Down 升降';}
 else if(key==='target'){dest=airportBy(val);msg='目的地：'+dest.name+' '+dest.code;}
 else if(key==='ground'){msg=ground.command(val);}
 else if(key==='ap'||key==='ap-alt'||key==='ap-spd'){const cmd=key==='ap'?val:key==='ap-alt'?'set-alt':'set-spd';msg=director.command(cmd,key==='ap'?undefined:Number(val),flight,dest);}
 else if(key==='catapult'){msg=launchDeck(flight,nearestAirport(flight.pos));}
 else if(key==='tower-subject'){if(subject==='self'&&!wingScene.latest()){msg='尚未收到好友的機體位置。';}else{subject=subject==='peer'?'self':'peer';view=4;camRig.select(4);msg=subject==='peer'?'塔台追蹤好友':'塔台追蹤本機';}}
 if(typeof msg==='string'&&msg)toast(msg);flagReadout();}
function paintReadouts(){if(!flight)return;flagReadout();machDeck();$('#liveinfo').textContent=`THR ${Math.round(flight.throttle*100)}%  ·  M ${flight.mach.toFixed(2)}  ·  ${lastfps||'—'} FPS  ·  RWY 36 ${((Math.atan2(dest.x-flight.pos.x,flight.pos.z-dest.z-dest.length/2)/rad+360)%360).toFixed(0).padStart(3,'0')}° / ${(Math.hypot(flight.pos.x-dest.x,flight.pos.z-dest.z-dest.length/2)/1852).toFixed(1)} NM`;for(const [k,a] of Object.entries({gear:flight.gear>.5,flaps:flight.flaps>0,brake:flight.brake,ils:isILS,mouse:mouseMode})){const b=$(`#simactions [data-act="${k}"]`);b.classList.toggle('active',a);b.setAttribute('aria-pressed',a);if(k==='flaps')b.textContent=`F · 襟翼 ${flight.flaps}`}}
function loop(now){if(!running)return;let elapsed=Math.max(.0001,(now-old)/1000);old=now;perfT+=elapsed;framecount++;let dt=Math.min(elapsed,.14);acc+=dt;controls();while(acc>=physdt&&!flight.crashed){if(!deckStep(physdt,flight,nearestAirport(flight.pos))&&!ground.step(physdt,flight)&&!director.step(physdt,flight,input,dest,world))flight.update(physdt,input,world);flight.fuel=Math.max(0,flight.fuel-physdt*(.000006+.000024*flight.throttle));tm+=physdt;acc-=physdt}if(flight.crashed)acc=0;updateView(dt);world.update(dt,camera.position,tm);sonicFrame(dt);wingScene.update(dt,camera);grade.render();drawSerial++;if(tm-lastHud>.024||lastHud<0){Object.assign(hudOpts,{ils:(isILS||director.state.ils)?{thresholdX:dest.x,thresholdZ:dest.z+dest.length/2,thresholdY:dest.y}:false,time:tm,view:view===1?'cockpit':'chase',quality,id});if(view===3)drawHUD($('#hud'),flight,hudOpts);lastHud=tm}if(perfT>=1){lastfps=Math.round(framecount/perfT);autoElapsed+=perfT;perfT=framecount=0;if(quality==='auto'&&autoElapsed>4){let next=lastfps<35?(aq==='high'?'medium':'low'):lastfps>55?(aq==='low'?'medium':'high'):aq;if(next!==aq){aq=next;applyQ('auto')}autoElapsed=0}}stepUI+=dt;drawclock+=dt;if(stepUI>.19){paintReadouts();stepUI=0}if(drawclock>=4){callbacks.save?.(flight,tm);drawclock=0}if(flight.crashed){pause();callbacks.end(flight,tm);return}if(flight.lastLanding&&touchAt<0)touchAt=tm;if(flight.lastLanding&&flight.lastLanding!==lastlanding&&(director.state.ils?flight.speed<.1:tm-touchAt>1.35)&&!(id==='f18'&&nearestAirport(flight.pos).id==='carrier'&&flight.speed>=.1)){lastlanding=flight.lastLanding;paintReadouts();pause();callbacks.landing(flight,tm);return}frame=requestAnimationFrame(loop)}
