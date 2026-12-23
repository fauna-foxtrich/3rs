const [,,tree,variant]=process.argv;
const T=await import(tree+'/src/Three.js');
const N=10000;
const mesh=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshBasicMaterial(),N);
// warm shapes like a page does
const sc=new T.Scene();for(let i=0;i<200;i++){const m=new T.Mesh(mesh.geometry,mesh.material);m.position.set(i,1,2);m.rotation.set(i,2,3);sc.add(m)}for(let i=0;i<50;i++){sc.children[i].position.x++;sc.updateMatrixWorld()}
if(variant==='off')globalThis.__3RS={off:true};
const d=new T.Object3D();
globalThis.__3RS=undefined;
for(let i=0;i<N;i++){d.position.set(i%100,0,i/100);d.scale.set(1,2,1);d.updateMatrix();mesh.setMatrixAt(i,d.matrix)}
const loop=f=>{for(let i=0;i<N;i++){mesh.getMatrixAt(i,d.matrix);d.matrix.decompose(d.position,d.quaternion,d.scale);d.position.y=Math.abs(Math.sin(f/60+i));d.updateMatrix();mesh.setMatrixAt(i,d.matrix)}};
const set=f=>{for(let i=0;i<N;i++){d.position.set(i,f,2)}};
const upd=f=>{for(let i=0;i<N;i++){d.updateMatrix()}};
const read=f=>{let s=0;for(let i=0;i<N;i++){s+=d.position.x+d.quaternion._x+d.scale.y}return s};
const mg=f=>{let s=0;for(let i=0;i<N;i++){s+=d.matrix.elements[0]}return s};
const dec=f=>{for(let i=0;i<N;i++){d.matrix.decompose(d.position,d.quaternion,d.scale)}};
const rot=f=>{for(let i=0;i<N;i++){d.position.set(i,f,2);d.rotation.set(i,f,0);d.scale.set(1,2,1);d.updateMatrix();mesh.setMatrixAt(i,d.matrix)}};
const pos=f=>{for(let i=0;i<N;i++){d.position.set(i,f,2);d.updateMatrix();mesh.setMatrixAt(i,d.matrix)}};
const med=a=>a.sort((x,y)=>x-y)[a.length>>1];
const out={};
for(const [k,fn,n] of [['loop',loop,600],['set',set,300],['upd',upd,300],['read',read,300],['matrixget',mg,300],['decompose',dec,300],['posOnly',pos,300],['posRotScale',rot,300],['loop2',loop,300]]){const t=[];for(let f=0;f<n;f++){const a=performance.now();fn(f);if(f>n/2)t.push(performance.now()-a)}out[k]=+(med(t)*100).toFixed(1)}
console.log(tree.split('/').pop(),variant||'',JSON.stringify(out),'ns/op');
