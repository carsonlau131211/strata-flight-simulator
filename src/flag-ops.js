import {Flight} from './physics.js';
import {AIRPORTS} from './atlas.js';
const rad=Math.PI/180;
export function spawnFlight(id,requested,airport=AIRPORTS[0]){
  const spawn=requested==='sonic'&&id!=='f22'?'harbor':requested;
  const f=new Flight(id,spawn==='gate'?'runway':spawn);f.spawn=spawn;f.fuel=.76;f.deckAction='';
  if(spawn==='sonic')return f;
  const a=airport,p=f.config;
  if(spawn==='gate'){f.pos.set(a.gate.x,a.y+p.gearHeight,a.gate.z);f.brake=true;f.throttle=0;}
  else if(spawn==='runway'){f.pos.set(a.x,a.y+p.gearHeight,a.z+a.length*.41);}
  else if(spawn==='approach'){f.pos.set(a.x,a.y+p.gearHeight+(a.id==='carrier'?3:15)+1800*Math.tan(3*rad),a.z+a.length/2+1800);}
  else if(a.id!=='harbour'){f.pos.set(a.x-650,a.y+650,a.z+a.length/2+2600);}
  f._old.copy(f.pos);f._orientation();f._telemetry();return f;
}
// Deliberately fictional short-deck arcade assist; no ship/aircraft operational parameters.
export function launchDeck(f,a){
  if(a?.id!=='carrier'||!f?.onGround||f.crashed||Math.abs(f.pos.x-a.x)>a.width*.42||Math.abs(f.pos.z-a.z)>a.length*.48)return '請在航艦甲板跑道上使用。';
  if(f.id!=='f18'&&f.id!=='f22')return '甲板彈射展示適用於 F/A-18 與 F-22。';
  if(f.speed>4||f.deckAction==='launch')return '請先停穩並對準甲板。';
  f.deckAction='launch';f.deckClock=0;f.brake=false;f.heading=0;f._orientation();return '甲板展示：開始彈射';
}
export function deckStep(dt,f,a){
 if(a.id!=='carrier')return false;
 if(f.deckAction==='launch'){
  f.deckClock+=dt;const progress=Math.min(1,f.deckClock/1.6);const speed=1+progress*(f.config.takeoff*1.5);const dz=-speed*dt;f.pos.z+=dz;f.distance+=-dz;f.vel.set(0,0,-speed);f.throttle=.94;f._time+=dt;
  if(progress>=1){f.onGround=false;f.deckAction='released';f.pitch=.12;f.vel.y=6;f.pos.y+=.22;f._trimGamma=.045;f._airtime=0;f._landingRecorded=false;f._orientation();}
  f._telemetry();return true;
 }
 if(f.onGround&&f.lastLanding&&f.lastLanding!==f._deckCaught&&f.id==='f18'){f._deckCaught=f.lastLanding;f.deckAction='arrest';f.brake=true;f.throttle=0;}
 if(f.deckAction==='arrest'&&f.onGround){const n=f.vel.length(),d=Math.max(0,n-dt*62);if(n)f.vel.multiplyScalar(d/n);f.pos.addScaledVector(f.vel,dt);f.pos.y=a.y+f.config.gearHeight;f.distance+=d*dt;f._time+=dt;f._telemetry();if(d===0)f.deckAction='stopped';return true;}
 return false;
}
