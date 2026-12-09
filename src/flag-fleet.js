import * as THREE from 'three';

// Fictional display models only. Dimensions are game-scale visual proportions,
// never operational specifications. Nose -Z, +X starboard, +Y up.
export const FLAG_FLEET = {
  b748: {span:68,length:76,r:3.05,h:3.1,engines:4,tip:'raked',gear:5,eye:[-.8,4.2,-28],groundHeight:5.8},
  b77w: {span:65,length:74,r:3.08,h:3.12,engines:2,tip:'raked',gear:3,eye:[-.8,1.65,-31],groundHeight:5.5},
  a359: {span:65,length:67,r:2.95,h:3,engines:2,tip:'crescent',gear:3,eye:[-.75,1.65,-27.5],groundHeight:5.2},
  a388: {span:80,length:73,r:3.55,h:4.15,engines:4,tip:'fence',gear:5,eye:[-.85,1.7,-30],groundHeight:6.5},
  conc: {span:26,length:61,r:1.42,h:1.55,engines:4,tip:'delta',gear:3,eye:[-.4,.95,-23],groundHeight:3.9},
  f18: {span:12.8,length:18.3,r:1,h:.65,engines:2,tip:'none',gear:3,eye:[0,1.05,-4.9],groundHeight:2.2}
};

