import {A,B} from './lib.mjs';
const T=[A,B], show=(n,f)=>console.log(n,T.map(t=>{try{return JSON.stringify(f(t))}catch(e){return 'throws '+(e.message??e)}}).join('  |  '));
const rig=(t,n)=>new t.Skeleton(Array.from({length:n},()=>new t.Bone()));
show('pose alias',t=>{const s=rig(t,10);s.boneInverses[0].makeTranslation(2,0,0);s.boneInverses[1]=s.bones[0].matrixWorld;s.pose();return s.bones[1].position.x});
show('pose own setter override',t=>{const s=rig(t,10);let n=0;s.bones[3].quaternion.setFromRotationMatrix=function(){n++;return this};s.pose();return n});
show('pose user onChange',t=>{const s=rig(t,10);let n=0;s.bones[3].quaternion._onChange(()=>n++);s.pose();return n});
show('pose bone.matrix replaced', t=>{const s=rig(t,10);s.bones[3].matrix=new t.Matrix4();s.boneInverses[3].makeTranslation(1,2,3);s.pose();return [s.bones[3].matrix.elements,s.bones[3].position.x]});
show('validate null values small',t=>{const k=new t.NumberKeyframeTrack('a',[0],[1]);k.values=null;k.getValueSize=()=>1;return k.validate()});
show('additive custom times count',t=>{const k=new t.NumberKeyframeTrack('a',Array.from({length:300},(_,i)=>i),Array(300).fill(2)),r=new t.NumberKeyframeTrack('a',[0],[1]);const c=t.AnimationUtils.makeClipAdditive(new t.AnimationClip('c',-1,[k]),0,new t.AnimationClip('r',-1,[r]));return c.tracks[0].values[299]});
show('batched raycast',t=>{const m=new t.BatchedMesh(9,3000,9000,new t.MeshBasicMaterial({side:2}));const ids=[new t.SphereGeometry(1,16,12),new t.BoxGeometry(1,1,1,4,4,4),new t.TorusGeometry(1,.3,8,24)].map(g=>m.addGeometry(g));for(let i=0;i<9;i++){const k=m.addInstance(ids[i%3]);m.setMatrixAt(k,new t.Matrix4().makeTranslation(i*.2,0,-i))}const r=new t.Raycaster(new t.Vector3(.31,.22,9),new t.Vector3(0,0,-1));return r.intersectObject(m).map(h=>[h.batchId,h.faceIndex,h.distance])});
show('instanced morph/group',t=>{const g=new t.TorusKnotGeometry(1,.3,64,8);const m=new t.InstancedMesh(g,new t.MeshBasicMaterial({side:2}),3);for(let i=0;i<3;i++)m.setMatrixAt(i,new t.Matrix4().makeTranslation(0,0,i));const r=new t.Raycaster(new t.Vector3(.91,.22,9),new t.Vector3(0,0,-1));return r.intersectObject(m).map(h=>[h.instanceId,h.faceIndex,h.distance])});
show('group-callback index', t=>{let r;class X extends t.CylinderGeometry{addGroup(...a){r=[this.index===null,a];return super.addGroup(...a)}}new X();return r});
show('points position missing', t=>{const g=new t.BufferGeometry();g.setIndex(Array.from({length:60},(_,i)=>i));g.boundingSphere=new t.Sphere(new t.Vector3(),5);new t.Raycaster(new t.Vector3(0,0,9),new t.Vector3(0,0,-1)).intersectObject(new t.Points(g));return 1});
// a normals attribute with a smaller count than its array, on other operations
show('applyMatrix4 / normalize tail',t=>{const n=new t.BufferAttribute(new Float32Array(900).fill(7),3);n.count=200;n.applyMatrix4(new t.Matrix4().makeTranslation(1,2,3));const g=new t.BufferGeometry();g.setAttribute('normal',n);g.normalizeNormals();return [...n.array.slice(598,603)]});
