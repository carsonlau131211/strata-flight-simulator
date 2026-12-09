// Canvas-only flight instrumentation. Angles are radians except heading.
const DEG = 180 / Math.PI;
const MINT = '#c6ffe6';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v, fallback = 0) => Number.isFinite(v) ? v : fallback;
const wrap = v => ((v % 360) + 360) % 360;

/**
 * Draw a transparent HUD in CSS-pixel coordinates, respecting caller-owned DPR.
 * options: {ils:boolean|{thresholdX,thresholdZ,thresholdY,slope,crossingHeight},
 * time:number(seconds), view:string, quality:string|number, id:string,
 * color:string, flightPath:boolean}. The caller controls when this is drawn.
 */
export function drawHUD(canvas, flight, options = {}) {
  if (!canvas || !flight) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.clientWidth || canvas.width;
  const h = canvas.clientHeight || canvas.height;
  if (!w || !h) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
  // Keep the upper menu and lower touch controls completely unobstructed.
  const top = 72, bottom = h - 120;
  if (bottom - top < 120 || w < 180) { ctx.restore(); return; }
  ctx.beginPath(); ctx.rect(0, 64, w, Math.max(0, h - 176)); ctx.clip();
  const narrow = w < 600;
  const tiny = w < 360;
  const cx = w / 2;
  const cy = top + (bottom - top) * 0.49;
  const fontSize = tiny ? 10 : narrow ? 11 : 12;
  const lineHeight = fontSize + 4;
  const color = options.color || MINT;
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = 1.1; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.shadowColor = 'rgba(0, 15, 18, .95)';
  ctx.shadowBlur = options.quality === 'low' || options.quality === 0 ? 2 : 4;
  ctx.shadowOffsetY = 1;
  ctx.font = `500 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
  ctx.textBaseline = 'middle';
  const text = (s, x, y, align = 'center', alpha = 1) => {
    ctx.save(); ctx.globalAlpha *= alpha; ctx.textAlign = align;
    ctx.fillText(String(s), x, y); ctx.restore();
  };
  const line = (x1, y1, x2, y2, alpha = 1) => {
    ctx.save(); ctx.globalAlpha *= alpha; ctx.beginPath(); ctx.moveTo(x1,y1);
    ctx.lineTo(x2,y2); ctx.stroke(); ctx.restore();
  };
  const circle = (x,y,r) => { ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.stroke(); };
  const pitch = clamp(finite(flight.pitch) * DEG, -90, 90);
  const roll = finite(flight.roll);
  const hdg = wrap(finite(flight.hdg));
  const ias = Math.max(0, finite(flight.ias));
  const alt = finite(flight.altitude);
  const vs = finite(flight.vs);

  // Magnetic/track-style heading ribbon. The fixed pointer is own heading.
  const headingY = top + 13;
  const headingWidth = Math.min(narrow ? w * .53 : w * .36, 380);
  const headingScale = headingWidth / 70;
  ctx.save(); ctx.beginPath();
  ctx.rect(cx-headingWidth/2, top, headingWidth, 48); ctx.clip();
  for (let d = Math.floor((hdg-40)/5)*5; d <= hdg+40; d += 5) {
    const x = cx + (d-hdg)*headingScale;
    const major = d % 10 === 0;
    line(x, headingY+8, x, headingY+(major ? 15 : 12), .65);
    if (major) {
      const val = wrap(d);
      const cardinal = ({0:'N',90:'E',180:'S',270:'W'})[val];
      text(cardinal || String(Math.round(val/10)).padStart(2,'0'),x,headingY-1,'center',.8);
    }
  }
  ctx.restore();
  ctx.beginPath(); ctx.moveTo(cx-4,headingY+20); ctx.lineTo(cx,headingY+15);
  ctx.lineTo(cx+4,headingY+20); ctx.stroke();
  text(String(Math.round(hdg)%360).padStart(3,'0')+'°',cx,headingY+32);

  // Tapes are deliberately inset from edges used by touch controls.
  const tapeLeft = narrow ? Math.max(43,w*.16) : Math.max(100,w*.23);
  const tapeRight = w-tapeLeft;
  const tapeHalf = Math.min(narrow ? 78 : 112, (bottom-top)*.25);
  const tapeScale = tapeHalf / (narrow ? 35 : 50);
  const tapeLabelY = cy-tapeHalf-18;
  function tape(x, value, step, unitsPerPixel, side, label, format) {
    const dir = side === 'left' ? -1 : 1;
    text(label,x, tapeLabelY,'center',.72);
    line(x,cy-tapeHalf,x,cy-13,.58); line(x,cy+13,x,cy+tapeHalf,.58);
    ctx.save(); ctx.beginPath(); ctx.rect(x-53,cy-tapeHalf,106,tapeHalf*2); ctx.clip();
    const range = tapeHalf*unitsPerPixel;
    for (let v=Math.floor((value-range)/step)*step;v<=value+range;v+=step) {
      if (label === 'KTS' && v < 0) continue;
      const y=cy+(value-v)/unitsPerPixel;
      if (Math.abs(y-cy)<20) continue;
      line(x,y,x+dir*7,y,.55);
      text(format(v),x+dir*11,y,dir<0?'right':'left',.72);
    }
    ctx.restore();
    // Open-ended brackets, not opaque instrument boxes.
    line(x-dir*6,cy-11,x+dir*37,cy-11);
    line(x-dir*6,cy+11,x+dir*37,cy+11);
    line(x-dir*6,cy-11,x-dir*6,cy+11);
    text(format(value),x+dir*15,cy,'center');
    ctx.beginPath(); ctx.moveTo(x-dir*1,cy-4); ctx.lineTo(x-dir*5,cy);
    ctx.lineTo(x-dir*1,cy+4); ctx.stroke();
  }
  tape(tapeLeft,ias,10,1/tapeScale,'left','KTS',v=>Math.round(v));
  tape(tapeRight,alt,200,narrow?9:8,'right','FT',v=>Math.round(v).toLocaleString('en-US'));
  text('M '+finite(flight.mach).toFixed(2),tapeLeft,cy+tapeHalf+18,'center',.8);
  text('VS '+(vs>0?'+':'')+String(Math.round(vs/50)*50),tapeRight,cy+tapeHalf+18,'center',.8);

  // Pitch ladder rotates opposite bank: a right-wing-down roll tilts the world left.
  const innerWidth = Math.max(62,tapeRight-tapeLeft-66);
  const ladderHalfWidth = Math.min(narrow?46:80,innerWidth*.39);
  const ladderHalfHeight = Math.min(narrow?78:126,(bottom-top)*.26);
  const pitchScale = narrow ? 3.25 : 4.4;
  ctx.save(); ctx.beginPath();
  ctx.rect(cx-innerWidth/2,cy-ladderHalfHeight,innerWidth,ladderHalfHeight*2); ctx.clip();
  ctx.translate(cx,cy); ctx.rotate(-roll);
  for(let p=-90;p<=90;p+=5) {
    const y=(pitch-p)*pitchScale;
    if(Math.abs(y)>ladderHalfHeight+innerWidth) continue;
    if(p===0) {
      line(-innerWidth*.75,y,-13,y,.95); line(13,y,innerWidth*.75,y,.95);
      continue;
    }
    const major=p%10===0;
    const len=major?ladderHalfWidth:ladderHalfWidth*.7;
    ctx.save(); ctx.globalAlpha=.62;
    if(p<0) ctx.setLineDash([4,4]);
    line(-len,y,-12,y); line(12,y,len,y);
    ctx.setLineDash([]);
    const tip=p>0?4:-4;
    line(-len,y,-len,y+tip); line(len,y,len,y+tip);
    if(major && (!tiny || Math.abs(p-pitch)<18)) {
      text(Math.abs(p),-len-5,y,'right'); text(Math.abs(p),len+5,y,'left');
    }
    ctx.restore();
  }
  ctx.restore();
  // Minimal fixed aircraft reference and bank arc.
  line(cx-30,cy,cx-11,cy); line(cx+11,cy,cx+30,cy);
  line(cx-11,cy,cx-6,cy+5); line(cx+11,cy,cx+6,cy+5);
  circle(cx,cy,2);
  if (!tiny && bottom-top > 240) {
    const r=narrow?63:96;
    for(const bank of [-60,-30,0,30,60]) {
      const a=bank/DEG;
      line(cx+Math.sin(a)*r,cy-Math.cos(a)*r,
        cx+Math.sin(a)*(r+ (bank===0?7:4)),cy-Math.cos(a)*(r+(bank===0?7:4)),.6);
    }
    const a=clamp(roll,-Math.PI/2,Math.PI/2);
    const bx=cx+Math.sin(a)*(r-6), by=cy-Math.cos(a)*(r-6);
    ctx.beginPath();ctx.moveTo(bx,by-3);ctx.lineTo(bx-3,by+3);ctx.lineTo(bx+3,by+3);ctx.closePath();ctx.stroke();
  }

  // Project world velocity onto aircraft axes to show a true flight-path marker.
  const v = flight.vel;
  if (options.flightPath !== false && !flight.onGround && v && finite(flight.speed)>8) {
    const vx=finite(v.x), vy=finite(v.y), vz=finite(v.z);
    const a=hdg/DEG, cp=Math.cos(finite(flight.pitch)), sp=Math.sin(finite(flight.pitch));
    const horizontalForward=vx*Math.sin(a)-vz*Math.cos(a);
    const forward=horizontalForward*cp+vy*sp;
    const right=vx*Math.cos(a)+vz*Math.sin(a);
    const up=vy*cp-horizontalForward*sp;
    const cr=Math.cos(roll), sr=Math.sin(roll);
    const bodyRight=right*cr-up*sr, bodyUp=right*sr+up*cr;
    if(forward>1) {
      const dx=Math.atan2(bodyRight,forward)*DEG*pitchScale;
      const dy=-Math.atan2(bodyUp,forward)*DEG*pitchScale;
      const fx=cx+clamp(dx,-innerWidth*.43,innerWidth*.43);
      const fy=cy+clamp(dy,-ladderHalfHeight*.85,ladderHalfHeight*.85);
      ctx.save();ctx.globalAlpha=.85;circle(fx,fy,6);
      line(fx-13,fy,fx-6,fy);line(fx+6,fy,fx+13,fy);line(fx,fy-6,fx,fy-11);ctx.restore();
    }
  }

  // Numeric ILS only. The scene owns its separate 3D guidance boxes.
  const pos=flight.pos;
  const ils=options.ils;
  const cfg=ils && typeof ils==='object'?ils:{};
  const thresholdZ=finite(cfg.thresholdZ,1500);
  const distance=pos?finite(pos.z)-thresholdZ:-1;
  const ilsY=Math.min(bottom-35,cy+tapeHalf+47);
  if(ils && pos && distance>0 && distance<20000) {
    const cross=finite(pos.x)-finite(cfg.thresholdX,0);
    const ground=finite(cfg.thresholdY,5);
    const crossing=finite(cfg.crossingHeight,15);
    const slope=finite(cfg.slope,3);
    const loc=Math.atan2(cross,distance)*DEG;
    const gs=Math.atan2(finite(pos.y)-ground-crossing,distance)*DEG-slope;
    const label=narrow?'ILS 36':'ILS • RWY 36';
    text(label,cx,ilsY-16,'center',.72);
    const locStr='LOC '+(Math.abs(loc)<.005?'0.00':(loc>0?'R ':'L ')+Math.abs(loc).toFixed(2))+'°';
    const gsStr='GS '+(Math.abs(gs)<.005?'0.00':(gs>0?'HI ':'LO ')+Math.abs(gs).toFixed(2))+'°';
    text(locStr,cx-7,ilsY,'right'); text(gsStr,cx+7,ilsY,'left');
    text((distance/1000).toFixed(1)+' KM',cx,ilsY+16,'center',.65);
  }

  // Low-density aircraft configuration status, kept within the safe HUD area.
  const statusY=bottom-6;
  const states=[];
  if(finite(flight.gear)>.05) states.push(flight.gear>.95?'GEAR DN':'GEAR TRANSIT');
  if(finite(flight.flaps)>0) states.push('FLAPS '+Math.round(flight.flaps));
  if(flight.afterburner) states.push('AB');
  const throttle=Math.round(clamp(finite(flight.throttle),0,1)*100);
  text('THR '+throttle+'%',tapeLeft,statusY,'center',.7);
  if(states.length) text(states.join(' · '),cx,statusY,'center',.8);
  if(!narrow) text(options.id?String(options.id).toUpperCase().slice(0,16):'FLIGHT',tapeRight,statusY,'center',.55);
  if(flight.stall && !flight.onGround) {
    const t=finite(options.time);
    ctx.save();ctx.fillStyle='#ffd7a4';ctx.strokeStyle='#ffd7a4';
    ctx.globalAlpha=.65+.35*(.5+.5*Math.sin(t*8));
    text('STALL',cx,Math.max(top+68,cy-ladderHalfHeight-19));ctx.restore();
  }
  ctx.restore();
}
