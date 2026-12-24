import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
import { build, T, gz, br, minify, ENTRIES } from './lib.mjs'; import * as g from './glue.mjs'; import { cut, rep, misses } from './cut.mjs'; import { rename } from './wasmx.mjs';
const req=createRequire(T+'/package.json');const wasmAsync=(await import(T+'/3rs/build/wasm-async.mjs')).default;
export const P=g.ourProps();
// short export names
const jsText=fs.readdirSync(T+'/src/wasm').filter(f=>f.endsWith('.js')&&!/wasm(\.url)?\.js$/.test(f)).map(f=>fs.readFileSync(T+'/src/wasm/'+f,'utf8')).join('\n')+['Object3D','BufferGeometry'].map(f=>fs.readFileSync(T+'/src/core/'+f+'.js','utf8')).join('');
export const W=P.wasm.filter(n=>/^(seam|cull|render|shadow|submit|mv|geom|raycast|rc|anim|batched|shape|js)_/.test(n)).sort();
export const wmap=Object.fromEntries(W.map((n,i)=>[n,'$'+i.toString(36)]));
const wre=new RegExp('\\b(?:'+W.sort((a,b)=>b.length-a.length).join('|')+')\\b','g');
export const renameJS=(c,id)=>id.startsWith('wasm/')?c.replace(wre,(m,o,s)=>s[o-1]==="'"?m:wmap[m]):c;
export const wasmBytes=(n,v,ren)=>{let b=fs.readFileSync(v?`w/${n}.${v}.wasm`:T+`/src/wasm/${n}.wasm`);if(v)b=Buffer.from(b);return ren?rename(b,wmap):b};
const HEXDEC=`function base64Bytes( s ) { if ( Uint8Array.fromHex ) return Uint8Array.fromHex( s ); const b = new Uint8Array( s.length / 2 ); for ( let i = 0; i < b.length; i ++ ) b[ i ] = parseInt( s.substr( 2 * i, 2 ), 16 ); return b; }`;
export const wasmJS=({v=null,enc='b64',ren=false})=>(c,id)=>{const m=/^wasm\/(\w+)\.wasm\.js$/.exec(id);if(m)return c.replace(/"[A-Za-z0-9+\/=]{1000,}"/,()=>'"'+wasmBytes(m[1],v,ren).toString(enc==='b64'?'base64':'hex')+'"');if(id==='wasm/slab.js'&&enc==='hex')return rep(c,/function base64Bytes\( b64 \) \{[\s\S]*?\n\}/,HEXDEC);return c};
const names=[...fs.readFileSync(T+'/src/wasm/geom.js','utf8').matchAll(/^export function (\w+)/gm)].map(m=>m[1]);
export const lazyGeom=(c,id)=>id==='wasm/geom.js'?`let G = null; export function geomInstall( g ) { G = g; } export const GEOM_ARENA = false, APPLY_M4 = 0, APPLY_M3 = 1, APPLY_NORMAL = 2, APPLY_DIR = 3, kGeom = Symbol.for( '3rs.geom' );
export function geomOn() { return G !== null; } export function geomBind( p ) { if ( G !== null ) G.geomBind( p ); } export function geomTyped( C, a ) { return new C( a ); } export function geomAdopt( a ) { return G !== null && G.geomAdopt( a ); } export const geomHooks = { on: geomOn };
`+names.filter(n=>!['geomOn','geomBind','geomTyped','geomAdopt'].includes(n)).map(n=>`export function ${n}( ...a ) { return G.${n}( ...a ); }`).join('\n'):c;
// fallback removal is not in here: see fb.mjs
export const text=(emb=true)=>g.seq(g.noCounters,g.noConfig,...(emb?[g.embedded]:[]),g.growOnly,g.noNames,g.shortErrors);
export const mangle={mangle:{properties:{regex:new RegExp('^(?:'+P.list.join('|')+')$'),keep_quoted:true}}};
export const seq=(...f)=>(c,id)=>f.reduce((a,x)=>x(a,id)??a,c);
if(process.argv[1].endsWith('rel.mjs')){
const E=Object.keys(ENTRIES);const S='s.O3';
const stages=[['now',{}],['wasm: s + wasm-opt',{transform:seq(wasmJS({v:S}))}],['+ hex instead of base64',{transform:seq(wasmJS({v:S,enc:'hex'}))}],['+ glue without test hooks, switches, fetch code',{transform:seq(text(),wasmJS({v:S,enc:'hex'}))}],['+ property mangling, short export names',{transform:seq(text(),renameJS,wasmJS({v:S,enc:'hex',ren:true})),min:mangle}],['+ geom organ on demand',{transform:seq(lazyGeom,text(),renameJS,wasmJS({v:S,enc:'hex',ren:true})),min:mangle}]];
const st=JSON.parse(fs.readFileSync('stock.json'));const out={};
for(const e of E){let p=null;console.log('##',e,'stock',st[e].gzip);for(const [n,o] of stages){const b=await build(T,e,o);console.log(n.padEnd(50),b.gz,p===null?'':b.gz-p,'over stock',b.gz-st[e].gzip,'br',b.br,b.br-st[e].br);p=b.gz}}
console.log([...new Set(misses)]);
}
