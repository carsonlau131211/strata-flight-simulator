import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
const src=process.argv.find(a=>/^https?:\/\//.test(a))||pathToFileURL(process.cwd()+'/dist/index.html').href;
const b=await chromium.launch({executablePath:process.env.CHROME_BIN||'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
try{
 const p=await b.newPage({viewport:{width:760,height:450},deviceScaleFactor:.75,ignoreHTTPSErrors:true});p.setDefaultTimeout(120000);const errors=[];p.on('pageerror',e=>errors.push(String(e)));p.on('console',m=>{if(/WebGLProgram|GL_INVALID|shader error|Uncaught/i.test(m.text()))errors.push(m.text())});
 const u=new URL(src);u.searchParams.set('flagship','1');await p.goto(u.href,{waitUntil:'domcontentloaded'});if((await p.title()).includes('Notice'))await p.getByText('Open the page',{exact:true}).click();await p.locator('[data-act=settings]').click();await p.locator('[data-quality=low]').click();await p.locator('[data-act=back]').click();
 for(const [air,id] of [['alpine','b748'],['carrier','f18']]){
  await p.locator(`button[data-plane="${id}"]`).click();await p.selectOption('#airport',air);await p.selectOption('#spawn','approach');await p.locator('#launch').click();await p.waitForFunction(()=>document.querySelector('#sim')?.dataset.renderedFrames>1,null,{timeout:120000,polling:250});
  const details=p.locator('#flag-station');if(!await details.evaluate(e=>e.open))await p.locator('#flag-toggle').click();if(!await p.locator('#flag-ap-panel').evaluate(e=>e.open))await p.locator('#flag-ap-panel summary').click();await p.locator('[data-ap=ils]').click();await p.waitForFunction(()=>document.getElementById('sim').dataset.apIls==='true',null,{polling:250});await p.locator('[data-cam="4"]').click();await p.locator('#flag-toggle').click();console.log('ILS captured',air,id);
  await p.waitForFunction(()=>document.querySelector('#modtitle')?.textContent==='安全降落'&&document.querySelector('dialog[open]'),null,{timeout:320000,polling:400});const state=await p.locator('#sim').evaluate(e=>({...e.dataset}));assert.equal(state.onGround,'true');assert.equal(state.airport,air);assert.ok(Number(state.speed)<.25);if(air==='carrier')assert.ok(['arrest','stopped'].includes(state.deckAction));console.log('PASS real browser touchdown and stop',air,id,state.apPhase,state.deckAction,await p.locator('.statgrid').innerText());await p.locator('[data-act=hangar]').click();
 }
 assert.deepEqual(errors,[]);console.log('PASS 2 real-browser ILS landings, safe rollout/score and no runtime errors.');
}finally{await b.close()}
