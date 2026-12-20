const r=require(process.argv[2]);const m=a=>a.map(x=>x.toFixed(2)).join("/");
for(const s of r.scenes){if(s.error){console.log(s.scene,s.error);continue}console.log(s.scene,s.n,s.shadow?'shadow':'');for(const v of r.variants)console.log("  ",v,"cpu",m(s.cpu[v]),"| frame",m(s.frame[v]),"cif",m(s.cpuInFrame[v]),"| sync",m(s.sync[v]),"cis",m(s.cpuInSync[v]),"| dc",s.variants[v].drawCalls)}
