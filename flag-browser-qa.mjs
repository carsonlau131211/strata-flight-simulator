import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile, writeFile, mkdir, stat} from 'node:fs/promises';
import {resolve, dirname, extname, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';

// Only real browser input and read-only observations. No fake flight poses,
// forced clock, injected commands, source imports, network mocks or build writes.
const root=dirname(fileURLToPath(import.meta.url));
const argv=process.argv.slice(2);
const help=`STRATA V2.0 真實瀏覽器驗收（Chromium / SwiftShader，並非 RTX）
用法：node flag-browser-qa.mjs [https://公開網址] [選項]
  --smoke                       快速：出生點、六鏡頭、儀表、橋鎖、一次 AP 重開
  --relaunch-only               分段補測：服務車及三機場重開（沿用舊鏡頭／後推證據）
  --dist=路徑                   本機分發 HTML（預設 dist/index.html）
  --file                        以 file:// 開啟；預設啟動短暫本機 HTTP 伺服器
  --url=網址                    已有網址（自動加入 ?flagship=1）
  --out=路徑                    證據目錄（預設 /tmp/strata-v2-qa）
  --timeout=毫秒                一般觀測上限（預設 30000）
  --ground-timeout=毫秒         拖車／橋動畫上限（預設 90000）
  --launch-timeout=毫秒         首次 SwiftShader 啟動上限（預設 90000）
  --allow-missing-diagnostics    缺失鏡頭或儀表觀測記為 DEFERRED，不作 PASS
  --headed                      顯示獨立瀏覽器；仍使用 SwiftShader
  --help                        顯示本說明
完整驗收另含左右後推、停止／脫離、服務車、三機場 AP 重開及空中地勤鎖。
所有截圖與 JSON 報告只寫入證據目錄；不修改、重建或發佈遊戲。
`;
if(argv.includes('--help')){console.log(help);process.exit(0);}
const value=(k,d)=>argv.find(a=>a.startsWith(k+'='))?.slice(k.length+1)??d;
const known=['--smoke','--relaunch-only','--file','--headed','--allow-missing-diagnostics'];
for(const a of argv)if(a.startsWith('--')&&!known.includes(a)&&!/^--(dist|out|timeout|ground-timeout|launch-timeout|url)=/.test(a))throw Error('未知選項：'+a);
const smoke=argv.includes('--smoke'),relaunchOnly=argv.includes('--relaunch-only'), permissive=argv.includes('--allow-missing-diagnostics');
const timeout=Number(value('--timeout','30000')),groundTimeout=Number(value('--ground-timeout','90000'));
assert.ok(Number.isFinite(timeout)&&timeout>=1000&&Number.isFinite(groundTimeout)&&groundTimeout>=1000,'逾時值需至少 1000 ms');
const launchTimeout=Number(value('--launch-timeout','90000'));
assert.ok(Number.isFinite(launchTimeout)&&launchTimeout>=1000);
const out=resolve(value('--out','/tmp/strata-v2-qa')),dist=resolve(root,value('--dist','dist/index.html'));
let url=value('--url',argv.find(a=>/^https?:\/\//.test(a))),server,browser,page;
const errors=[],warnings=[];
const report={started:new Date().toISOString(),mode:relaunchOnly?'relaunch-only':smoke?'smoke':'full',renderer:'Chromium / ANGLE SwiftShader software rendering; not RTX',checks:[],deferred:['完整離原點自動降落由 flag-ap-test.mjs 驗證；本套件只測實際 UI 啟用與目的地'],screenshots:[],errors,warnings};
await mkdir(out,{recursive:true});
function checkpoint(name,detail){report.checks.push({name,status:'PASS',detail});console.log('PASS '+name);}
function deferred(name,detail){report.deferred.push(name+': '+detail);console.log('DEFERRED '+name+': '+detail);}
function missing(name){if(!permissive)assert.fail(name+' 缺少真實可觀測診斷；請公開唯讀欄位，或明確使用 --allow-missing-diagnostics');deferred(name,'分發版本未公開唯讀診斷');}
const digest=b=>createHash('sha256').update(b).digest('hex');
async function state(){return page.evaluate(()=>({...document.querySelector('#sim')?.dataset}));}
async function waitState(key,predicate,limit=timeout){const source=typeof predicate==='function'?String(predicate):'x=>x==='+JSON.stringify(String(predicate));return page.waitForFunction(({key,source})=>{const x=document.querySelector('#sim')?.dataset[key];return x!==undefined&&new Function('x','return ('+source+')(x)')(x);},{key,source},{timeout:limit,polling:200});}
async function shot(name,canvas=false){const path=resolve(out,name+'.png');const bytes=canvas?await page.locator('#scene canvas').first().screenshot({path}):await page.screenshot({path});report.screenshots.push(path);return digest(bytes);}
async function openDetails(id){const el=page.locator(id);if(await el.count()&&!await el.evaluate(e=>e.open))await el.locator(':scope > summary').click();}
async function station(){await openDetails('#flag-station');}
async function groundPanel(){await station();if(await page.locator('#flag-ground-panel').isHidden())await page.locator('#flag-ground-toggle').click();}
async function ground(key){await groundPanel();await page.locator(`[data-ground="${key}"]`).click();}
async function apPanel(){await station();await openDetails('#flag-ap-panel');}
async function ap(key){await apPanel();await page.locator(`[data-ap="${key}"]`).click();}
async function press(key,duration=0){await page.locator('#flag-toggle').focus(); // do not toggle the details panel
  if(duration){await page.keyboard.down(key);try{await page.waitForTimeout(duration);}finally{await page.keyboard.up(key);}}else await page.keyboard.press(key);
}
function coord(s){const x=String(s.coord??'').split(',').map(Number);assert.ok(x.length===3&&x.every(Number.isFinite),'#sim.dataset.coord 必須是真實 x,y,z');return x;}
function distance(a,b){return Math.hypot(...a.map((x,i)=>x-b[i]));}
function heading(s){const h=Number(s.heading);assert.ok(s.heading!==undefined&&Number.isFinite(h),'缺少真實 heading');return h;}
function angleDelta(a,b){let d=b-a; // Supports radians or degrees; sign assertions below use short motions.
  if(Math.abs(d)>180)d=((d+540)%360)-180;else if(Math.abs(d)>Math.PI&&Math.abs(a)<=Math.PI*2&&Math.abs(b)<=Math.PI*2)d=((d+Math.PI*3)%(Math.PI*2))-Math.PI;
  return d;
}
async function runtimeCheck(){const gl=await page.evaluate(()=>window.__flagQA.readGL());assert.deepEqual(gl.errors,[],'WebGL getError / context lost');assert.deepEqual(errors,[],'瀏覽器執行或 shader 錯誤');assert.ok(gl.draws>0,'沒有真實 WebGL draw calls');report.webgl=gl;}
async function cameraData(){return page.evaluate(()=>{const d=document.querySelector('#sim')?.dataset||{};const raw=d.cameraWorld??d.cameraPosition??d.cameraPos??d.camPosition??d.camPos;let pos;try{pos=raw?.trim().startsWith('[')?JSON.parse(raw):raw?.split(',').map(Number);}catch{}const fov=Number(d.cameraFov??d.cameraFOV??d.camFov),near=Number(d.cameraNear??d.camNear);return {pos,fov,near,raw};});}
async function rendered(count=2){const f=Number((await state()).renderedFrames);await page.waitForFunction(({f,count})=>Number(document.querySelector('#sim')?.dataset.renderedFrames)>f+count,{f,count},{timeout,polling:200});}
async function instruments(){return page.evaluate(()=>window.__flagQA.instruments());}
async function relaunch(airport,spawn='approach'){
  await page.keyboard.press('Escape');await page.locator('[data-act="hangar"]').click();await page.locator('#launch').waitFor({state:'visible'});
  await page.locator('button[data-plane="b748"]').click();await page.selectOption('#airport',airport);await page.selectOption('#spawn',spawn);await page.locator('#launch').click({timeout:launchTimeout});
  await page.waitForFunction(()=>{const s=document.querySelector('#sim');return s&&!s.hidden&&Number(s.dataset.renderedFrames)>1;},null,{timeout:launchTimeout,polling:200});
  const s=await state();assert.equal(s.airport,airport);assert.equal(s.aircraft??s.plane,'b748');assert.ok(coord(s).every(Number.isFinite));await station();
}
try{
  if(!url){await stat(dist);if(argv.includes('--file'))url=pathToFileURL(dist).href;else{
    const base=dirname(dist);server=createServer(async(req,res)=>{try{const path=resolve(base,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));if(path!==base&&!path.startsWith(base+sep)){res.writeHead(403);res.end();return;}const file=path===base?dist:path;const body=await readFile(file);res.writeHead(200,{'content-type':({'.html':'text/html; charset=utf-8','.js':'text/javascript','.png':'image/png','.css':'text/css','.webp':'image/webp'})[extname(file)]||'application/octet-stream','cache-control':'no-store'});res.end(body);}catch{res.writeHead(404);res.end('Not found');}});
    await new Promise(r=>server.listen(0,'127.0.0.1',r));url=`http://127.0.0.1:${server.address().port}/${encodeURIComponent(dist.split(sep).at(-1))}`;
  }}
  const u=new URL(url);u.searchParams.set('flagship','1');report.url=u.href;
  browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:!argv.includes('--headed'),args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
  page=await browser.newPage({viewport:{width:960,height:640},deviceScaleFactor:1,ignoreHTTPSErrors:true});page.setDefaultTimeout(timeout);
  page.on('pageerror',e=>errors.push(String(e)));page.on('console',m=>{if(/WebGL.*(error|lost)|GL_INVALID|WebGLProgram|shader error|uncaught/i.test(m.text()))errors.push(m.text());else if(m.type()==='error')warnings.push(m.text());});
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext,contexts=[],canvases=new Set(),observed=[],lost=[],metrics={draws:0};
    HTMLCanvasElement.prototype.getContext=function(type,...args){const ctx=original.call(this,type,...args);if(ctx&&/^(webgl2?|experimental-webgl)$/.test(type)&&!contexts.includes(ctx)){
      contexts.push(ctx);this.addEventListener('webglcontextlost',()=>lost.push('webglcontextlost'));
      for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced'])if(ctx[name]){const f=ctx[name].bind(ctx);ctx[name]=(...a)=>{metrics.draws++;return f(...a);};}
      const get=ctx.getError.bind(ctx);ctx.getError=()=>{const code=get();if(code)observed.push(code);return code;};
    }if(ctx&&type==='2d')canvases.add(this);return ctx;};
    window.__flagQA={readGL(){const renderers=[];for(const g of contexts){for(let i=0;i<20;i++){const code=g.getError();if(!code)break;}const e=g.getExtension('WEBGL_debug_renderer_info');renderers.push(e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER));}return {errors:[...observed,...lost],draws:metrics.draws,renderers};},instruments(){return [...canvases].filter(c=>/STRATA (PFD|ND|EICAS)/.test(c.getAttribute('aria-label')||'')).map(c=>{const pixels=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let hash=2166136261;for(let i=0;i<pixels.length;i+=97)hash=Math.imul(hash^pixels[i],16777619);return {label:c.getAttribute('aria-label'),width:c.width,height:c.height,hash:hash>>>0};});},textures(){return [...canvases].filter(c=>/STRATA (PFD|ND|EICAS)/.test(c.getAttribute('aria-label')||'')).map(c=>({label:c.getAttribute('aria-label'),data:c.toDataURL('image/png')}));}};
  });
  await page.goto(u.href,{waitUntil:'domcontentloaded',timeout:Math.max(timeout,45000)});
  if(/Notice/i.test(await page.title())){const link=page.getByText('Open the page',{exact:true});await link.waitFor({state:'visible'});await link.click();await page.locator('#launch').waitFor();const actual=new URL(page.url());if(actual.searchParams.get('flagship')!=='1'){actual.searchParams.set('flagship','1');await page.goto(actual.href,{waitUntil:'domcontentloaded'});}}
  await page.locator('#launch').waitFor({state:'visible'});
  assert.match(await page.locator('html').getAttribute('lang')||'',/^zh-(Hant|TW|HK)/i,'頁面需使用繁體中文');
  assert.equal(await page.locator('button[data-plane="b748"]').getAttribute('aria-pressed'),'true','?flagship=1 預設 747-8');
  assert.equal(await page.locator('#airport').inputValue(),'harbour');assert.equal(await page.locator('#spawn').inputValue(),'gate');
  assert.equal(await page.locator('button[data-plane]').count(),9,'九款飛機需有真實 UI 卡片');
  const airports=await page.locator('#airport option').evaluateAll(o=>o.map(e=>e.value));assert.deepEqual([...airports].sort(),['alpine','carrier','desert','harbour','island']);
  await page.selectOption('#livery','ocean');await page.selectOption('#livery','jade');
  await page.locator('[data-act="settings"]').first().click();await page.locator('[data-quality="low"]').click();assert.equal(await page.locator('[data-quality="low"]').getAttribute('aria-pressed'),'true');await page.locator('[data-act="back"]').click();
  await shot('00-hangar');checkpoint('旗艦預設／九機型／五機場／繁體中文／低畫質設定');
  await page.locator('#launch').click({timeout:launchTimeout});await page.waitForFunction(()=>{const s=document.querySelector('#sim');return s&&!s.hidden&&Number(s.dataset.renderedFrames)>1;},null,{timeout:launchTimeout,polling:200});
  let s=await state();assert.equal(s.aircraft??s.plane,'b748');assert.equal(s.airport,'harbour');assert.equal(s.grounded??s.onGround,'true');const gate=coord(s);assert.ok(Math.hypot(gate[0]-280,gate[2]-820)<3,'未在維港真實登機門');assert.equal(Number(s.traffic),12);assert.ok(Number(s.fuel)>0&&Number(s.fuel)<=1);await station();checkpoint('實際 747-8 維港登機門啟動／交通／燃油',s);
  if(!relaunchOnly){
  const cameraResults=[],views=[];report.cameras=cameraResults;
  for(let n=1;n<=6;n++){
    await press(String(n));await waitState('camera',String(n));await rendered(2);
    assert.equal(await page.locator(`[data-cam="${n}"]`).getAttribute('aria-pressed'),'true');
    const d=await cameraData();if(!Array.isArray(d.pos)||d.pos.length!==3||!d.pos.every(Number.isFinite)||!Number.isFinite(d.fov)||d.fov<=0){missing('鏡頭 '+n+' 位置／FOV');}else{assert.ok(d.fov>1&&d.fov<100);if(n===1)assert.ok(Math.abs(d.fov-61)<2,'駕駛艙 FOV');if(n===5)assert.ok(d.fov>=70,'起落架鏡頭 FOV');cameraResults.push({mode:n,...d});}
    views.push(await shot('camera-'+n,true));
    if(n===1){const a=await instruments();if(a.length!==3)missing('三個 CanvasTexture 儀表');else{
      assert.ok(a.every(x=>x.width>=768&&x.height>=768));const first=Number((await state()).glassFrames);await page.waitForFunction(old=>Number(document.querySelector('#sim')?.dataset.glassFrames)>old+2,first,{timeout,polling:200});const b=await instruments();assert.ok(b.some((x,i)=>x.hash!==a[i].hash),'儀表真實畫布像素未更新');
      for(const t of await page.evaluate(()=>window.__flagQA.textures())){const name=t.label.match(/PFD|ND|EICAS/)[0];const path=resolve(out,'instrument-'+name+'.png');await writeFile(path,Buffer.from(t.data.split(',')[1],'base64'));report.screenshots.push(path);}
      checkpoint('三個高解析儀表真實像素更新',{before:a,after:b});
    }}
  }
  assert.equal(new Set(views).size,6,'六鏡頭實際 WebGL 截圖應不同');if(cameraResults.length===6)for(let i=0;i<6;i++)for(let j=0;j<i;j++)assert.ok(distance(cameraResults[i].pos,cameraResults[j].pos)>.1,'鏡頭位置未分離');report.cameras=cameraResults;
  await press('v');await waitState('camera',x=>x==='1');checkpoint('鍵盤 1–6／V 與真實六鏡頭構圖');
  if(!smoke){await press('3');const before=await cameraData();const box=await page.locator('#scene canvas').first().boundingBox();await page.mouse.move(box.x+box.width*.48,box.y+box.height*.35);await page.mouse.down();await page.mouse.move(box.x+box.width*.62,box.y+box.height*.42,{steps:8});await page.mouse.up();await rendered(2);const after=await cameraData();if(before.pos&&after.pos)assert.ok(distance(before.pos,after.pos)>1,'環繞拖曳未改變鏡頭');await page.mouse.wheel(0,200);await rendered(2);const zoom=await cameraData();if(after.pos&&zoom.pos)assert.ok(distance(after.pos,zoom.pos)>1,'縮放未改變鏡頭');await press('6');await rendered(2);const drone=await cameraData();await page.keyboard.down('PageUp');try{await page.waitForFunction(y=>{const d=document.querySelector('#sim')?.dataset;const p=(d?.cameraWorld??d?.cameraPosition??d?.cameraPos)?.split(',').map(Number);return p?.[1]>y+1;},drone.pos?.[1]??0,{timeout,polling:200});}finally{await page.keyboard.up('PageUp');}await rendered(2);const higher=await cameraData();if(drone.pos&&higher.pos)assert.ok(higher.pos[1]>drone.pos[1]+1,'自由鏡頭 PageUp 無效');checkpoint('真實環繞拖曳／滾輪縮放／無人機高度');}
  await press('3');await ground('bridge');await waitState('groundBridge',x=>x==='docked',groundTimeout);assert.equal((await state()).groundLocked,'true');const locked=coord(await state());await press('Shift',650);await ground('straight');await ground('call');await page.waitForTimeout(350);s=await state();assert.ok(distance(locked,coord(s))<.1,'登機橋鎖定時移動了飛機');assert.notEqual(s.groundTug,'pushing');assert.match(s.groundStatus,/橋|撤離|拖車|連接/);await shot('ground-bridge-interlock');await ground('bridge');await waitState('groundBridge',x=>x==='retracted',groundTimeout);checkpoint('登機橋接駁／推力與後推硬鎖／真實收橋');
  if(!smoke){
    await ground('call');await waitState('groundTug',x=>x==='connected',groundTimeout);const base=coord(await state());await ground('straight');await page.waitForFunction(p=>{const q=document.querySelector('#sim')?.dataset.coord?.split(',').map(Number);return q?.length===3&&q[2]>p[2]+1;},base,{timeout,polling:200});await ground('stop');await waitState('groundTug',x=>x==='stopped');const stop=coord(await state());await page.waitForTimeout(400);assert.ok(distance(stop,coord(await state()))<.1,'停止後拖車仍移動');
    const h0=heading(await state());await ground('left');await page.waitForFunction(h=>{const d=document.querySelector('#sim')?.dataset.heading;return d!==undefined&&Math.abs(Number(d)-h)>.005;},h0,{timeout,polling:200});await page.waitForTimeout(350);await ground('stop');const h1=heading(await state());await ground('right');await page.waitForTimeout(1300);await ground('stop');const h2=heading(await state());assert.ok(angleDelta(h0,h1)*angleDelta(h1,h2)<0,'左右後推並未產生相反真實航向變化');await shot('ground-pushback');await ground('disconnect');await waitState('groundTug',x=>x==='departing'||x==='idle');assert.equal((await state()).groundLocked,'false');checkpoint('真實拖車接駁／直後推座標／左右航向／停止／脫離',{h0,h1,h2});
  }
  }
  if(!smoke){
    for(const key of ['baggage','catering']){await relaunch('harbour','gate');await ground(key);await waitState('groundVehicle',new Function('x','return x.includes('+JSON.stringify(key)+')'));await ground('call');assert.notEqual((await state()).groundTug,'approaching','服務車未撤離時拖車不應進入');await shot('ground-'+key);await ground(key);await waitState('groundVehicle',new Function('x','return x.includes('+JSON.stringify(key+':returning')+')'));assert.equal((await state()).groundLocked,'true');checkpoint('服務車進入／撤離命令與拖車互鎖：'+key);}deferred('服務車完整往返動畫','CPU SwiftShader 下路程較長；已實測 approaching/returning、互鎖及機庫重開，不宣稱完成卸載或撤離');
  }
  for(const airport of smoke?['desert']:['desert','alpine','island']){
    await relaunch(airport);const p=coord(await state());const expected={desert:[18500,7500],alpine:[-16500,14000],island:[8500,22500]}[airport];assert.ok(Math.abs(p[0]-expected[0])<1500&&Math.abs(p[2]-expected[1])<6500,'重開未移到所選離原點機場');
    await apPanel();assert.equal(await page.locator('#flag-target').inputValue(),airport);await page.selectOption('#flag-target',airport==='desert'?'island':'desert');await waitState('target',airport==='desert'?'island':'desert');await page.selectOption('#flag-target',airport);await waitState('target',airport);
    for(const [id,v,key] of [['#flag-alt','3500','apAltFt'],['#flag-spd','190','apSpdKt']]){await page.locator(id).fill(v);await page.locator(id).press('Tab');await waitState(key,v);}
    await ap('alt');await waitState('apAlt',x=>x==='true');await ap('spd');await waitState('apSpd',x=>x==='true');await ap('off');await waitState('apMode',x=>x==='OFF');
    await ap('nav');await waitState('apNav',x=>x==='true');assert.notEqual((await state()).apMode,'OFF');await ap('off');await waitState('apMode',x=>x==='OFF');
    await ap('ils');await waitState('apIls',x=>x==='true');assert.ok((await state()).apPhase,'ILS 缺少即時階段');await shot('ap-'+airport);await ap('off');await waitState('apMode',x=>x==='OFF');
    if(!smoke){const before=coord(await state());await ground('bridge');await ground('call');s=await state();assert.notEqual(s.groundBridge,'docked');assert.ok(['idle','off'].includes(s.groundTug),'空中地勤不應召喚或傳送');assert.ok(distance(before,coord(s))<400,'地勤命令使空中飛機跳躍');}
    checkpoint('實際重開／目的地／ALT SPD NAV ILS OFF：'+airport);
  }
  await runtimeCheck();checkpoint('真實 WebGL draw calls／無 GL 或執行錯誤');report.status=report.deferred.length>1?'PASS_WITH_DEFERRED_TESTS':'PASS';
}catch(e){report.status='FAIL';report.failure=String(e.stack||e);if(page){report.lastState=await state().catch(()=>({}));report.modal=await page.locator('#modal').innerText().catch(()=>null);await shot('FAIL').catch(()=>{});report.webgl=await page.evaluate(()=>window.__flagQA?.readGL()).catch(()=>null);}console.error(report.failure);process.exitCode=1;
}finally{report.finished=new Date().toISOString();await writeFile(resolve(out,'report.json'),JSON.stringify(report,null,2)+'\n');await browser?.close();if(server)await new Promise(r=>server.close(r));console.log('報告：'+resolve(out,'report.json'));}
