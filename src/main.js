import {AIRPORTS,FLEET_IDS,NAMES} from './atlas.js';
import {initFlagUI} from './flag-ui.js';
import {initWingLobby} from './wing-lobby.js';
import {initIcons,ico} from './icons.js';import * as sim from './simulator.js';
import h1 from '../art/c172.webp';import h3 from '../art/f22.webp';import a1 from '../art/thumb-c172.png';import a2 from '../art/thumb-b738.png';import a3 from '../art/thumb-f22.png';
const $=s=>document.querySelector(s), key='strata.flightlog.v1', pkey='strata.prefs.v1';
const fleetInfo={
 b748:['B748','FLAGSHIP','四發廣體客機','標誌性的上層隆起與四具引擎。選登機門出發，體驗地勤與後推。'],
 b77w:['B77W','LONG HAUL','雙發長程客機','修長機身與大型雙引擎，適合跨機場巡航。'],
 a359:['A359','LONG HAUL','雙發廣體客機','流線機鼻與彎曲翼尖；可從機翼窗觀看機翼。'],
 a388:['A388','DOUBLE DECK','四發雙層客機','完整雙層機身與四具引擎，轉向及減速需要預留空間。'],
 conc:['CONC','SUPERSONIC','四發超音速客機','細長機身與三角翼，使用原創 STRATA 商業塗裝。'],
 f22:['F-22','SUPERSONIC','雙發軍機 · 非作戰展示','選「音障試飛」觀察凝結雲與音爆；軍機只作非作戰視覺展示。'],
 f18:['F/A-18','CARRIER','雙發軍機 · 非作戰展示','可在虛構航艦體驗簡化遊戲彈射；沒有武器或戰術系統。'],
 c172:['C172','PISTON','單發活塞螺旋槳教練機','高翼設計、活塞引擎與固定起落架，適合第一次探索海港。'],
 b738:['B738','AIRLINER','雙發窄體客機','經典雙發客機；放下襟翼與起落架，穩定對準跑道進場。']
};
const initialThumbs={c172:a1,b738:a2,f22:a3};
const meta=Object.fromEntries(FLEET_IDS.map(id=>{const [short,cat,type,note]=fleetInfo[id];return [id,{name:NAMES[id],short,cat,type,note,thumb:initialThumbs[id]||null}]}));
const clocks={day:['sun','白天'],sunset:['sunset','黃昏'],night:['moon','星夜']};
const modes={harbor:'風景巡航',runway:'跑道起飛',approach:'ILS 進場',gate:'登機門出發',sonic:'音障試飛'};
const qNames={auto:'自動',high:'高畫質',medium:'均衡',low:'效能'};let storeOK=true;
function read(k,d){try{let a=JSON.parse(localStorage.getItem(k));return a&&typeof a==='object'?{...d,...a}:d}catch{return d}}
function write(k,x){try{localStorage.setItem(k,JSON.stringify(x))}catch{storeOK=false}}
let prefs=read(pkey,{id:'c172',spawn:'harbor',airport:'harbour',livery:'jade',view:1,time:'sunset',quality:'auto',muted:false});
function validatePrefs(){
 if(!meta[prefs.id])prefs.id='c172';
 if(!modes[prefs.spawn]||(prefs.spawn==='sonic'&&prefs.id!=='f22'))prefs.spawn='harbor';
 if(!AIRPORTS.some(a=>a.id===prefs.airport))prefs.airport='harbour';
 if(!['jade','ember','ocean'].includes(prefs.livery))prefs.livery='jade';
 if(!Number.isInteger(Number(prefs.view))||Number(prefs.view)<1||Number(prefs.view)>6)prefs.view=1;else prefs.view=Number(prefs.view);
 if(!clocks[prefs.time])prefs.time='sunset';if(!qNames[prefs.quality])prefs.quality='auto';
}
validatePrefs();
const params=new URLSearchParams(location.search);
if(location.hash==='#sonic'||params.get('flight')==='sonic')Object.assign(prefs,{id:'f22',spawn:'sonic',view:3});
if(params.get('flagship')==='1')Object.assign(prefs,{id:'b748',spawn:'gate',airport:'harbour',view:1});
// Shared preset entry point for integrations. The next launch receives the same prefs.view.
export function applyFlightPreset(preset={}){Object.assign(prefs,preset);validatePrefs();renderCards();renderClocks();syncDispatch();setPrefs();return {...prefs};}
let stats=read(key,{meters:0,seconds:0,landings:0,best:0,list:[]});if(!Array.isArray(stats.list))stats.list=[];for(const k of ['meters','seconds','landings','best'])if(!Number.isFinite(stats[k])||stats[k]<0)stats[k]=0;let credited=0,creditedTime=0,busy=false,modalView='',backTo='',sessionId='c172',lastCrash='',landingData=null;initIcons();const setPrefs=()=>write(pkey,prefs);const modal=$('#modal');function closeMod(){if(modal.open)modal.close();modalView=''}
function show(code,title,html,view,back=''){modalView=view;backTo=back;$('#modcode').textContent=code;$('#modtitle').textContent=title;$('#modbody').innerHTML=html;if(!modal.open)modal.showModal();modal.scrollTop=0}
function renderCards(){
 $('#cards').innerHTML=FLEET_IDS.map((id,idx)=>{const m=meta[id];return `<button class="aircard ${id===prefs.id?'selected':''}" data-plane="${id}" data-thumb="${m.thumb?'ready':'unavailable'}" aria-label="選擇 ${m.name}" aria-pressed="${id===prefs.id}"><div class="cardtop"><span class="tag">0${idx+1} / ${m.cat}</span><span class="radio">${ico('check')}</span></div><div class="thumb">${m.thumb?`<img src="${m.thumb}" alt="${m.name} 原創 3D 機模">`:`<span class="thumb-unavailable">${m.short}<br>機模預覽準備中</span>`}</div><div class="carddata"><span class="cardname">${m.name}</span><span class="cardtype">${m.type}</span></div></button>`}).join('');
 $('#herophoto').style.backgroundImage=`url("${prefs.spawn==='sonic'?h3:h1}")`;
 $('#planenote').textContent=meta[prefs.id].note;syncSpawn();
}
// esbuild embeds every matching local PNG into the standalone document. Missing art stays explicitly unavailable.
for(const id of FLEET_IDS){if(meta[id].thumb)continue;import(`../art/thumb-${id}.png`).then(asset=>{meta[id].thumb=asset.default;renderCards()}).catch(()=>{});}
function syncDispatch(){$('#airport').value=prefs.airport;$('#livery').value=prefs.livery;}
function syncSpawn(){
 const select=$('#spawn'),o=select.querySelector('option[value="sonic"]');const gate=select.querySelector('option[value="gate"]');if(gate){gate.disabled=prefs.airport==='carrier';if(gate.disabled&&prefs.spawn==='gate')prefs.spawn='runway';}
 if(prefs.id==='f22'&&!o)select.add(new Option('外海 · 音障試飛','sonic'));else if(prefs.id!=='f22'&&o)o.remove();
 if(prefs.spawn==='sonic'&&prefs.id!=='f22')prefs.spawn='harbor';select.value=prefs.spawn;
 const sonic=prefs.spawn==='sonic';$('#sonicnote').hidden=!sonic;
 const head=$('.herohead');head.querySelector('.light').innerHTML=sonic?'<span></span>FLIGHT TEST / ORIGINAL SCENERY':'<span></span>FIVE AIRPORTS / ORIGINAL SCENERY';
 head.querySelector('h1').innerHTML=sonic?'Mach One<span>.</span>':'Beyond the Harbour<span>.</span>';
 head.querySelector('h2').textContent=sonic?'F-22 音障視覺展示':'從海港，飛向五座機場';
 head.querySelector('p').textContent=sonic?'加大推力，觀察凝結雲與音爆。':'九款原創機模，六種視角。下一段航程由你決定。';
 $('.heroindex').textContent=sonic?'SCENERY ART / TEST':'SCENERY ART / HKG';
 $('#herophoto').style.backgroundImage=`url("${sonic?h3:h1}")`;syncDispatch();
}
function renderClocks(){$('#times').innerHTML=Object.entries(clocks).map(([id,[icon,label]])=>`<button data-time="${id}" aria-pressed="${prefs.time===id}">${ico(icon)}${label}</button>`).join('')}
const btn=(act,text,primary=false)=>`<button class="${primary?'primary':'secondary'}" data-act="${act}">${text}</button>`;const row=(k,v)=>`<div class="row"><span>${k}</span><b>${v}</b></div>`;const krow=(k,v)=>`<div class="keyrow"><kbd>${k}</kbd><span>${v}</span></div>`;
function help(back=''){show('FLIGHT MANUAL / 01','操作指南',`<div class="controlslist"><p>第一次飛行可選「風景上空」。首次預設已在風景空域飛行，從駕駛艙觀看；按 3 可切換環繞追蹤。機庫封面是情境插畫，不是所選飛機的照片。卡片預覽來自實際原創 3D 機模。</p><h3>飛行操控</h3>${krow('W / S','機頭向下 / 向上')}${krow('A / D','向左 / 向右滾轉')}${krow('Q / E','向左 / 向右方向舵')}${krow('Shift / Ctrl','增加 / 減少節流閥')}${krow('F / G','循環襟翼段數 / 收放起落架')}${krow('B','空中減速 / 地面輪煞車')}${krow('C','F-22 眼鏡蛇展示機動')}${krow('M','啟用滑鼠搖桿；按住畫面拖曳')}${krow('V / 1–6','循環六種視角 / 直接選視角')}${krow('T','切換飛行時段')}${krow('I / Esc','切換 ILS 36 引導 / 暫停')}<h3>六種即時視角</h3><p>1 駕駛艙、2 機翼窗、3 環繞追蹤、4 塔台、5 起落架、6 自由無人機。外部追蹤可拖曳環繞及縮放。自由無人機以方向鍵移動，Page Up / Down 改變高度。塔台可觀看自己或連線朋友的飛機，不是戰術視角。</p><h3>飛行控制站</h3><p>右上角控制站可收合，不會暫停飛行。選目的地並輸入 ALT（ft）或 SPD（kt），再啟用 ALT、SPD、NAV 或 ILS；OFF 解除輔助。登機門出發可接駁登機橋、餐車、行李車及呼叫拖車。收橋後使用直線或左右後推，再停止及斷開。</p><h3>九款飛機與五座機場</h3><p>Boeing 747-8、777-300ER、737-800，Airbus A350-900、A380，Concorde，F-22、F/A-18，以及 Cessna 172。選擇海港、赤沙、雪嶺、珊瑚島或遠洋航艦。軍機只有非作戰視覺展示，航艦彈射是簡化遊戲效果。</p><h3>觸控飛行</h3><p>左側搖桿往下拉會抬頭，往兩側拖曳會滾轉。長按右側 THR ＋／－ 調整推力，左右舵可修正航向。橫向握持可留出較大視野。</p><h3>F-22 音障試飛</h3><p>選「外海 · 音障試飛」後，按住 Shift 或手機的 THR + 把推力加滿。看著馬赫儀：接近音速時出現凝結雲，向上突破 Mach 1 時壓力波向外擴散，伴隨前後兩聲音爆。按 1 或 3 比較駕駛艙與環繞追蹤視角；駕駛艙內的音爆效果較輕。先減回次音速一段時間，再加速才會重新觸發。</p><h3>起飛與進場</h3><p>在 36 跑道加大推力，空速上升後輕按 S 抬頭。進場時從南方對準 360°，沿綠色框保持三度下降，接近地面時拉平。輕柔接地、靠近中線和準確對正跑道可提高分數。</p><p>Cessna 172 是單發活塞螺旋槳飛機，起落架固定，空中煞車是遊戲輔助。F-22 在空中推力超過 92% 時自動開啟後燃器。眼鏡蛇機動會消耗速度，有高度、空速與冷卻限制。</p><p class="subtle">STRATA 是原創娛樂作品。商業塗裝為虛構 STRATA 品牌；與航空公司、飛機製造商、微軟或軍方無關。原創模型與虛構地景僅供遊戲，並非飛行訓練。</p></div><div class="modactions">${btn('back',back?'返回暫停選單':'返回機庫',true)}</div>`,'help',back)}
function settings(back=''){show('SYSTEM / GRAPHICS & AUDIO','系統設定',`<h3>圖形品質</h3><p>自動模式會依實際幀率調整像素密度、雲層取樣與陰影。高畫質啟用 PBR 實體材質、動態光影與 bloom 泛光；較低畫質降低效果以維持效能。</p><div class="seg">${Object.entries(qNames).map(([k,v])=>`<button data-quality="${k}" aria-pressed="${k===prefs.quality}">${v}</button>`).join('')}</div><h3>引擎與音爆音效</h3><p>音爆帶有低頻，使用耳機時建議先調低音量；靜音不會關閉視覺衝擊波。</p><div class="seg"><button data-sound="on" aria-pressed="${!prefs.muted}">${ico('volume')} 開啟</button><button data-sound="off" aria-pressed="${!!prefs.muted}">靜音</button></div><p class="subtle">飛行時左下角顯示實際 FPS。畫質設定會儲存在這個瀏覽器。</p><p class="subtle">原創作品，與製造商或航空公司無關。STRATA 商業塗裝為虛構品牌；軍機僅作非作戰視覺展示。</p><div class="modactions">${btn('back',back?'返回暫停選單':'完成',true)}</div>`,'settings',back)}
const nm=m=>(m/1852).toFixed(1),duration=s=>Math.floor(s/60)+' 分 '+Math.floor(s%60)+' 秒';function log(){show('PILOT LOGBOOK / LOCAL','飛行紀錄',`<div class="statgrid"><div>總航程 · NM<b>${nm(stats.meters)}</b></div><div>安全降落<b>${Math.round(stats.landings)}</b></div><div>最佳評分<b>${stats.landings?stats.best:'—'}</b></div></div><h3>最近降落</h3>${stats.list.length?stats.list.slice(0,12).map(l=>`<div class="recrow"><span>${meta[l.id]?.name||'航班'}<small class="subtle"> · ${new Date(l.at).toLocaleDateString('zh-HK')}</small></span><b>${Number(l.score)}/100</b></div>`).join(''):'<p>尚未有降落紀錄。選擇「36 跑道 · ILS 進場」完成第一次降落。</p>'}<p class="subtle">累計飛行 ${duration(stats.seconds)}。安全降落與航程自動儲存在本機，不會上傳。</p>${!storeOK?'<p>此瀏覽器禁止儲存，紀錄只會保留到關閉頁面。</p>':''}<div class="modactions">${btn('back','返回機庫',true)}</div>`,'log')}
function save(f,t){if(!f)return;stats.meters+=Math.max(0,f.distance-credited);stats.seconds+=Math.max(0,t-creditedTime);credited=f.distance;creditedTime=t;write(key,stats)}function paused(){show('FLIGHT DECK / PAUSED','飛行已暫停',`${row('執飛機型',meta[sessionId].name)}${row('本次航程',nm(credited)+' NM')}${row('飛行時間',duration(creditedTime))}<div class="modactions">${btn('resume','繼續飛行',true)}${btn('simsettings','調整設定')}${btn('simhelp','操作指南')}${btn('hangar','返回機庫')}</div>`,'pause')}
const reasons={'Obstacle collision':'碰撞建築或障礙物','Water impact':'觸及海面','Terrain impact':'觸及地形','Gear-up impact':'起落架未放下','Hard landing':'接地下降率過高','Wing strike':'接地時坡度過大','Unsafe runway touchdown':'接地時未能穩定對準跑道','Runway excursion':'偏離跑道'};function crash(f,t){save(f,t);lastCrash=reasons[f.event]||'飛行中斷';show('FLIGHT REPORT / INCIDENT','本次飛行已結束',`${row('原因',lastCrash)}${row('航程',nm(credited)+' NM')}${row('飛行時間',duration(creditedTime))}<p>可以從相同起點重新出發，或返回機庫選擇其他任務。</p><div class="modactions">${btn('retry','重新飛行',true)}${btn('hangar','返回機庫')}</div>`,'crash')}
function land(f,t){save(f,t);const l=f.lastLanding;landingData=l;stats.landings++;stats.best=Math.max(stats.best,l.score);stats.list.unshift({id:sessionId,score:l.score,at:Date.now()});stats.list=stats.list.slice(0,24);write(key,stats);show('FLIGHT REPORT / TOUCHDOWN','安全降落',`<div class="statgrid"><div>降落評分<b>${l.score}</b></div><div>跑道<b>${l.runway}</b></div><div>航程 · NM<b>${nm(credited)}</b></div></div>${row('接地下降率',Math.round(l.sink*196.8504)+' ft/min')}${row('偏離中線',l.offset.toFixed(1)+' m')}${row('越過跑道入口距離',Math.round(l.longitudinal)+' m')}<p class="subtle">${storeOK?'已記入本機飛行紀錄。':'此瀏覽器無法寫入永久紀錄。'}繼續滑跑時，可用 B 煞車。</p><div class="modactions">${btn('resume','繼續滑跑',true)}${btn('hangar','返回機庫')}</div>`,'landing')}
function back(){if(modalView==='crash'||modalView==='error'){sim.leave();closeMod();return}if(modalView==='landing'||modalView==='pause'){closeMod();sim.resume();return}if(backTo==='pause'){paused();return}closeMod()}
function err(msg){show('SYSTEM / RENDERER','無法啟動飛行',`<p id="errormsg"></p><p>請使用支援 WebGL 2 的 Chrome、Edge、Firefox 或 Safari，並啟用硬體加速。若從應用程式內開啟，請改用系統瀏覽器。</p><div class="modactions">${btn('hangar','返回機庫',true)}</div>`,'error');$('#errormsg').textContent=msg}
async function launch(){if(busy)return;busy=true;closeMod();sim.audioGesture();sim.mute(prefs.muted);$('#loading').hidden=false;$('#launch').disabled=true;credited=creditedTime=0;sessionId=prefs.id;try{setPrefs();await sim.start(prefs)}catch(e){console.error(e);sim.leave();err(String(e?.message||e))}finally{$('#loading').hidden=true;$('#launch').disabled=false;busy=false}}
initFlagUI((key,value)=>sim.flagCommand(key,value));
sim.bindGame({save,pause:paused,guide:()=>help('pause'),time:t=>{prefs.time=t;setPrefs();renderClocks()},end:crash,landing:land,error:err});sim.mute(prefs.muted);$('#spawn').value=prefs.spawn;$('#spawn').addEventListener('change',e=>{prefs.spawn=e.target.value;syncSpawn();setPrefs()});for(const id of ['airport','livery'])$('#'+id).addEventListener('change',e=>{prefs[id]=e.target.value;if(id==='airport')syncSpawn();setPrefs()});$('#launch').addEventListener('click',launch);$('#modclose').onclick=back;modal.addEventListener('cancel',e=>{e.preventDefault();back()});modal.addEventListener('click',e=>{if(e.target===modal){const r=modal.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)back()}});
document.addEventListener('click',e=>{let b=e.target.closest('button');if(!b)return;let d=b.dataset;if(d.plane){prefs.id=d.plane;renderCards();setPrefs();return}if(d.time){prefs.time=d.time;renderClocks();setPrefs();return}if(d.quality){prefs.quality=d.quality;sim.setQuality(d.quality);setPrefs();settings(backTo);return}if(d.sound){prefs.muted=d.sound==='off';sim.mute(prefs.muted);setPrefs();settings(backTo);return}switch(d.act){case'home':closeMod();scrollTo({top:0,behavior:'smooth'});break;case'log':log();break;case'help':help();break;case'settings':settings();break;case'simsettings':settings('pause');break;case'simhelp':help('pause');break;case'back':back();break;case'resume':closeMod();sim.resume();break;case'hangar':sim.leave();closeMod();break;case'retry':sim.leave();launch();break;default:if(d.act)sim.action(d.act)}});
addEventListener('pagehide',()=>{if(sim.isActive())sim.pause()});renderCards();renderClocks();syncDispatch();

initWingLobby({launch,pause:()=>{if(sim.isActive())sim.pause()},isActive:()=>sim.isActive()});
