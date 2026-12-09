import {AIRPORTS,NAMES} from './atlas.js';

const $=id=>document.getElementById(id);
const airportOptions=AIRPORTS.map(a=>`<option value="${a.id}">${a.code} · ${a.name}</option>`).join('');
let command=()=>{},lastState={};
const cameraNames=['駕駛艙','機翼窗','環繞追蹤','塔台','起落架','自由無人機'];
export function initFlagUI(handler){
  command=handler;
  const station=$('flag-station');
  if(!station)return;
  station.innerHTML=`<summary id="flag-toggle"><span class="flag-led"></span><span>飛行控制站 <small>V2.0</small></span><span id="flag-summary">駕駛艙 · 手動</span></summary><div class="flag-body">
  <div class="flag-section-head"><span>CAMERA / 1–6</span><span id="flag-camera-label">駕駛艙</span></div>
  <div class="flag-cameras">${cameraNames.map((name,i)=>`<button type="button" data-cam="${i+1}" aria-pressed="${i===0}" title="${i+1} · ${name}"><b>${i+1}</b>${name}</button>`).join('')}</div>
  <div class="flag-tower-row"><button id="flag-tower-subject" type="button" data-tower-subject="peer" aria-pressed="false">塔台 · 觀看朋友</button><span id="flag-traffic">12 架空中交通</span></div>
  <details id="flag-ap-panel"><summary>自動駕駛 <span id="flag-ap-mode">OFF</span></summary><div class="flag-panel-body">
  <label for="flag-target">目的地 · NAV / ILS</label><select id="flag-target" aria-label="自動駕駛目的地">${airportOptions}</select>
  <div class="flag-targets"><label for="flag-alt">ALT <span>ft</span><input id="flag-alt" type="number" inputmode="numeric" min="0" max="60000" step="100" value="3000" aria-label="目標高度（英尺）"></label><label for="flag-spd">SPD <span>kt</span><input id="flag-spd" type="number" inputmode="numeric" min="30" max="1500" step="5" value="180" aria-label="目標空速（節）"></label></div>
  <div class="flag-ap-buttons">${['alt','spd','nav','ils','off'].map(k=>`<button type="button" data-ap="${k}" aria-pressed="${k==='off'}">${k.toUpperCase()}</button>`).join('')}</div><p id="flag-ap-phase" class="flag-status">遊戲飛行輔助 · 選模式啟用</p></div></details>
  <button id="flag-ground-toggle" class="flag-panel-toggle" type="button" aria-expanded="false" aria-controls="flag-ground-panel">地勤與後推 <span id="flag-ground-brief">未連接</span></button>
  <div id="flag-ground-panel" class="flag-panel-body" hidden><div class="flag-ground-services">${[['bridge','登機橋'],['catering','餐車'],['baggage','行李車'],['call','呼叫拖車']].map(([k,l])=>`<button type="button" data-ground="${k}" aria-pressed="false">${l}</button>`).join('')}</div><fieldset id="flag-tug-remote" class="flag-ground-remote"><legend>後推遙控器 <span id="flag-remote-lamp">待命</span></legend><div class="flag-ground-steer">${[['left','左後推'],['straight','直後推'],['right','右後推'],['stop','停止'],['disconnect','斷開拖車']].map(([k,l])=>`<button type="button" data-ground="${k}">${l}</button>`).join('')}</div></fieldset><p id="flag-ground-status" class="flag-status" role="status">停靠登機門後可呼叫地勤。</p><p class="flag-hint">登機橋接駁時鎖定移動；先收橋，再後推。</p></div>
  <div class="flag-bottom"><button id="flag-catapult" type="button">航艦 · 遊戲彈射</button><span id="flag-fuel">FUEL —</span></div><p class="flag-hint">塔台追蹤自己的飛機或朋友。高度以 ft 顯示；軍機僅作非作戰視覺展示。</p></div>`;
  station.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b)return;
    if(b.id==='flag-ground-toggle'){const p=$('flag-ground-panel');p.hidden=!p.hidden;b.setAttribute('aria-expanded',String(!p.hidden));return;}
    if(b.dataset.cam)command('cam',Number(b.dataset.cam));
    else if(b.dataset.ap)command('ap',b.dataset.ap);
    else if(b.dataset.ground)command('ground',b.dataset.ground);
    else if(b.id==='flag-catapult')command('catapult');
    else if(b.id==='flag-tower-subject')command('tower-subject',lastState.subject==='peer'?'self':'peer');
  });
  $('flag-target').addEventListener('change',e=>{e.target.dataset.dirty='';command('target',e.target.value)});
  for(const [id,key] of [['flag-alt','ap-alt'],['flag-spd','ap-spd']]){
    const input=$(id);
    input.addEventListener('input',()=>{input.dataset.dirty='1'});
    input.addEventListener('change',()=>{if(input.value!==''&&input.checkValidity()){command(key,Number(input.value));input.dataset.dirty=''}else{input.reportValidity()}});
    input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();input.blur()}});
  }
  $('flag-target').addEventListener('input',e=>{e.target.dataset.dirty='1'});
}
function text(id,value){const el=$(id);if(el&&el.textContent!==String(value))el.textContent=value;}
function syncInput(id,value){const el=$(id);if(el&&value!=null&&document.activeElement!==el&&!el.dataset.dirty&&el.value!==String(value))el.value=value;}
export function renderFlagState(state){
  if(!state)return;lastState=state;
  const root=$('sim');if(!root)return;
  const ap=state.ap||{},g=state.ground||{},camera=Number(state.camera)||1;
  const nearest=typeof state.nearest==='object'?state.nearest?.id:state.nearest;
  root.dataset.nearest=nearest||state.airport||'';
  Object.assign(root.dataset,{camera:String(camera),airport:String(state.airport||''),target:String(state.target||''),plane:String(state.plane||''),livery:String(state.livery||''),apMode:String(ap.mode||'OFF'),apPhase:String(ap.phase||''),apAlt:String(!!ap.alt),apSpd:String(!!ap.spd),apNav:String(!!ap.nav),apIls:String(!!ap.ils),apAltFt:String(ap.altFt??''),apSpdKt:String(ap.spdKt??''),groundBridge:String(g.bridge??''),groundTug:String(g.tug??''),groundVehicle:String(g.vehicle??''),groundSteer:String(g.steer??''),groundStatus:String(g.status??''),groundLocked:String(!!g.locked),traffic:String(state.traffic??12),subject:state.subject||'self',onGround:String(!!state.onGround),speed:String(state.speed??0),fuel:String(state.fuel??0),isGate:String(!!state.isGate)});
  text('flag-camera-label',cameraNames[camera-1]||'駕駛艙');
  text('flag-summary',`${cameraNames[camera-1]||'駕駛艙'} · ${ap.mode||'OFF'}`);
  text('flag-ap-mode',ap.mode||'OFF');text('flag-ap-phase',ap.phase||'遊戲飛行輔助 · 選模式啟用');
  const tugLive=['connected','stopped','pushing'].includes(g.tug);$('flag-tug-remote')?.classList.toggle('connected',tugLive);text('flag-remote-lamp',tugLive?'● 已連線':'待命');
  text('flag-ground-status',g.status||'停靠登機門後可呼叫地勤。');text('flag-ground-brief',g.locked?'地勤作業中':g.status||'未連接');
  text('flag-traffic',`${state.traffic??12} 架空中交通`);
  text('flag-fuel',`FUEL ${Number.isFinite(state.fuel)?Math.round(state.fuel*100)+'%':'—'}`);
  syncInput('flag-target',state.target||state.airport);syncInput('flag-alt',ap.altFt);syncInput('flag-spd',ap.spdKt);
  document.querySelectorAll('[data-cam]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.cam)===camera)));
  document.querySelectorAll('[data-ap]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.ap==='off'?!ap.alt&&!ap.spd&&!ap.nav&&!ap.ils:!!ap[b.dataset.ap])));
  document.querySelectorAll('[data-ground]').forEach(b=>{
    const k=b.dataset.ground;
    let on=false;
    if(k==='bridge')on=['extending','docked','connected','extended','retracting'].includes(g.bridge);
    else if(k==='call')on=['approaching','connected','pushing','stopped'].includes(g.tug);
    else if(k==='catering'||k==='baggage')on=String(g.vehicle||'').split(',').some(v=>v===k||(v.startsWith(k+':')&&!v.endsWith(':idle')));
    else if(['left','straight','right'].includes(k))on=g.tug==='pushing'&&Number(g.steer)===({left:-1,straight:0,right:1})[k];
    else if(k==='stop')on=g.tug==='stopped';
    else if(k==='disconnect')on=g.tug==='departing';
    b.setAttribute('aria-pressed',String(on));
  });
  const tower=$('flag-tower-subject');if(tower){tower.dataset.towerSubject=state.subject==='peer'?'self':'peer';tower.setAttribute('aria-pressed',String(state.subject==='peer'));tower.textContent=state.subject==='peer'?'塔台 · 返回自己':'塔台 · 觀看朋友'}
  const cat=$('flag-catapult');if(cat){cat.disabled=!((nearest||state.airport)==='carrier'&&state.onGround&&['f18','f22'].includes(state.plane));cat.title=cat.disabled?'需使用 F/A-18 或 F-22 並停在航艦甲板上':'簡化遊戲彈射，非操作教學'}
  root.setAttribute('aria-label',`即時飛行模擬 · ${NAMES[state.plane]||'飛機'} · ${cameraNames[camera-1]||'駕駛艙'}`);
}
