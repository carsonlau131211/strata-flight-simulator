// Optional native checks: node audio-check.mjs (private headless Chromium only).
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
const source=await readFile(new URL('./src/audio.js',import.meta.url),'utf8');
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
try {
  const page=await browser.newPage();
  const result=await page.evaluate(async source=>{
    (0,eval)(source.replace('export class EngineAudio','class EngineAudio')+'\nglobalThis.EngineAudio=EngineAudio;');
    const checks=[];
    const check=(ok,name)=>{if(!ok)throw Error(name);checks.push(name);};
    const wait=()=>new Promise(resolve=>setTimeout(resolve,35));
    const flight={throttle:.8,speed:290,mach:.85,augment:0,onGround:false};
    const a=new EngineAudio();
    // Automation evaluate may carry userActivation; model gesture eligibility
    // explicitly while retaining real native resume/suspend and synthesis.
    a._inGesture=()=>a._gestureDepth;
    check(!a.playSonicBoom(),'uninitialized rejects without creating context');
    check(!await a.init()&&a.context.state==='suspended','init without gesture suspends even under permissive browser policy');
    a._gestureDepth=true;
    check(await a.init(),'native AudioContext running');
    a._gestureDepth=false;a.update(1/60,flight,'f22');
    flight.mach=1.2;a.update(1/60,flight,'f22');
    check(a._booms.size===0,'Mach crossing never triggers a boom without explicit API call');
    check(a.playSonicBoom(),'live native boom starts');
    const cached=a._boomBuffer;
    check(a._booms.size===1,'one active shot');
    check(a.playSonicBoom('cockpit')&&a._booms.size===1&&a._boomBuffer===cached,'cache reused; overlap replaces rather than stacks');
    a.setMuted(true);
    check(a._booms.size===0&&!a.playSonicBoom(),'mute cancels active shot and rejects event');
    a.update(1/60,flight,'f22');a.setMuted(false);await wait();
    check(a._booms.size===0,'unmute/update has no replay backlog');
    check(a.playSonicBoom(),'new explicit event after unmute starts');
    await a.pause();
    check(a.context.state==='suspended'&&a._booms.size===0&&!a.playSonicBoom(),'pause suspends, cancels and rejects');
    a.update(1/60,flight,'f22');
    check(a.context.state==='suspended'&&!a.playSonicBoom(),'update cannot autoplay or queue while paused context');
    a._gestureDepth=true;await a.init();a._gestureDepth=false;
    check(a._booms.size===0,'gesture resume has no old event');
    a.playSonicBoom();await a.context.suspend();await wait();
    check(a._booms.size===0&&!a.playSonicBoom(),'external context suspension cleans and rejects');
    a._gestureDepth=true;await a.init();a._gestureDepth=false;
    a.playSonicBoom();a.update(1/60,flight,'b738');
    check(a._booms.size===0&&!a.playSonicBoom(),'aircraft switch cancels and non-F22 rejects');
    a.update(1/60,flight,'f22');a.playSonicBoom();
    a.update(1/60,{...flight},'f22');
    check(a._booms.size===0,'new flight identity cancels old tail');
    a.playSonicBoom();a.update(1/60,a._lastFlight,'f22','cockpit');
    check(a._booms.size===0,'switch to cockpit cancels external tail');
    a.playSonicBoom('cockpit');const ended=[...a._booms][0];
    ended.source.stop();await wait();
    check(a._booms.size===0,'native onended releases transient graph');
    a.playSonicBoom();await a.context.close();await wait();
    check(a._booms.size===0&&!a.playSonicBoom(),'closed context cancels and rejects without backlog');
    await a.dispose();check(a._nodes.length===0&&a._booms.size===0&&a.context===null,'dispose clears persistent and transient nodes');

    const stats=data=>{
      let peak=0,energy=0,sum=0,finite=true;
      for(const x of data){peak=Math.max(peak,Math.abs(x));energy+=x*x;sum+=x;finite&&=Number.isFinite(x);}
      return {peak,rms:Math.sqrt(energy/data.length),mean:sum/data.length,finite};
    };
    const buffers=[];
    for(const rate of [44100,48000]) {
      const e=new EngineAudio();e.context=new OfflineAudioContext(1,rate*3,rate);
      const one=e._makeBoomBuffer(),two=e._makeBoomBuffer();
      const d=one.getChannelData(0),d2=two.getChannelData(0),s=stats(d);
      check(d.every((x,i)=>x===d2[i]),`deterministic samples at ${rate} Hz`);
      check(s.finite&&s.peak<=.780001&&s.peak>.779&&d[0]===0&&d[d.length-1]===0,`bounded finite fade endpoints at ${rate} Hz`);
      check(Math.abs(s.mean)<.001,`near-zero DC at ${rate} Hz`);
      buffers.push({rate,channels:one.numberOfChannels,seconds:one.duration,...s});
    }
    // OfflineAudioContext stays suspended until rendering. Override only its
    // read-only state getter so playSonicBoom can schedule native nodes before
    // rendering; all buffers, filters, compressor and output are real Chromium.
    const render=async ({view='chase',engine=false,boom=true,cancel=false,settled=false,rate=48000}={})=>{
      const e=new EngineAudio(),c=new OfflineAudioContext(2,rate*4,rate);e.context=c;
      Object.defineProperty(c,'state',{configurable:true,get:()=> 'running'});
      let seed=7123;const random=Math.random;
      Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
      try{e._build();}finally{Math.random=random;}
      e._initialized=true;e._paused=false;e._id='f22';e._lastFlight={throttle:1,speed:420,mach:1.05,augment:1};
      if(engine)e._apply(e._lastFlight,'f22',1/60,view);
      else e.master.gain.value=.55;
      let rendering;
      if(settled) {
        const suspension=c.suspend(.9);rendering=c.startRendering();await suspension;
      }
      if(boom)check(e.playSonicBoom(view),'offline native shot scheduled');
      if(cancel)e._stopBooms();
      if(settled)await c.resume();else rendering=c.startRendering();
      const output=await rendering,left=output.getChannelData(0),right=output.getChannelData(1);
      const s=stats(left);check(s.finite&&s.peak<.8,`rendered headroom ${view} engine=${engine}`);
      check(left.every((x,i)=>x===right[i]),'identical channels; mono fold-down has no cancellation');
      if(boom&&!cancel)check(e._booms.size===0,'offline natural end cleans shot graph');
      return s;
    };
    const external=await render(),cockpit=await render({view:'cockpit'});
    check(cockpit.rms<external.rms*.5&&cockpit.peak<external.peak*.5,'cockpit is substantially subdued');
    const combined=await render({engine:true}),engineOnly=await render({engine:true,boom:false});
    const settledCombined=await render({engine:true,settled:true});
    const canceled=await render({cancel:true});check(canceled.peak===0,'canceled boom leaves exactly silent render (no queued tail)');
    const e=new EngineAudio();e.context=new OfflineAudioContext(1,48000,48000);e._build();
    e._target=(p,v)=>{p.value=v;};
    const f={throttle:.8,speed:290,mach:.7,augment:0};e._apply(f,'f22');
    const baseline={hz:e.raptorEngines[0].core.osc.frequency.value,exhaust:e.raptorEngines[0].exhaust.gain.value,air:e.transonic.gain.value};
    e._apply({...f,mach:1,augment:1},'f22');
    check(e.raptorEngines[0].core.osc.frequency.value>baseline.hz&&e.raptorEngines[0].exhaust.gain.value>baseline.exhaust&&e.transonic.gain.value>baseline.air,'F22 Mach/augment raise whine, exhaust and transonic buffet');
    check(e.raptorEngines[0].core.osc.frequency.value!==e.raptorEngines[1].core.osc.frequency.value,'distinct detuned twin cores');
    check(e.jet.gain.value===0&&e.ab.gain.value===0&&e.raptor.gain.value===1,'F22 does not stack generic jet/afterburner');
    e._apply(f,'b738');const generic=[e.jet.gain.value,e.whine.gain.value,e.wind.gain.value,e.jetFilter.frequency.value];
    e._apply({...f,mach:2,augment:1},'b738');
    check(generic.every((x,i)=>x===[e.jet.gain.value,e.whine.gain.value,e.wind.gain.value,e.jetFilter.frequency.value][i])&&e.raptor.gain.value===0,'non-F22 audible engine targets unchanged by Mach/augment');
    return {checks:checks.length,buffers,renders:{external,cockpit,combined,settledCombined,engineOnly,canceled}};
  },source);
  assert(result.checks>=30);
  console.log(JSON.stringify(result,null,2));
} finally {await browser.close();}
