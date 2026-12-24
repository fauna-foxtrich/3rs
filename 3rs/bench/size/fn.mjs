import fs from 'node:fs'; import zlib from 'node:zlib';
const b=fs.readFileSync(process.argv[2]); let p=8; const leb=()=>{let r=0,s=0,c;do{c=b[p++];r+=(c&127)*2**s;s+=7}while(c&128);return r};
let codes=[],names={},imp=0,secs={};
while(p<b.length){const id=b[p++],n=leb(),e=p+n;let nm='';if(id===0){const l=leb();nm=b.toString('utf8',p,p+l);p+=l;}
 secs[id===0?'custom:'+nm:({1:'type',2:'import',3:'func',4:'table',5:'mem',6:'global',7:'export',9:'elem',10:'code',11:'data',12:'datacount'})[id]]=n;
 if(id===2){const c=leb();for(let i=0;i<c;i++){for(let k=0;k<2;k++){const l=leb();p+=l}const kd=b[p++];if(kd===0){leb();imp++}else if(kd===2){const f=leb();leb();if(f&1)leb()}else if(kd===3){p+=2}else{p++;const f=leb();leb();if(f&1)leb()}}}
 if(id===10){const c=leb();for(let i=0;i<c;i++){const l=leb();codes.push([p,l]);p+=l}}
 if(nm==='name'){while(p<e){const s=b[p++],l=leb(),q=p+l;if(s===1){const c=leb();for(let i=0;i<c;i++){const ix=leb(),ln=leb();names[ix]=b.toString('utf8',p,p+ln);p+=ln}}p=q}}
 p=e}
const orgOf=n=>{let m=/kernel\d+(cull|render|shadow|submit|mv|geom|anim)/.exec(n);if(m)return m[1];m=/^(seam|cull|render|res|shadow|submit|mv|draw|items|list)_/.exec(n);return m?m[1]:n.includes('compiler_builtins')||/^mem/.test(n)?'mem*':n.includes('4core')?'core::':'other'};
const o={},g=zlib.gzipSync(b,{level:9}).length;const rows=codes.map(([q,l],i)=>({n:names[i+imp]||'?',l,q}));
for(const r of rows){const k=orgOf(r.n);(o[k]||=[0,[],[]]);o[k][0]+=r.l;o[k][1].push(r);}
console.log(secs);for(const k in o)console.log(k,o[k][0],'fns',o[k][1].length);
rows.sort((a,c)=>c.l-a.l);for(const r of rows.slice(0,40))console.log(String(r.l).padStart(6),r.n.slice(0,100));
const all=Object.values(o).reduce((a,x)=>a+x[0],0);console.log('MARGINAL raw/gz/br per organ, total',b.length,g,zlib.brotliCompressSync(b).length);
for(const k in o){const rs=o[k][1].sort((a,c)=>a.q-c.q);let parts=[],q=0;for(const r of rs){parts.push(b.subarray(q,r.q));q=r.q+r.l}parts.push(b.subarray(q));const c=Buffer.concat(parts);console.log('M',k,o[k][0],g-zlib.gzipSync(c,{level:9}).length,zlib.brotliCompressSync(b).length-zlib.brotliCompressSync(c).length)}
