import * as THREE from 'three';
import { AIRPORTS, nearestAirport } from './atlas.js';

// Entirely fictional arcade scenery. No assets, network, weapons, or operational systems.
// Coordinates and runway rectangles come directly from atlas.js; north is local -Z.
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const smooth = (a,b,x) => { const t=clamp((x-a)/(b-a),0,1); return t*t*(3-2*t); };
const inRect = (s,x,z) => Math.abs(x-s.x)<=s.w/2 && Math.abs(z-s.z)<=s.d/2;

export function extendAirports(scene, world) {
  if (world.flagAirports) return world; // Idempotent; never double-wrap the legacy world.
  const root = new THREE.Group(); root.name='STRATA 五地機場'; scene.add(root);
  const boxGeo=new THREE.BoxGeometry(1,1,1), sphereGeo=new THREE.SphereGeometry(1,8,6);
  const dummy=new THREE.Object3D(), surfaces=[], patches=[], solids=[];
  const materials={};
  const mat=(name,color,roughness=.85,metalness=0) => materials[name] || (materials[name]=new THREE.MeshStandardMaterial({color,roughness,metalness}));
  const asphalt=mat('asphalt','#343d44'), concrete=mat('concrete','#a1aaa8'), white=mat('white','#eff1df');
  const yellow=mat('yellow','#edbf4d'), steel=mat('steel','#80939d',.35,.65), glass=mat('glass','#428b9c',.22,.5);
  const dark=mat('dark','#23313c'), wood=mat('wood','#795039'), red=mat('red','#ab543b');
  // Stable runway/paint layering even with cockpit near=.035 and distant scenery.
  for(const [m,offset] of [[asphalt,-3],[concrete,-2],[white,-5],[yellow,-5]]) {
    m.polygonOffset=true;m.polygonOffsetFactor=offset;m.polygonOffsetUnits=offset;
  }
  function box(g,name,x,y,z,w,h,d,m,solid=false) {
    const o=new THREE.Mesh(boxGeo,m); o.name=name; o.position.set(x,y+h/2,z); o.scale.set(w,h,d);
    o.castShadow=o.receiveShadow=true; g.add(o);
    if(solid)solids.push({x:x+g.position.x,z:z+g.position.z,w:w/2,d:d/2,lo:y+g.position.y,hi:y+h+g.position.y,name});
    return o;
  }
  function batch(g,name,geo,m,list,shadow=false) {
    if(!list.length)return null;
    const o=new THREE.InstancedMesh(geo,m,list.length); o.name=name;
    list.forEach((t,i)=>{dummy.position.set(t[0],t[1],t[2]);dummy.scale.set(t[3],t[4],t[5]);dummy.rotation.set(t[7]||0,t[6]||0,t[8]||0);dummy.updateMatrix();o.setMatrixAt(i,dummy.matrix);});
    o.instanceMatrix.needsUpdate=true; o.computeBoundingSphere();o.castShadow=shadow;o.receiveShadow=true;g.add(o);return o;
  }
  function pavement(g,a,name,x,z,w,d,m=concrete,y=a.y) {
    box(g,name,x,y-.12,z,w,.12,d,m);
    surfaces.push({airport:a.id,name,x:a.x+x,z:a.z+z,w,d,y});
  }
  function rod(g,name,a,b,r,m=steel) {
    const v=new THREE.Vector3().subVectors(b,a),o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,v.length(),8),m);
    o.name=name;o.position.copy(a).add(b).multiplyScalar(.5);o.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),v.normalize());g.add(o);return o;
  }
  function tower(g,a) {
    const x=a.tower.x-a.x,z=a.tower.z-a.z,top=a.tower.y-1;
    box(g,'管制塔基座',x,a.y,z,13,top-a.y-10,13,concrete,true);
    box(g,'管制塔全景玻璃',x,top-10,z,27,8,24,glass,true);
    box(g,'管制塔遮陽頂',x,top-2,z,32,2,29,dark,true);
    rod(g,'塔頂天線',new THREE.Vector3(x,top,z),new THREE.Vector3(x,top+7,z),.3);
  }
  // Mesh-interpolated terrain is also the physical terrain: no analytical/mesh mismatch.
  function terrain(g,a) {
    const nx=80,nz=112,bounds=[-3000,3000,-a.length/2-2600,a.length/2+2600];
    const positions=[],colors=[],indices=[],c=new THREE.Color();
    const low=new THREE.Color(a.id==='desert'?'#b88b56':a.id==='alpine'?'#d8e6e9':'#d3c494');
    const high=new THREE.Color(a.id==='desert'?'#c56f45':a.id==='alpine'?'#f3f7fa':'#39795c');
    const height=(x,z)=>{
      const edge=(1-smooth(2200,3000,Math.abs(x)))*(1-smooth(a.length/2+2000,a.length/2+2600,Math.abs(z)));
      let h=a.y-.18;
      if(a.id==='alpine') {
        const side=smooth(420,1450,Math.abs(x));
        h+=side*(450+560*(.5+.5*Math.sin(z*.0017+x*.002)));
      } else if(a.id==='desert') {
        h+=smooth(420,1400,Math.abs(x))*(30+85*(.5+.5*Math.sin(x*.006+z*.0018)));
      } else {
        // Open turquoise lagoon to the east, with a wooded western island ridge.
        h+=smooth(500,1500,-x)*(25+70*(.5+.5*Math.cos(z*.002)));
        h*=1-smooth(650,1050,x);
      }
      const value=h*edge;
      return value>.035?value:-3; // Invisible seabed; avoid coplanar land/water pixels.
    };
    for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++) {
      const x=lerp(bounds[0],bounds[1],i/nx),z=lerp(bounds[2],bounds[3],j/nz),h=height(x,z);
      positions.push(x,h,z);c.copy(low).lerp(high,smooth(a.y+5,a.y+150,h));
      c.multiplyScalar(.94+.06*Math.sin(x*.01+z*.014));colors.push(c.r,c.g,c.b);
    }
    for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){const k=j*(nx+1)+i;indices.push(k,k+nx+1,k+1,k+1,k+nx+1,k+nx+2);}
    const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.setIndex(indices);geo.computeVertexNormals();
    const m=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
    const o=new THREE.Mesh(geo,m);o.name=a.id==='alpine'?'雪嶺開闊谷地':a.id==='desert'?'赤沙沙丘與台地':'珊瑚島岸與潟湖';o.receiveShadow=true;g.add(o);
    const p={a,bounds,nx,nz,positions:geo.attributes.position.array};patches.push(p);
    return (x,z)=>patchHeight(p,a.x+x,a.z+z);
  }
  function patchHeight(p,x,z) {
    x-=p.a.x;z-=p.a.z;const [x0,x1,z0,z1]=p.bounds;
    if(x<x0||x>x1||z<z0||z>z1)return null;
    const gx=(x-x0)/(x1-x0)*p.nx,gz=(z-z0)/(z1-z0)*p.nz;
    const i=Math.min(p.nx-1,Math.floor(gx)),j=Math.min(p.nz-1,Math.floor(gz));
    const a=j*(p.nx+1)+i,b=a+1,c=a+p.nx+1,d=c+1,h=k=>p.positions[k*3+1];
    const fx=(x-p.positions[a*3])/(p.positions[b*3]-p.positions[a*3]);
    const fz=(z-p.positions[a*3+2])/(p.positions[c*3+2]-p.positions[a*3+2]);
    return fx+fz<=1?h(a)*(1-fx-fz)+h(b)*fx+h(c)*fz:h(d)*(fx+fz-1)+h(b)*(1-fz)+h(c)*(1-fx);
  }
  function paint(g,a) {
    const marks=[],yellowMarks=[];
    for(let z=-a.length/2+100;z<a.length/2-90;z+=a.id==='carrier'?25:110)marks.push([0,a.y+.018,z,1.5,.012,a.id==='carrier'?12:42]);
    for(const end of [-1,1]) {
      const z=end*(a.length/2-40);
      for(let x=-a.width/2+7;x<a.width/2-5;x+=6)marks.push([x,a.y+.02,z,2.6,.014,a.id==='carrier'?16:35]);
      marks.push([-a.width/2+1,a.y+.02,0,.45,.014,a.length-25],[a.width/2-1,a.y+.02,0,.45,.014,a.length-25]);
    }
    if(a.id!=='carrier') {
      yellowMarks.push([145,a.y+.025,0,.35,.015,a.length]);
      for(const z of [-a.length*.38,700,a.length*.38])yellowMarks.push([85,a.y+.025,z,120,.015,.35]);
      yellowMarks.push([225,a.y+.025,700,155,.015,.35]);
    }
    batch(g,'跑道中心線與閾值斑馬紋',boxGeo,white,marks);
    batch(g,'連續滑行引導線',boxGeo,yellow,yellowMarks);
    // Geometry-only 36/18 markings, no fonts or canvas dependency.
    const segments=[[0,-9,7,1.8],[4,-4.5,1.8,7],[4,4.5,1.8,7],[0,9,7,1.8],[-4,4.5,1.8,7],[-4,-4.5,1.8,7],[0,0,7,1.8]];
    const digits={'1':[1,2],'3':[0,1,6,2,3],'6':[0,5,6,4,3,2],'8':[0,1,2,3,4,5,6]},nums=[];
    for(const end of [-1,1])[...(end===1?'36':'18')].forEach((d,k)=>digits[d].forEach(s=>{const [x,z,w,l]=segments[s];nums.push([end*(x+(k-.5)*13),a.y+.035,end*(a.length/2-(a.id==='carrier'?72:145)+z),w,.012,l]);}));
    batch(g,'跑道 36 與 18 幾何編號',boxGeo,white,nums);
  }
  const haloMaterials=[];
  function lamps(g,name,color,list) {
    const core=new THREE.MeshBasicMaterial({color,toneMapped:false});batch(g,name+'燈芯',sphereGeo,core,list.map(p=>[...p,.5,.5,.5]));
    const hm=new THREE.ShaderMaterial({transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,toneMapped:false,
      uniforms:{tint:{value:new THREE.Color(color)},power:{value:.65}},
      vertexShader:'varying vec2 vUv; void main(){vUv=uv; vec4 center=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.); float radius=clamp(length(center.xyz)*.0012,1.7,12.); center.xy+=position.xy*radius*2.; gl_Position=projectionMatrix*center;}',
      fragmentShader:'varying vec2 vUv;uniform vec3 tint;uniform float power;void main(){float r=length(vUv-.5)*2.;if(r>1.)discard;float a=pow(1.-r,2.)*power;gl_FragColor=vec4(tint,a);}'
    });haloMaterials.push(hm);
    const o=batch(g,name+'柔光',new THREE.PlaneGeometry(1,1),hm,list.map(p=>[...p,1,1,1]));if(o)o.frustumCulled=false;
  }
  function lights(g,a) {
    const edge=[],green=[],redL=[],approach=[],taxi=[];
    const spacing=a.id==='carrier'?18:60;
    for(let z=-a.length/2+10;z<=a.length/2-10;z+=spacing)for(const x of [-a.width/2-1.5,a.width/2+1.5])edge.push([x,a.y+.45,z]);
    for(const end of [-1,1])for(let x=-a.width/2+3;x<=a.width/2-3;x+=7){green.push([x,a.y+.4,end*(a.length/2)]);redL.push([x,a.y+.4,end*(a.length/2+3)]);}
    if(a.id!=='carrier') {
      for(const end of [-1,1])for(let i=1;i<=12;i++)for(const x of [-4,0,4])approach.push([x,a.y+.4,end*(a.length/2+i*55)]);
      for(let z=-a.length/2;z<=a.length/2;z+=75)for(const x of [128,162])taxi.push([x,a.y+.3,z]);
    }
    lamps(g,'跑道邊燈','#ffe7af',edge);lamps(g,'閾值綠燈','#47ff9e',green);lamps(g,'末端紅燈','#ff514c',redL);
    lamps(g,'進場燈','#fff0d4',approach);lamps(g,'滑行道藍燈','#469cff',taxi);
  }
  function archHangar(g,x,z,m) {
    box(g,'展示機庫後牆',x,30,z+46,110,30,2,m,true);
    for(const side of [-1,1])box(g,'展示機庫側牆',x+side*54,30,z,2,30,94,m,true);
    const shape=new THREE.Shape();shape.moveTo(-55,0);shape.absarc(0,0,55,Math.PI,0,true);shape.lineTo(52,0);shape.absarc(0,0,52,0,Math.PI,false);shape.closePath();
    const geo=new THREE.ExtrudeGeometry(shape,{depth:94,bevelEnabled:false,curveSegments:20});const o=new THREE.Mesh(geo,m);o.name='弧形無武裝展示機庫';o.position.set(x,60,z-47);g.add(o);
    box(g,'機庫門楣',x,57,z-47,106,3,2,steel);
    for(let i=0;i<16;i++) {
      const left=-55+i*110/16,right=left+110/16,near=clamp(0,left,right);
      const bottom=60+Math.sqrt(Math.max(0,52*52-Math.max(left*left,right*right)));
      const top=60+Math.sqrt(Math.max(0,55*55-near*near));
      solids.push({x:g.position.x+x+(left+right)/2,z:g.position.z+z,w:110/32,d:47,lo:bottom,hi:top,name:'弧形機庫屋頂'});
    }
  }
  function desert(g,a,h) {
    const sand=mat('sandArchitecture','#ba9f79');
    for(let i=0;i<4;i++)archHangar(g,580, -700+i*250,sand);
    box(g,'赤沙航展訪客中心',470,a.y,750,95,17,140,sand,true);
    const panels=[],frames=[];
    for(let i=0;i<9;i++)for(let j=0;j<10;j++){const x=950+i*22,z=650+j*24,y=h(x,z);panels.push([x,y+3,z,16,.3,10,0,-.22]);frames.push([x,y+1.5,z,.5,3,.5]);}
    batch(g,'沙漠太陽能板',boxGeo,mat('solar','#244f6d',.23,.65),panels,true);batch(g,'太陽能支架',boxGeo,steel,frames);
    const rings=[];for(let i=0;i<9;i++)rings.push([445,a.y+12,660+i*22,1,24,1]);batch(g,'訪客中心遮陽格柵',boxGeo,steel,rings);
    const marker=new THREE.Mesh(new THREE.TorusGeometry(18,3,8,32),yellow);marker.name='赤沙航展環形地標';marker.position.set(900,h(900,-1100)+28,-1100);g.add(marker);
  }
  function alpine(g,a,h) {
    box(g,'雪嶺木石候機樓',470,a.y,760,125,18,165,wood,true);
    const roof=new THREE.Mesh(new THREE.CylinderGeometry(1,1,1,3),white);roof.name='雪嶺三角積雪屋頂';roof.rotation.z=Math.PI/2;roof.rotation.x=Math.PI/2;roof.position.set(470,a.y+23,760);roof.scale.set(32,145,32);g.add(roof);
    const trunks=[],leaves=[],snow=[];
    for(let side of [-1,1])for(let i=0;i<150;i++){const x=side*(580+(i*137%1500)),z=-2400+(i*239%4800),y=h(x,z),size=10+(i%7)*2;trunks.push([x,y+size*.25,z,1,size*.5,1]);leaves.push([x,y+size*.65,z,size*.35,size, size*.35]);snow.push([x,y+size*.9,z,size*.25,size*.65,size*.25]);}
    batch(g,'雪谷樹幹',boxGeo,wood,trunks);batch(g,'雪谷針葉林',new THREE.ConeGeometry(1,1,7),mat('fir','#3c6864'),leaves);batch(g,'樹冠積雪',new THREE.ConeGeometry(1,1,7),white,snow);
    const supports=[];
    for(let i=0;i<6;i++){const x=1000+i*180,z=-600+i*190,y=h(x,z);supports.push([x,y+27,z,2,54,2]);box(g,'觀景纜車',x,y+44,z+8,11,8,8,red);}
    batch(g,'雪嶺觀景纜車支柱',boxGeo,steel,supports);
    for(let i=0;i<5;i++)rod(g,'側谷觀景纜索',new THREE.Vector3(supports[i][0],supports[i][1]+27,supports[i][2]),new THREE.Vector3(supports[i+1][0],supports[i+1][1]+27,supports[i+1][2]),.4);
  }
  function island(g,a,h) {
    box(g,'珊瑚候機樓',470,a.y,760,115,13,165,wood,true);
    box(g,'海島寬簷屋頂',470,a.y+13,760,140,2,185,mat('thatch','#b89755'));
    const trunks=[],fronds=[];
    for(let i=0;i<100;i++){const x=i<50?-600-(i*91%1100):520+(i*43%180),z=-1900+(i*191%3800),y=h(x,z);if(y<1)continue;trunks.push([x,y+8,z,1.1,16,1.1]);for(let k=0;k<5;k++)fronds.push([x,y+16,z,13,.4,3,k*Math.PI*2/5]);}
    batch(g,'珊瑚島棕櫚樹幹',new THREE.CylinderGeometry(.8,1,1,6),wood,trunks);batch(g,'放射棕櫚葉',boxGeo,mat('palm','#3e8b59'),fronds);
    box(g,'潟湖觀景碼頭',940,1,950,220,3,12,wood,true);
    const huts=[];for(let i=0;i<7;i++)huts.push([850+i*27,8,1000,17,10,17]);batch(g,'潟湖水上小屋',boxGeo,wood,huts,true);
    const lagoon=new THREE.Mesh(new THREE.CircleGeometry(600,64),new THREE.MeshBasicMaterial({color:'#32b8b4',transparent:true,opacity:.28,depthWrite:false}));lagoon.name='淺珊瑚潟湖';lagoon.rotation.x=-Math.PI/2;lagoon.position.set(1500,.1,700);g.add(lagoon);
  }
  function carrier(g,a) {
    // Fictional display vessel, an exterior game platform only. Full atlas runway remains usable.
    const outline=[[-31,-180],[31,-180],[68,-130],[68,120],[45,180],[-45,180],[-68,120],[-68,-130]];
    const shape=new THREE.Shape();outline.forEach(([x,z],i)=>i?shape.lineTo(x,-z):shape.moveTo(x,-z));shape.closePath();
    const geo=new THREE.ExtrudeGeometry(shape,{depth:1.4,bevelEnabled:false});geo.rotateX(-Math.PI/2);
    const deck=new THREE.Mesh(geo,mat('deck','#65747c'));deck.name='遠洋航艦完整飛行甲板';deck.position.y=a.y-1.4;deck.receiveShadow=true;g.add(deck);
    // Raised runway surface is exact, flush with deck; broader deck has its polygon collision.
    surfaces.push({airport:a.id,name:'carrier-polygon',x:a.x,z:a.z,w:136,d:360,y:a.y,polygon:outline});
    pavement(g,a,'航艦跑道',0,0,a.width,a.length,asphalt);
    const hullGeo=new THREE.ExtrudeGeometry(shape,{depth:17,bevelEnabled:true,bevelSegments:2,steps:1,bevelSize:3,bevelThickness:2});hullGeo.rotateX(-Math.PI/2);
    const hull=new THREE.Mesh(hullGeo,dark);hull.name='航艦船體與外舷';hull.position.y=1;hull.scale.set(.88,1,.97);g.add(hull);
    box(g,'航艦島式上層結構',52,a.y,-20,22,18,68,steel,true);
    // Tower uses the exact atlas eye point and remains outside x=±31 runway limits.
    tower(g,a);
    const ribs=[],rail=[];
    for(let z=-125;z<130;z+=18){ribs.push([-61,12,z,1.6,13,2],[61,12,z,1.6,13,2]);rail.push([-65,a.y+1,z,1,2,1]);}
    batch(g,'外舷結構肋骨',boxGeo,steel,ribs);batch(g,'左舷安全欄杆',boxGeo,yellow,rail);
    const track=[];for(const x of [-11,-8])track.push([x,a.y+.22,-48,.45,.04,165]);batch(g,'遊戲彈射軌道',boxGeo,steel,track);
    for(const z of [48,64,80,96])rod(g,'遊戲甲板攔阻線',new THREE.Vector3(-27,a.y+.3,z),new THREE.Vector3(27,a.y+.3,z),.12,mat('wire','#242b30',.35,.6));
    box(g,'虛構升降平台',-48,a.y-.06,45,25,.08,43,steel);
    const wake=new THREE.Mesh(new THREE.PlaneGeometry(185,470),new THREE.MeshBasicMaterial({color:'#bce7e8',transparent:true,opacity:.15,depthWrite:false}));wake.name='海上船尾浪';wake.rotation.x=-Math.PI/2;wake.position.set(0,.1,150);g.add(wake);
  }
  function harbour(g,a) {
    // New south concourse never occupies (280,820), reserved for GroundService.
    pavement(g,a,'維港南停機坪',310,860,400,680,concrete);
    box(g,'維港南玻璃衛星客運廊',550,a.y,860,100,20,550,glass,true);
    box(g,'衛星廊曲線感寬簷',550,a.y+20,860,118,2.5,570,steel,true);
    const lines=[],ribs=[];
    for(let i=0;i<15;i++)ribs.push([497,a.y+10,600+i*37,1,20,1]);batch(g,'衛星廊立面格柵',boxGeo,steel,ribs);
    const gates=[{x:375,z:620},{x:350,z:990},{x:390,z:1110}];
    gates.forEach((p,i)=>{
      const end=p.x+22,start=500,length=start-end;
      box(g,`靜態登機橋 ${i+1} 玻璃廊`,(start+end)/2,a.y+4,p.z,length,4,5,glass,true);
      box(g,`靜態登機橋 ${i+1} 頂`,(start+end)/2,a.y+8,p.z,length+2,.5,6,steel);
      box(g,`靜態登機橋 ${i+1} 接機端`,end,a.y+3,p.z,7,5,8,dark,true);
      box(g,`靜態登機橋 ${i+1} 支柱`,end+12,a.y,p.z,1.4,4,1.4,steel,true);
      lines.push([p.x,a.y+.03,p.z,.35,.02,55],[p.x,a.y+.03,p.z-28,32,.02,.35]);
    });batch(g,'獨立登機位引導線',boxGeo,yellow,lines);
    root.userData.harbourGates=gates.map(p=>({x:p.x,z:p.z}));
  }
  for(const a of AIRPORTS) {
    const g=new THREE.Group();g.name=`${a.code} ${a.name}`;g.position.set(a.x,0,a.z);g.userData.airport=a;root.add(g);
    if(a.id==='harbour')harbour(g,a);
    else if(a.id==='carrier')carrier(g,a);
    else {
      const height=terrain(g,a);
      pavement(g,a,'跑道',0,0,a.width,a.length,asphalt);
      pavement(g,a,'平行滑行道',145,0,34,a.length+40,asphalt);
      pavement(g,a,'登機位停機坪',240,700,420,480);
      for(const z of [-a.length*.38,700,a.length*.38])pavement(g,a,'跑道連接道',85,z,170,30,asphalt);
      tower(g,a);paint(g,a);
      if(a.id==='desert')desert(g,a,height);if(a.id==='alpine')alpine(g,a,height);if(a.id==='island')island(g,a,height);
    }
    if(a.id==='carrier')paint(g,a);
    lights(g,a);
  }
  function polygonContains(poly,x,z) {
    let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++) {
      const [xi,zi]=poly[i],[xj,zj]=poly[j];
      // Include the boundary, too, for stable deck-edge probes.
      const cross=(x-xi)*(zj-zi)-(z-zi)*(xj-xi);
      if(Math.abs(cross)<1e-7&&x>=Math.min(xi,xj)&&x<=Math.max(xi,xj)&&z>=Math.min(zi,zj)&&z<=Math.max(zi,zj))return true;
      if((zi>z)!==(zj>z)&&x<(xj-xi)*(z-zi)/(zj-zi)+xi)inside=!inside;
    }return inside;
  }
  const old={terrainHeight:world.terrainHeight,hazards:world.hazards,update:world.update,setTime:world.setTime,dispose:world.dispose};
  const legacyTaxi=(x,z)=>{
    if(Math.abs(x)<=30&&Math.abs(z)<=1500)return 5;
    if(Math.abs(x-170)<=13&&Math.abs(z)<=1575)return 4.94;
    if(Math.abs(x-485)<=282.5&&Math.abs(z+250)<=630)return 4.91;
    for(const cz of [-1370,-760,100,820,1370])if(Math.abs(x-92)<=90&&Math.abs(z-cz)<=12)return 4.96;
    return null;
  };
  function taxiSurface(x,z) {
    if(!Number.isFinite(x+z))return null;
    let y=null;
    for(const s of surfaces)if(inRect(s,x,z)&&(!s.polygon||polygonContains(s.polygon,x-s.x,z-s.z)))y=y===null?s.y:Math.max(y,s.y);
    return y===null?legacyTaxi(x,z):y;
  }
  world.getAirport=p=>nearestAirport(p);
  world.runwayAt=(x,z)=>nearestAirport(typeof x==='object'?x:{x,z});
  world.taxiSurface=taxiSurface;
  world.terrainHeight=(x,z)=>{
    if(!Number.isFinite(x+z))return 0;
    const pavementY=taxiSurface(x,z);if(pavementY!==null)return pavementY;
    let y=old.terrainHeight?.call(world,x,z)||0;
    for(const p of patches){const h=patchHeight(p,x,z);if(h!==null)y=Math.max(y,h);}return y;
  };
  // New architecture uses cheap spatial bins; preserve every old hazard unchanged.
  const bins=new Map(),size=300;
  for(const s of solids)for(let ix=Math.floor((s.x-s.w)/size);ix<=Math.floor((s.x+s.w)/size);ix++)for(let iz=Math.floor((s.z-s.d)/size);iz<=Math.floor((s.z+s.d)/size);iz++){
    const key=`${ix},${iz}`;if(!bins.has(key))bins.set(key,[]);bins.get(key).push(s);
  }
  world.hazards=(x,y,z)=>{
    if(!Number.isFinite(x+y+z))return false;
    const legacy=old.hazards?.call(world,x,y,z);if(legacy)return legacy;
    for(const s of bins.get(`${Math.floor(x/size)},${Math.floor(z/size)}`)||[])if(Math.abs(x-s.x)<=s.w&&Math.abs(z-s.z)<=s.d&&y>=s.lo&&y<=s.hi)return true;
    return false;
  };
  const refreshLights=()=>haloMaterials.forEach(m=>m.uniforms.power.value=world.timeOfDay==='night'?1.15:world.timeOfDay==='sunset'?.85:.6);
  world.setTime=(...args)=>{const result=old.setTime?.apply(world,args);refreshLights();return result;};refreshLights();
  world.update=(...args)=>{old.update?.apply(world,args);const p=args[1];if(p)for(const g of root.children)g.visible=Math.hypot(p.x-g.position.x,p.z-g.position.z)<45000;};
  root.userData.surfaceCount=surfaces.length;root.userData.solidCount=solids.length;
  world.flagAirports={root,airports:AIRPORTS,surfaces,patches,solids};
  world.dispose=()=>{
    scene.remove(root);const geos=new Set(),mats=new Set();root.traverse(o=>{if(o.geometry)geos.add(o.geometry);if(o.material)for(const m of Array.isArray(o.material)?o.material:[o.material])mats.add(m);});geos.forEach(g=>g.dispose());mats.forEach(m=>m.dispose());old.dispose?.call(world);
  };
  return world;
}
