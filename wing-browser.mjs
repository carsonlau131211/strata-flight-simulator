import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';

// Real browser UI and WebRTC, with two independent browser processes/profiles.
// No network mocks, same-tab channels, fake poses, or access to game internals.
// Default: original F-22/C172 coverage. Add --airliners for B748/A359.
// Existing HTTP(S) URL and --manual arguments continue to work in any order.
const args=process.argv.slice(2);const mode=args.includes('--manual')?'manual':'auto';
const aircraft=args.includes('--airliners')?['b748','a359']:['f22','c172'];
let url=args.find(x=>/^https?:\/\//.test(x)),server,paired=false;
if(!url){const html=await readFile('dist/index.html');server=createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html; charset=utf-8'});res.end(html)});await new Promise(r=>server.listen(0,'127.0.0.1',r));url=`http://127.0.0.1:${server.address().port}/index.html`;}
const opt={executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']};
const browsers=[];const errors=[];const players=[];const peerConnections=[];
async function openGame(p,u){await p.goto(u,{waitUntil:'domcontentloaded',timeout:90000});if((await p.title()).includes('Notice'))await p.getByText('Open the page',{exact:true}).click();await p.locator('#launch').waitFor({state:'attached'});}
const wait=(p,id,fn,arg)=>p.waitForFunction(([id,f,x])=>{const el=document.getElementById(id);return f==='notempty'?el&&el.value.length>0:f==='phase'?el?.dataset.phase===x:el?.dataset.remote===x},[id,fn,arg],{timeout:85000});
async function setup(p,id){await p.locator('#wing-close').click();await p.locator(`[data-plane=${id}]`).click();await p.selectOption('#spawn','harbor');await p.locator('[data-act=settings]').click();await p.locator('[data-quality=low]').click();await p.locator('[data-act=back]').click();}
async function activate(p,selector){const button=p.locator(selector);await button.waitFor({state:'visible'});await button.focus();await p.keyboard.press('Enter');}
async function verifyRenderedPeer(p,id){
  await p.waitForFunction(id=>document.getElementById('wing-hud')?.dataset.model===id,id,{timeout:55000});
  // placeTag executes only after createAircraft(id), scene attachment, and the
  // real model's interpolated world transform. A received pose alone cannot pass.
  const label=id==='f22'?'F-22':id.toUpperCase();
  await p.locator('#wing-tag').waitFor({state:'visible'});
  assert.ok((await p.locator('#wing-tag').textContent()).includes('/ '+label+' ·'),'rendered remote aircraft label does not match the peer');
  await p.waitForFunction(()=>Number(document.getElementById('sim')?.dataset.renderedFrames)>0,null,{timeout:55000});
  const frames=Number(await p.locator('#sim').getAttribute('data-rendered-frames'));
  assert.ok(Number.isFinite(frames)&&frames>0,'production WebGL scene did not render');
  await p.waitForFunction(n=>Number(document.getElementById('sim')?.dataset.renderedFrames)>n,frames,{timeout:55000});
}
async function verifyTower(p){
  await p.keyboard.press('Digit4');
  await p.waitForFunction(()=>document.querySelector('#sim')?.dataset.camera==='4',null,{timeout:55000});
  if(await p.locator('#flag-station').getAttribute('open')===null)await p.locator('#flag-station > summary').click();
  const button=p.locator('#flag-tower-subject');
  assert.equal(await button.getAttribute('aria-pressed'),'false','tower should initially track the local aircraft');
  await button.click();
  await p.waitForFunction(()=>document.querySelector('#sim')?.dataset.camera==='4'&&document.querySelector('#sim')?.dataset.subject==='peer'&&document.querySelector('#flag-tower-subject')?.getAttribute('aria-pressed')==='true',null,{timeout:55000});
  // data-tower-subject is the NEXT action, not the current subject.
  assert.equal(await button.getAttribute('data-tower-subject'),'self','tower subject=peer did not publish its return-to-self action');
  assert.match(await button.textContent(),/返回自己/);
  await button.click();
  await p.waitForFunction(()=>document.querySelector('#flag-tower-subject')?.getAttribute('aria-pressed')==='false',null,{timeout:55000});
  assert.equal(await p.locator('#sim').getAttribute('data-subject'),'self');
  await p.locator('#flag-station > summary').click();
  await p.keyboard.press('Digit3');
  await p.waitForFunction(()=>document.querySelector('#sim')?.dataset.camera==='3',null,{timeout:55000});
}
try{
  for(let i=0;i<2;i++){
    const b=await chromium.launch(opt);browsers.push(b);
    const p=await b.newPage({viewport:{width:640,height:400},ignoreHTTPSErrors:true});p.setDefaultTimeout(75000);
    p.on('pageerror',err=>errors.push(String(err)));p.on('console',m=>{if(m.type()==='error'&&/shader error|uncaught|WebGLProgram/i.test(m.text()))errors.push(m.text())});
    const webs=[];p.on('websocket',ws=>webs.push(ws.url()));peerConnections.push(webs);players.push(p);
  }
  const[a,b]=players;const direct=new URL(url);direct.searchParams.set('multiplayer','1');await openGame(a,direct.href);await a.locator('#wing-lobby[open]').waitFor();assert.equal(await a.locator('#wing-lobby').getAttribute('data-phase'),'idle');
  assert.equal(peerConnections[0].filter(x=>x.includes('peerjs')).length,0,'solo/lobby entry initiated remote signalling');
  if(mode==='auto'){
    await a.locator('#wing-host').click();await wait(a,'wing-room-code','notempty');const invite=await a.locator('#wing-share-url').inputValue();const code=await a.locator('#wing-room-code').inputValue();assert.match(code,/^[A-Z2-9]{8}$/);assert.equal(new URL(invite).searchParams.get('room'),code);console.log('Room ready; testing the generated guest invite');
    await openGame(b,invite);await b.locator('#wing-lobby[open]').waitFor();assert.equal(await b.locator('#wing-join-input').inputValue(),code);assert.equal(await b.locator('#wing-lobby').getAttribute('data-phase'),'idle');await b.locator('#wing-join').click();
  }else{
    await openGame(b,direct.href);await Promise.all(players.map(p=>p.locator('#wing-manual summary').click()));await a.locator('#wing-manual-host').click();await wait(a,'wing-offer-out','notempty');await b.locator('#wing-offer-in').fill(await a.locator('#wing-offer-out').inputValue());await b.locator('#wing-manual-join').click();await wait(b,'wing-answer-out','notempty');await a.locator('#wing-answer-in').fill(await b.locator('#wing-answer-out').inputValue());await a.locator('#wing-manual-accept').click();
  }
  // Connect before either flight launches: software shader compilation is busy.
  await Promise.all(players.map(p=>wait(p,'wing-lobby','phase','connected')));paired=true;console.log(mode+': connected, host and guest');
  await Promise.all([setup(a,aircraft[0]),setup(b,aircraft[1])]);await Promise.all(players.map(p=>p.locator('#launch').click()));await Promise.all(players.map(p=>p.locator('#loading[hidden]').waitFor({state:'attached'})));
  await Promise.all(players.map(p=>wait(p,'wing-hud','remote','flying')));await Promise.all([verifyRenderedPeer(a,aircraft[1]),verifyRenderedPeer(b,aircraft[0])]);
  const first=await a.locator('#wing-hud').getAttribute('data-position');assert.ok(first,'no remote model pose');await b.keyboard.down('KeyD');try{await a.waitForFunction(x=>{const t=document.querySelector('#wing-hud')?.dataset.position;return t&&t!==x},first,{timeout:35000})}finally{await b.keyboard.up('KeyD')};console.log('Both rendered '+aircraft.join(' / ')+'; remote pose changed over the channel.');
  await Promise.all(players.map(verifyTower));await Promise.all([verifyRenderedPeer(a,aircraft[1]),verifyRenderedPeer(b,aircraft[0])]);console.log('Both verified tower view 4 and subject=peer, then returned to local chase view.');
  await activate(b,'[data-act=pause]');await wait(a,'wing-hud','remote','paused');await activate(b,'[data-act=resume]');await wait(a,'wing-hud','remote','flying');await activate(b,'[data-act=pause]');await activate(b,'[data-act=hangar]');await wait(a,'wing-hud','remote','hangar');
  await b.locator('#wing-open').click();await b.locator('#wing-leave').click();await wait(b,'wing-lobby','phase','idle');await a.waitForFunction(()=>document.querySelector('#wing-lobby')?.dataset.phase!=='connected');
  assert.deepEqual(errors,[]);console.log('PASS '+mode+' '+aircraft.join('/')+': join, two live models, pose updates, tower/peer, independent pause/resume, hangar, leave, no runtime errors.');
} catch(err){for(const p of players)console.error('State',await p.evaluate(()=>({page:document.title,phase:document.querySelector('#wing-lobby')?.dataset.phase,err:document.querySelector('#wing-error')?.textContent,flightVisible:!document.querySelector('#sim')?.hidden,report:document.querySelector('#modtitle')?.textContent,detail:document.querySelector('#errormsg')?.textContent,remote:document.querySelector('#wing-hud')?.dataset.remote,model:document.querySelector('#wing-hud')?.dataset.model,camera:document.querySelector('#sim')?.dataset.camera,towerPeer:document.querySelector('#flag-tower-subject')?.getAttribute('aria-pressed')})).catch(()=>({})));console.error('Browser errors:',errors);if(mode==='auto'&&!paired&&new URL(url).hostname==='127.0.0.1')console.error('If production signalling only supports public origins, publish the current production bundle first and rerun this command with its public HTTP(S) URL.');throw err;}finally{
  // Release room IDs and native channels explicitly, including failed tests.
  for(const p of players){try{if(await p.locator('#wing-open').isVisible())await p.locator('#wing-open').click({timeout:5000});if(await p.locator('#wing-leave').isVisible())await p.locator('#wing-leave').click({timeout:5000});}catch{/* Browser close/pagehide is the final cleanup fallback. */}}
  await Promise.all(browsers.map(b=>b.close()));server?.close();
}
