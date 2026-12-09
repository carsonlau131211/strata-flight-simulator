// Procedural aircraft audio, with no external assets or dependencies.
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const num = (x, fallback = 0) => Number.isFinite(x) ? x : fallback;

/**
 * Call init() from a start/resume user gesture. update() never resumes audio
 * outside a gesture. pause() suspends the entire AudioContext, not just volume.
 * IDs containing cessna/c172/piper/prop/piston/turboprop are prop aircraft;
 * glider/sailplane are unpowered; other IDs use the jet sound profile.
 */
export class EngineAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this._paused = true;
    this._initialized = false;
    this._generation = 0;
    this._lastFlight = null;
    this._id = '';
    this._view = 'chase';
    this._booms = new Set();
    this._boomBuffer = null;
    this._nodes = [];
    this._gestureDepth = false;
    this._unlock = event => {
      if (!event.isTrusted || this._paused) return;
      this._gestureDepth = true;
      this._resumeFromGesture();
      this._gestureDepth = false;
    };
  }

  /** Initialize once; returns Promise<boolean> (whether context is running). */
  async init() {
    this._paused = false;
    if (!this.context) {
      const host = typeof window !== 'undefined' ? window : globalThis;
      const AudioContextClass = host.AudioContext || host.webkitAudioContext;
      if (!AudioContextClass) return false;
      try {
        this.context = new AudioContextClass({latencyHint:'interactive'});
        this._build();
        this._initialized = true;
        this._stateChanged = () => {
          if (this.context && this.context.state !== 'running') this._stopBooms();
        };
        this.context.addEventListener('statechange', this._stateChanged);
        if (typeof window !== 'undefined') {
          window.addEventListener('pointerdown',this._unlock,{passive:true});
          window.addEventListener('touchend',this._unlock,{passive:true});
          window.addEventListener('keydown',this._unlock);
        }
        // A context may start running on permissive browsers. Do not allow it
        // to run unless initialization is happening inside a user gesture.
        if (!this._inGesture() && this.context.state === 'running') {
          await this.context.suspend();
        }
      } catch (_) {
        if (this.context) { try { await this.context.close(); } catch (_) {} }
        this.context = null;
        this._initialized = false;
        return false;
      }
    }
    if (this._lastFlight) this._apply(this._lastFlight,this._id,1/60,this._view);
    return this._resumeFromGesture();
  }

  _inGesture() {
    return this._gestureDepth || (typeof navigator !== 'undefined' &&
      navigator.userActivation && navigator.userActivation.isActive === true);
  }

  async _resumeFromGesture() {
    const c=this.context;
    if (!c || this._paused || c.state==='closed') return false;
    if (c.state==='running') return true;
    if (!this._inGesture()) return false;
    const generation=this._generation;
    try {
      await c.resume();
      // A pause can arrive while the resume promise is pending.
      if (this._paused || generation!==this._generation) {
        await c.suspend();
        return false;
      }
      return c.state==='running';
    } catch (_) { return false; }
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.muted) this._stopBooms();
    if(this.context && this.master) this._target(this.master.gain,
      this.muted || this._paused ? 0 : .55,.035);
    // Unmuting does not resume a suspended context.
  }

  /** dt is seconds. Safe before init; remembers the latest flight state. */
  update(dt, flight, id = '', view = 'chase') {
    if (!flight) return;
    const nextId=String(id ?? '');
    const nextView=view==='cockpit' || view===1 ? 'cockpit' : 'chase';
    if (nextId!==this._id || flight!==this._lastFlight || nextView!==this._view) {
      this._generation++;
      this._stopBooms();
    }
    this._lastFlight=flight; this._id=nextId; this._view=nextView;
    // The parent stops calling update while paused. First update after pause
    // arms gesture unlocking, but cannot itself bypass autoplay restrictions.
    this._paused=false;
    if(!this.context || !this._initialized || this.context.state==='closed') return;
    if(this.context.state!=='running') this._stopBooms();
    this._apply(flight,this._id,num(dt,1/60),this._view);
    if(this.context.state!=='running' && this._inGesture()) this._resumeFromGesture();
  }

  /** Suspend all synthesis immediately. Call init() in the resume gesture. */
  pause() {
    this._paused=true;
    this._generation++;
    this._stopBooms();
    const c=this.context;
    if(!c || c.state==='closed') return Promise.resolve();
    if(this.master) {
      this.master.gain.cancelScheduledValues(c.currentTime);
      this.master.gain.setValueAtTime(0,c.currentTime);
    }
    return c.suspend().catch(()=>{});
  }

  _target(param,value,tau=.12) {
    const t=this.context.currentTime;
    // Cancel only future targets, retaining the current smoothed value.
    if(typeof param.cancelAndHoldAtTime==='function') param.cancelAndHoldAtTime(t);
    else { const current=param.value; param.cancelScheduledValues(t); param.setValueAtTime(current,t); }
    param.setTargetAtTime(value,t,Math.max(.01,tau));
  }

  _gain(value=0) {
    const g=this.context.createGain();g.gain.value=value;this._nodes.push(g);return g;
  }

  _osc(type,hz,destination,gain=1) {
    const o=this.context.createOscillator(); o.type=type; o.frequency.value=hz;
    const g=this._gain(gain);o.connect(g);g.connect(destination);o.start();
    this._nodes.push(o); return {osc:o,gain:g};
  }

  _filter(type,hz,q=.7) {
    const f=this.context.createBiquadFilter();f.type=type;f.frequency.value=hz;f.Q.value=q;
    this._nodes.push(f); return f;
  }

  _noise(destination,offset=0) {
    const source=this.context.createBufferSource();source.buffer=this._noiseBuffer;
    source.loop=true;source.connect(destination);source.start(0,offset);
    this._nodes.push(source);return source;
  }

  _build() {
    const c=this.context;
    this.master=this._gain(0);
    const compressor=c.createDynamicsCompressor();
    compressor.threshold.value=-15;compressor.knee.value=14;
    compressor.ratio.value=5;compressor.attack.value=.008;compressor.release.value=.18;
    this.master.connect(compressor);compressor.connect(c.destination);this._nodes.push(compressor);
    const buffer=c.createBuffer(1,Math.ceil(c.sampleRate*3),c.sampleRate);
    const data=buffer.getChannelData(0);
    // Pink-ish noise is less abrasive than white noise at engine frequencies.
    let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
    for(let i=0;i<data.length;i++) {
      const white=Math.random()*2-1;
      b0=.99886*b0+white*.0555179;b1=.99332*b1+white*.0750759;
      b2=.969*b2+white*.153852;b3=.8665*b3+white*.3104856;
      b4=.55*b4+white*.5329522;b5=-.7616*b5-white*.016898;
      data[i]=(b0+b1+b2+b3+b4+b5+b6+white*.5362)*.11;
      b6=white*.115926;
    }
    this._noiseBuffer=buffer;

    this.prop=this._gain();this.prop.connect(this.master);
    this.propLow=this._filter('lowpass',650);this.propLow.connect(this.prop);
    this.propFundamental=this._osc('sine',35,this.propLow,.55);
    this.propHarmonic=this._osc('triangle',70,this.propLow,.23);
    this.propUpper=this._osc('sine',105,this.propLow,.12);
    this.propAir=this._gain(.16);this.propAir.connect(this.propLow);this._noise(this.propAir,.35);
    // Blade pass modulation creates a distinct propeller beat.
    this.propBeat=this._osc('sine',22,this.prop.gain,0.0);

    this.jet=this._gain();this.jet.connect(this.master);
    this.jetFilter=this._filter('lowpass',900);this.jetFilter.connect(this.jet);
    this._noise(this.jetFilter,1.1);
    this.jetRumble=this._osc('sine',47,this.jet,.1);
    this.whine=this._gain();this.whine.connect(this.master);
    this.whineA=this._osc('sine',480,this.whine,.20);
    this.whineB=this._osc('sine',970,this.whine,.065);

    this.ab=this._gain();this.ab.connect(this.master);
    this.abFilter=this._filter('lowpass',2200);this.abFilter.connect(this.ab);
    this._noise(this.abFilter,1.9);
    this.abRumble=this._osc('triangle',62,this.ab,.18);

    this.wind=this._gain();this.wind.connect(this.master);
    this.windFilter=this._filter('bandpass',750,.5);this.windFilter.connect(this.wind);
    this._noise(this.windFilter,.8);

    // Dedicated mono twin-engine path. Small detuning and independent noise
    // offsets give beating and exhaust texture without stereo phase tricks.
    this.raptor=this._gain();this.raptorFilter=this._filter('lowpass',8500,.6);
    this.raptor.connect(this.raptorFilter);this.raptorFilter.connect(this.master);
    this.raptorEngines=[0,1].map(i => {
      const exhaust=this._gain();exhaust.connect(this.raptor);
      const filter=this._filter('lowpass',1000,.65);filter.connect(exhaust);
      this._noise(filter,i ? 2.25 : .15);
      const rumble=this._osc('sine',49+i*1.6,exhaust,.15);
      const whine=this._gain();whine.connect(this.raptor);
      const core=this._osc('sine',540+i*8,whine,.19);
      const overtone=this._osc('sine',1110+i*19,whine,.055);
      return {exhaust,filter,rumble,whine,core,overtone};
    });
    this.transonic=this._gain();this.transonic.connect(this.raptor);
    this.transonicFilter=this._filter('bandpass',1150,.8);
    this.transonicFilter.connect(this.transonic);this._noise(this.transonicFilter,1.45);

    // A gated two-tone warning, rather than a harsh continuous square wave.
    this.warning=this._gain();this.warning.connect(this.master);
    this.warningCarrier=this._osc('sine',880,this.warning,.25);
    this.warningGate=this._osc('sine',3.5,this.warning.gain,0);
  }

  _apply(f,id,dt=1/60,view='chase') {
    const throttle=clamp(num(f.throttle),0,1);
    const speed=clamp(num(f.speed),0,500);
    const prop=/cessna|c172|172|piper|prop|piston|spitfire|p51|p-51|beech|bonanza|cub|daher|tbm|pc-12|king.?air/i.test(id);
    const glider=/glider|sailplane/i.test(id);
    const raptor=/^f-?22(?:\b|_)/i.test(id);
    const jet=!prop&&!glider&&!raptor;
    const ab=jet&&!!f.afterburner;
    // Targets use audio-time smoothing, independent of frame rate.
    const tau=clamp(num(dt,1/60)*5,.055,.2);
    this._target(this.master.gain,this.muted?0:.55,.045);
    const propLevel=prop ? .13+.25*throttle : 0;
    this._target(this.prop.gain,propLevel,tau);
    this._target(this.propBeat.gain.gain,prop ? propLevel*.32 : 0,tau);
    const rpm=18+throttle*30+Math.min(speed,100)*.018;
    this._target(this.propBeat.osc.frequency,rpm,tau);
    this._target(this.propFundamental.osc.frequency,rpm*1.5,tau);
    this._target(this.propHarmonic.osc.frequency,rpm*3,tau);
    this._target(this.propUpper.osc.frequency,rpm*4.5,tau);
    this._target(this.propLow.frequency,380+throttle*1000,tau);
    this._target(this.jet.gain,jet ? .085+Math.pow(throttle,1.3)*.34 : 0,tau);
    this._target(this.jetFilter.frequency,350+throttle*2350+speed*.7,tau);
    this._target(this.jetRumble.osc.frequency,36+throttle*42,tau);
    this._target(this.whine.gain,jet ? .035+.17*throttle : 0,tau);
    this._target(this.whineA.osc.frequency,340+throttle*1050+speed*.3,tau);
    this._target(this.whineB.osc.frequency,690+throttle*2110+speed*.6,tau);
    this._target(this.ab.gain,ab?.38:0,ab?.18:.12);
    this._target(this.abFilter.frequency,ab?3200:1300,.2);
    this._target(this.abRumble.osc.frequency,56+throttle*30,.2);
    const mach=clamp(num(f.mach,speed/340),0,3);
    const augment=clamp(num(f.augment,f.afterburner?1:0),0,1);
    const cockpit=view==='cockpit';
    this._target(this.raptor.gain,raptor ? (cockpit?.63:1) : 0,tau);
    this._target(this.raptorFilter.frequency,cockpit?1900:8500,.15);
    for (let i=0;i<this.raptorEngines.length;i++) {
      const e=this.raptorEngines[i], spool=Math.pow(throttle,.72);
      this._target(e.exhaust.gain,.065+.145*Math.pow(throttle,1.4)+augment*.105,.17);
      this._target(e.filter.frequency,480+throttle*1700+augment*1600+mach*170,.2);
      this._target(e.rumble.osc.frequency,39+spool*45+augment*13+i*1.7,.2);
      this._target(e.whine.gain,.025+spool*.12+augment*.025,.19);
      const hz=370+spool*1260+mach*92+augment*105;
      this._target(e.core.osc.frequency,hz*(i?1.013:1),.19);
      this._target(e.overtone.osc.frequency,hz*(i?2.041:2.012),.19);
    }
    // A broad transonic buffet crest, then sustained supersonic airflow;
    // this is texture only, never an automatic sonic-boom trigger.
    const buffet=Math.exp(-Math.pow((mach-.99)/.16,2));
    this._target(this.transonic.gain,raptor ? .025*mach+.11*buffet : 0,.22);
    this._target(this.transonicFilter.frequency,650+mach*620+buffet*320,.22);
    this._target(this.wind.gain,raptor ? Math.min(.13,.028*Math.pow(mach,1.55))*(cockpit?.55:1) : Math.min(.12,Math.pow(speed/180,1.7)*.05),.3);
    this._target(this.windFilter.frequency,500+speed*3,.3);
    const stall=!!f.stall&&!f.onGround;
    this._target(this.warning.gain,stall?.19:0,.035);
    this._target(this.warningGate.gain.gain,stall?.18:0,.035);
  }

  /**
   * Play one procedural F22 boom now, through the existing master/compressor.
   * Returns true only if started. Never resumes, unmutes, queues, or detects
   * Mach crossings; the caller owns boomSerial consumption even when false.
   * 'cockpit' (or numeric 1) is subdued; all other views are external/chase.
   */
  playSonicBoom(view='chase') {
    const c=this.context;
    if (!c || !this._initialized || c.state!=='running' || this._paused ||
        this.muted || !this._lastFlight || this._lastFlight.crashed ||
        !/^f-?22(?:\b|_)/i.test(this._id)) return false;
    // One shot maximum: rapid serial changes cannot accumulate gain or backlog.
    this._stopBooms();
    let shot;
    try {
      if (!this._boomBuffer) this._boomBuffer=this._makeBoomBuffer();
      shot={};this._booms.add(shot);
      const source=shot.source=c.createBufferSource();
      const filter=shot.filter=c.createBiquadFilter();
      const gain=shot.gain=c.createGain();
      const cockpit=view==='cockpit' || view===1;
      source.buffer=this._boomBuffer;
      filter.type='lowpass';filter.frequency.value=cockpit?1050:8500;filter.Q.value=.5;
      gain.gain.value=cockpit?.27:.92;
      source.connect(filter);filter.connect(gain);gain.connect(this.master);
      source.onended=()=>this._releaseBoom(shot);
      source.start(c.currentTime);
      return true;
    } catch (_) {
      if (shot) this._releaseBoom(shot,true);
      return false;
    }
  }

  _releaseBoom(shot,stop=false) {
    if (shot.source) {
      shot.source.onended=null;
      if (stop) {try{shot.source.stop();}catch(_){}}
    }
    for (const node of [shot.source,shot.filter,shot.gain]) {if(node) {try{node.disconnect();}catch(_){}}}
    this._booms.delete(shot);
  }

  _stopBooms() {
    for (const shot of this._booms) this._releaseBoom(shot,true);
  }

  _makeBoomBuffer() {
    const c=this.context, rate=c.sampleRate, duration=2.8;
    const buffer=c.createBuffer(1,Math.ceil(rate*duration),rate), data=buffer.getChannelData(0);
    // Fixed xorshift seed: reproducible at a given sample rate. Mono guarantees
    // the pressure wave survives phone downmix; there are no inverted channels.
    let seed=0x22f00d, low=0, mid=0, previous=0, high=0, peak=0;
    const lowA=1-Math.exp(-2*Math.PI*150/rate);
    const midA=1-Math.exp(-2*Math.PI*2100/rate);
    const highA=Math.exp(-2*Math.PI*28/rate);
    for (let i=0;i<data.length;i++) {
      const t=i/rate;
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      const white=(seed>>>0)/2147483648-1;
      low+=lowA*(white-low);mid+=midA*(white-mid);
      let x=0;
      // Two separated shock fronts: broadband snap, pressure thump, body tone.
      for (let j=0;j<2;j++) {
        const u=t-(j?.145:.012);
        if (u>=0) {
          const strength=j?.78:1;
          const attack=1-Math.exp(-u*2600);
          x+=strength*attack*(.85*(white-mid)*Math.exp(-u*155)+
            .58*Math.sin(2*Math.PI*(72*u-15*u*u))*Math.exp(-u*13)+
            .24*(1-u/.022)*Math.exp(-u*46));
        }
      }
      const tail=Math.max(0,t-.08);
      if (t>.08) x+=(1-Math.exp(-tail*16))*Math.exp(-tail*2.15)*
        (low*2.5+mid*.17+.065*Math.sin(2*Math.PI*43*tail));
      // Remove DC/subsonic content, softly bound transients, and fade to zero.
      high=highA*(high+x-previous);previous=x;
      const fade=clamp((duration-t)/.22,0,1);
      data[i]=Math.tanh(high*1.35)*fade;peak=Math.max(peak,Math.abs(data[i]));
    }
    // Explicit source headroom, before the gain (.92), master (.55), and
    // compressor. This is a level bound, not a promise of a particular SPL.
    const scale=peak ? .78/peak : 0;
    for (let i=0;i<data.length;i++) data[i]*=scale;
    data[data.length-1]=0;
    return buffer;
  }

  /** Optional teardown for game disposal; normal pauses should use pause(). */
  async dispose() {
    this._paused=true;this._generation++;
    this._stopBooms();
    if (this.context && this._stateChanged) this.context.removeEventListener('statechange',this._stateChanged);
    if(typeof window!=='undefined') {
      window.removeEventListener('pointerdown',this._unlock);
      window.removeEventListener('touchend',this._unlock);
      window.removeEventListener('keydown',this._unlock);
    }
    for(const node of this._nodes) {
      if(typeof node.stop==='function') {try{node.stop();}catch(_){}}
      try{node.disconnect();}catch(_){}
    }
    if(this.context && this.context.state!=='closed') {try{await this.context.close();}catch(_){}}
    this.context=null;this._initialized=false;this._nodes=[];this._noiseBuffer=null;this._boomBuffer=null;
  }
}