export function buildFlagAircraft(id, root, animation, lights, kit) {
  const c = FLAG_FLEET[id];
  if (!c) return null;
  const {palette:p,loft,airfoil,panel,box,sphere,tube,torus,dynamic,jet,gearLeg,lamp,outline} = kit;
  const L=c.length, R=c.r, H=c.h, S=c.span/2;
  const fighter=id==='f18', delta=id==='conc';
  root.userData.fleetFeatures={engineCount:c.engines,wingtip:c.tip,decks:id==='a388'?2:1,hump:id==='b748',gearAssemblies:c.gear};
  const hull=loft(root,[[-L*.5,.018,.025,-H*.12],[-L*.465,R*.26,H*.29,-H*.1],[-L*.42,R*.73,H*.76,0],[-L*.35,R,H,0],[L*.28,R,H,0],[L*.39,R*.7,H*.73,H*.14],[L*.47,R*.22,H*.3,H*.24],[L*.5,.025,.045,H*.25]],fighter?p.gray:p.white,fighter?32:48);
  hull.name='smooth-fuselage';
  if(id==='b748') {
    const hump=loft(root,[[-L*.43,.02,.025,1.7],[-L*.37,1.9,1.45,2.65],[-L*.27,2.2,1.6,2.7],[-L*.12,1.85,1.15,2.85],[L*.02,.1,.08,3.02]],p.white,40);hump.name='upper-deck-hump';
  }
  if(fighter) {
    loft(root,[[-6.5,.025,.03,.5],[-5.8,.42,.46,.62],[-4.8,.57,.67,.66],[-3.8,.51,.56,.64],[-3,.08,.05,.52]],p.goldGlass,32).name='bubble-canopy';
    for(const side of [-1,1]) {
      panel(root,[[side*.7,.3,-6],[side*1.8,.17,-3],[side*2.2,.14,-1],[side*1.1,.4,2]],p.lightGray,.05).name='leading-edge-extension';
      outline(root,[[side*.04,.55,-6.5],[side*.48,.55,-5.6],[side*.51,.55,-4.2],[side*.05,.55,-3]],.035,p.edge,false);
    }
  }
  for(const side of [-1,1]) {
    if(!fighter) {
      // Invented jade ribbon and paired forward/after service doors.
      panel(root,[[side*R*.995,-H*.15,-L*.34],[side*R*1.004,-H*.15,L*.27],[side*R*.66,H*.05,L*.39],[side*R*.68,-H*.08,L*.39],[side*R*1.006,-H*.30,L*.27],[side*R*1.006,-H*.30,-L*.34]],p.teal,.025);
      const rows=id==='a388'?[H*.24,H*.71]:[H*.30];
      for(const y of rows) {
        const x=R*Math.sqrt(1-(y/H)**2)+.035;
        for(let z=-L*.33;z<L*.28;z+=delta?.9:1.05) sphere(root,[.04,.19,.13],p.glass,[side*x,y,z],10);
      }
      if(id==='b748') for(let z=-L*.33;z<-L*.12;z+=1.03) sphere(root,[.04,.18,.13],p.glass,[side*2.12,3.7,z],10);
      for(const z of [-L*.32,L*.26]) {
        const pts=[[side*R*1.01,-H*.44,z-.45],[side*R*.90,H*.56,z-.45],[side*R*.90,H*.56,z+.45],[side*R*1.01,-H*.44,z+.45]];
        outline(root,pts,.025,p.edge);box(root,[.06,.08,.24],p.silver,[side*R*1.02,-H*.1,z+.13]);
      }
      const cockpitY=id==='b748'?3.65:H*.52;
      for(let i=0;i<3;i++) panel(root,[[side*(.05+i*.52),cockpitY-.1,-L*.417+i*.42],[side*(.46+i*.5),cockpitY-.15,-L*.414+i*.42],[side*(.57+i*.47),cockpitY+.39,-L*.397+i*.42],[side*(.08+i*.49),cockpitY+.46,-L*.4+i*.42]],p.glass,.04);
      if(id==='a359') sphere(root,[1.97,.75,.66],p.glass,[0,H*.47,-L*.406],24).name='masked-flight-deck';
    }
    let sections;
    if(delta) sections=[[side*.75,-13,26,-.45,.035],[side*4,-8,22,-.4,.037],[side*9,2,12,-.3,.035],[side*S,10.1,3.3,-.12,.03]];
    else if(fighter) sections=[[side*.8,-2,7.1,0,.065],[side*3,-.6,5.2,.05,.06],[side*S,1.1,2.25,.12,.052]];
    else sections=[[side*R*.7,-L*.11,L*.22,-H*.48,.125],[side*S*.38,-L*.045,L*.135,-H*.25,.115],[side*S*.81,L*.085,L*.072,H*.05,.095],[side*S*.95,L*.14,L*.04,H*.19,.075]];
    airfoil(root,sections,fighter?p.gray:p.white).name=delta?'ogival-delta-wing':'swept-airfoil';
    airfoil(root,sections.map(([x,z,ch,y,t])=>[x,z-.025,Math.max(.10,ch*.035),y+.025,t]),p.silver).name='metal-leading-edge';
    if(c.tip==='raked') airfoil(root,[[side*S*.94,L*.137,L*.041,H*.18,.08],[side*S,L*.172,L*.013,H*.27,.06]],p.white).name='raked-wingtip';
    if(c.tip==='crescent') airfoil(root,[[side*S*.94,L*.136,L*.041,H*.18,.07],[side*S*.98,L*.158,L*.031,H*.45,.06],[side*S,L*.176,L*.019,H*.83,.055],[side*S*.985,L*.19,L*.012,H*1.07,.05]],p.teal).name='crescent-winglet';
    if(c.tip==='fence') {
      panel(root,[[side*S*.95,H*.19,L*.14],[side*S,H*.71,L*.155],[side*S,H*.79,L*.178],[side*S*.95,-H*.15,L*.181]],p.teal,.12).name='wingtip-fence';
    }
    const inner=delta?2:fighter?1.5:R*1.05;
    const f=dynamic(root,[side*inner,delta?-.25:fighter?.04:-H*.39,delta?12:fighter?4.5:L*.085]);f.name='flap';
    airfoil(f,[[0,0,delta?2.7:fighter?1.1:L*.035,0,.07],[side*(S*.58-inner),delta?-.3:fighter?-1.2:L*.047,delta?2:fighter?.65:L*.027,delta?.05:H*.38,.06]],fighter?p.gray:p.white);
    animation.flaps.push({node:f,max:delta?.44:.7});
    const a=dynamic(root,[side*S*.65,delta?-.2:fighter?.1:H*.05,delta?12:fighter?3.6:L*.151]);a.name='aileron';
    airfoil(a,[[0,0,L*.014,0,.06],[side*S*.26,delta?-.7:fighter?-.35:L*.025,L*.01,H*.10,.055]],fighter?p.gray:p.white);animation.ailerons.push({node:a,side});
    if(!delta) {
      const elev=dynamic(root,[side*(fighter?1:R*.2),H*.28,L*.355]);elev.name='elevator';
      airfoil(elev,[[0,0,L*.082,0,.085],[side*(fighter?3: S*.26),L*.06,L*.034,H*.16,.07]],fighter?p.gray:p.white);animation.elevators.push(elev);
    }
    const enginesPerSide=c.engines/2;
    for(let e=0;e<enginesPerSide;e++) {
      const x=delta?(3.4+e*1.6):fighter?.73:S*(e===0?.29:.56), y=delta?-1.4:fighter?-.28:-H*.79+(e?H*.19:0), z=delta?9:fighter?3:-L*.035+(e?L*.085:0), radius=delta?.65:fighter?.57:(id==='b77w'?1.58:id==='a359'?1.45:id==='a388'?1.32:1.16);
      const eng=jet(root,side*x,y,z,radius,fighter?8:delta?8:L*.075,p.white,animation.fans);eng.name='engine';
      if(!delta&&!fighter) panel(root,[[side*x,-H*.35,z],[side*x,y,z-L*.026],[side*x,y,z+L*.029],[side*x,-H*.28,z+L*.036]],p.white,.28);
      if(delta) box(root,[1.45,.92,7.9],p.edge,[side*x,-.78,z]);
      if(fighter) {
        // Visible open round exhaust and purely decorative arcade glow.
        torus(root,.59,.075,p.silver,[side*x,y,7.7]);
        const glow=dynamic(root,[side*x,y,7.72]);glow.name='arcade-afterglow';
        loft(glow,[[0,.45,.45,0],[.6,.3,.3,0],[2.3,.008,.008,0]],new THREE.MeshBasicMaterial({color:0x80bfff,transparent:true,opacity:.55,depthWrite:false,blending:THREE.AdditiveBlending}),20);animation.flames.push(glow);
      }
    }
    lamp(root,[side*S,delta?-.1:fighter?.15:H*.3,delta?11:fighter?1.3:L*.18],side<0?'#ff2948':'#35ffaf',fighter?.07:.15,lights);
    if(fighter) {
      const fin=new THREE.Group();root.add(fin);fin.position.set(side*1.05,.4,4.1);fin.rotation.z=-side*.29;
      panel(fin,[[0,0,0],[0,2.7,1.25],[0,2.85,2.3],[0,0,3.05]],p.teal,.13).name='twin-canted-fin';
      const rudder=dynamic(fin,[0,0,2.2]);panel(rudder,[[0,0,0],[0,2.6,0],[0,2.5,.16],[0,0,.75]],p.gray,.10);animation.rudders.push(rudder);
    }
  }
  if(!fighter) {
    const fin=panel(root,[[0,H*.62,L*.27],[0,H+L*.125,L*.375],[0,H+L*.13,L*.42],[0,H*.47,L*.47]],p.teal,delta?.15:.3);fin.name='vertical-fin';
    for(const side of [-1,1]) panel(root,[[side*.16,H*1.1,L*.34],[side*.16,H+L*.10,L*.384],[side*.16,H+L*.11,L*.412],[side*.16,H*1.5,L*.403]],p.white,.016);
    const rudder=dynamic(root,[0,H*.62,L*.43]);panel(rudder,[[0,0,0],[0,L*.115,-L*.015],[0,L*.11,0],[0,0,L*.037]],p.teal,.15);animation.rudders.push(rudder);
  }
  const tire=fighter?.34:delta?.47:.64;
  const legPositions=[[0,-L*.33,'x',-1.46]];
  for(const side of [-1,1]) {
    legPositions.push([side*(fighter?1.5:delta?2.6:R*.95),L*.04,'z',side*1.48]);
    if(c.gear===5) legPositions.push([side*R*.5,L*.14,'x',1.45]);
  }
  for(let index=0;index<legPositions.length;index++) {
    const [x,z,axis,angle]=legPositions[index],top=fighter?-.35:-H*.69;
    const leg=gearLeg(root,x,z,top,-c.groundHeight,.1,tire,!fighter);leg.name=index===0?'nose-gear':'main-gear';animation.gear.push({node:leg,axis,angle});
    const localWheel=-c.groundHeight-top+tire;
    const rows=index===0||fighter?1:id==='b77w'?3:2;
    if(rows>1) {
      tube(leg,[0,localWheel,-1],[0,localWheel,1],.11,p.silver);
      // Existing row is at zero; additional bogie axle rows retain wheel spin.
      for(let row=1;row<rows;row++) for(const side of [-1,1]) kit.wheel(leg,side*tire*.56,localWheel,(row===1?-1:1)*tire*1.75,tire,tire*.58);
    }
    box(leg,[index===0?.5:.7,.12,1.25],p.white,[0,-.18,.18]);
    tube(leg,[0,-.2,.35],[0,localWheel*.67,0],.065,p.silver);
    const door=dynamic(root,[x+(index?Math.sign(x)*.45:.36),top,z]);door.name='gear-bay-door';
    box(door,[.7,.09,1.65],fighter?p.gray:p.white,[0,0,0]);animation.doors.push({node:door,side:Math.sign(x)||1});
  }
  lamp(root,[0,H,L*.05],'#ff4330',fighter?.08:.14,lights);
  return {span:c.span,length:c.length,eye:new THREE.Vector3(...c.eye),groundHeight:c.groundHeight};
}
