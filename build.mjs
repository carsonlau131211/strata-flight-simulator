import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

// One static, offline-capable document; npm and the signaling service are not required for solo play.
const {outputFiles} = await build({entryPoints:['src/main.js'], bundle:true, format:'iife', platform:'browser', target:['es2020'], minify:true, legalComments:'inline', write:false, loader:{'.webp':'dataurl','.png':'dataurl'}});
const js = outputFiles.find(f => !f.path.endsWith('.css')).text.replace(/<\/script/gi,'<\\/script');
const css = ['style.css','src/wing-lobby.css', ...(fs.existsSync('src/flag-ui.css')?['src/flag-ui.css']:[]), ...(fs.existsSync('src/wing-scene.css')?['src/wing-scene.css']:[])].map(f=>fs.readFileSync(f,'utf8')).join('\n');
const packages = ['three','peerjs','peerjs-js-binarypack','eventemitter3','webrtc-adapter','sdp','@msgpack/msgpack'];
const notices = packages.map(name=>{
  const dir=path.join('node_modules',name), {version}=JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8'));
  const license=fs.readdirSync(dir).find(n=>/^licen[cs]e(?:\.\w+)?$/i.test(n));
  if(!license) throw Error('Missing third party license: '+name);
  return `${name} ${version}\n${fs.readFileSync(path.join(dir,license),'utf8')}`;
}).join('\n\n').replace(/<\/script/gi,'<\\/script');
const html=fs.readFileSync('shell.html','utf8').replace('/*STYLE*/',()=>css).replace('/*APP*/',()=>js).replace('</head>',()=>`<script type="text/plain" id="third-party-licenses">${notices}</script>\n</head>`);
fs.mkdirSync('dist',{recursive:true});
fs.writeFileSync('dist/index.html',html);
console.log('Standalone bytes:',Buffer.byteLength(html));
