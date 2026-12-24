import fs from 'node:fs';
// node mac-table.mjs   (in 3rs/reports/webgpu-data/mac): the tables of 3rs/reports/webgpu-mac.md
const load=l=>l.flatMap(f=>fs.readFileSync(f+'.jsonl','utf8').trim().split('\n').map(x=>({f,...JSON.parse(x)})));
const med=a=>{a=[...a].sort((x,y)=>x-y);return(a[(a.length-1)>>1]+a[a.length>>1])/2},s=a=>a.length?`${med(a).toFixed(1)} [${Math.min(...a).toFixed(1)}-${Math.max(...a).toFixed(1)}]`:'-';
const M=load(['mainA','mainB','mainC']);
for(const sc of ['same:10000','same:10000:moved=1','unique:10000']){for(const sp of [0,8])for(const t of ['stock','r4']){const r=M.filter(r=>r.scene==sc&&r.tree==t&&r.spin===sp);console.log(sc,'+'+sp,t,'n',r.length,'frame',s(r.map(x=>x.frame)),'raf',s(r.map(x=>x.iv)),'js',s(r.map(x=>x.js)),'gpuProc',s(r.map(x=>x.gpuProc)),'top thread',s(r.map(x=>x.gpuThreads[0])),'errs',r.filter(x=>x.errors).length);}
 for(const k of ['js','frame']){const q=[];for(const r of M.filter(r=>r.scene==sc&&r.tree=='r4'&&r.spin===0)){const b=M.find(x=>x.f==r.f&&x.round==r.round&&x.scene==sc&&x.tree=='stock'&&x.spin===0);q.push(r[k]/b[k]);}q.sort();console.log('   ratio r4/stock',k,med(q).toFixed(3),q.map(x=>x.toFixed(2)).join(' '))}}
const F=load(['floorA','floorB','floorC']);
for(const sc of new Set(F.map(r=>r.scene)))for(const mg of [undefined,false,true]){const r=F.filter(r=>r.scene==sc&&!r.alone&&(mg===undefined?r.spin!==undefined&&!r.replay:r.replay&&r.merge===mg));if(r.length)console.log(sc,mg===undefined?'three':mg?'replay, one write':'replay',r.length,'frame',s(r.map(x=>x.frame)),'js',s(r.map(x=>x.js)))}
console.log('loads',s(M.filter(r=>r.load).map(r=>r.load)),M[0].chrome)
