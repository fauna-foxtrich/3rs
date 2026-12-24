import {A,B} from './lib.mjs';
const T=[A,B], show=(n,f)=>console.log(n,T.map(t=>{try{return JSON.stringify(f(t))}catch(e){return 'throws '+(e.message??e)}}).join('  |  '));
show('negative position.count, indexed Points',t=>{const g=new t.BufferGeometry();g.setAttribute('position',new t.Float32BufferAttribute(Array.from({length:300},(_,i)=>i%3?0:i/3),3));g.setIndex([...Array(100).keys()]);g.boundingSphere=new t.Sphere(new t.Vector3(),900);g.attributes.position.count=-1;return new t.Raycaster(new t.Vector3(60,0,9),new t.Vector3(0,0,-1)).intersectObject(new t.Points(g)).map(h=>h.index)});
show('Polyhedron getter on an unused vertex',t=>{const v=[1,0,0,0,1,0,0,0,1];Object.defineProperty(v,9,{get(){throw 7}});return new t.PolyhedronGeometry(v,[0,1,2],1,1).attributes.position.count});
