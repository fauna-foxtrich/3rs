import {A,B} from './lib.mjs';
const T=[A,B], show=(n,f)=>console.log(n,T.map(t=>{try{return JSON.stringify(f(t))}catch(e){return 'throws '+e.message}}).join('  |  '));
show('sphere 255x255 index',t=>new t.SphereGeometry(1,255,255).index.array.constructor.name);
show('sphere 511x127',t=>new t.SphereGeometry(1,511,127).index.array.constructor.name);
show('sphere 127x511',t=>new t.SphereGeometry(1,127,511).index.array.constructor.name);
show('normals tail',t=>{const g=new t.BufferGeometry(),z=n=>new t.BufferAttribute(new Float32Array(n*3),3);g.setAttribute('position',z(12));const n=z(13);n.array.fill(7);n.count=12;g.setAttribute('normal',n);g.computeVertexNormals();return [...n.array.slice(36)]});
show('neg group',t=>{const m=new t.Mesh(new t.BufferGeometry(),[new t.MeshBasicMaterial()]),g=m.geometry,tri=[-1,-1,0,1,-1,0,0,1,0];g.setAttribute('position',new t.BufferAttribute(new Float64Array(Array(24).fill(tri).flat()),3));g.boundingSphere=new t.Sphere(new t.Vector3(),9);g.addGroup(-3,75,0);g.setDrawRange(-3,75);const r=new t.Raycaster(new t.Vector3(0,0,1),new t.Vector3(0,0,-1));return r.intersectObject(m).length});
show('kept values edited in place',t=>{const v=new Float32Array([1,1]),o=new t.Object3D(),k=new t.NumberKeyframeTrack('.position[x]',[0,1],v),m=new t.AnimationMixer(o);m.clipAction(new t.AnimationClip('',1,[k])).play();m.update(.25);v.fill(2);m.update(.25);return o.position.x});
show('Points onHit user push',t=>0);
