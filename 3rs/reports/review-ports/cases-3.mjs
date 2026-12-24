import {A,B} from './lib.mjs';
const T=[A,B], show=(n,f)=>console.log(n,T.map(t=>{try{return JSON.stringify(f(t))}catch(e){return 'throws '+(e.message??e)}}).join('  |  '));
const play=(t,k,edit)=>{const o=new t.Object3D(),m=new t.AnimationMixer(o);m.clipAction(new t.AnimationClip('',1,[k])).play();m.update(.25);edit();m.update(.25);return o.position.x};
show('Float32Array passed in, edited later',t=>{const v=new Float32Array([1,1]);return play(t,new t.NumberKeyframeTrack('.position[x]',[0,1],v),()=>v.fill(2))});
show('track.values taken before play, edited later',t=>{const k=new t.NumberKeyframeTrack('.position[x]',[0,1],[1,1]),v=k.values;return play(t,k,()=>v.fill(2))});
show('track.values taken at the edit',t=>{const k=new t.NumberKeyframeTrack('.position[x]',[0,1],[1,1]);return play(t,k,()=>k.values.fill(2))});
show('times taken before',t=>{const k=new t.NumberKeyframeTrack('.position[x]',[0,1],[0,1]),v=k.times;return play(t,k,()=>{v[1]=2})});
show('zero direction, missing vertex, skinned',t=>{const g=new t.BufferGeometry(),n=60;g.setAttribute('position',new t.Float32BufferAttribute(Array(n*3).fill(1),3));g.setAttribute('skinIndex',new t.Uint16BufferAttribute(Array(n*4).fill(0),4));g.setAttribute('skinWeight',new t.Float32BufferAttribute(Array(n*4).fill(1),4));g.setIndex([...Array(59).keys(),70]);g.boundingSphere=new t.Sphere(new t.Vector3(),9);const b=new t.Bone(),m=new t.SkinnedMesh(g,new t.MeshBasicMaterial());m.boundingSphere=g.boundingSphere;m.bind(new t.Skeleton([b]));return new t.Raycaster(new t.Vector3(),new t.Vector3(0,0,0)).intersectObject(m).length});
show('Lathe getter reads',t=>{let n=0;new t.LatheGeometry([{get x(){n++;return 1},y:0},{x:1,y:1}]);return n});
