// Fictional STRATA scenery; coordinates are game metres, Y up, north -Z. All training strips run north/south.
export const AIRPORTS=[
 {id:'harbour',code:'VHBR',name:'維港國際',x:0,z:0,y:5,length:3000,width:60,tower:{x:900,y:88,z:620},gate:{x:280,z:820}},
 {id:'desert',code:'DSRT',name:'赤沙基地',x:18500,z:7500,y:30,length:3200,width:65,tower:{x:18850,y:80,z:7650},gate:{x:18780,z:8200}},
 {id:'alpine',code:'ALPN',name:'阿爾卑斯雪嶺',x:-16500,z:14000,y:460,length:2600,width:58,tower:{x:-16150,y:505,z:14150},gate:{x:-16220,z:14700}},
 {id:'island',code:'ISLE',name:'珊瑚海島',x:8500,z:22500,y:8,length:2250,width:55,tower:{x:8850,y:60,z:22650},gate:{x:8780,z:23200}},
 {id:'carrier',code:'DECK',name:'遠洋航艦',x:-6500,z:9000,y:22,length:320,width:62,tower:{x:-6448,y:59,z:8980},gate:{x:-6490,z:9085}}
];
export const airportBy=id=>AIRPORTS.find(a=>a.id===id)||AIRPORTS[0];
export function nearestAirport(p){let chosen=AIRPORTS[0],min=Infinity;for(const a of AIRPORTS){const d=(p.x-a.x)**2+(p.z-a.z)**2;if(d<min){chosen=a;min=d}}return chosen;}
export const FLEET_IDS=['b748','b77w','a359','a388','conc','f22','f18','c172','b738'];
export const NAMES={b748:'Boeing 747-8',b77w:'Boeing 777-300ER',a359:'Airbus A350-900',a388:'Airbus A380',conc:'Concorde',f22:'F-22 Raptor',f18:'F/A-18',c172:'Cessna 172',b738:'Boeing 737-800'};
export const ENGINES={b748:4,b77w:2,a359:2,a388:4,conc:4,f22:2,f18:2,c172:1,b738:2};
