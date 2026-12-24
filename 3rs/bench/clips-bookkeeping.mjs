// node 3rs/bench/clips-bookkeeping.mjs [fade]: what AnimationAction's per-action bookkeeping costs, against only moving its fields
// to and from wasm memory (the least a Rust version would cost, before any arithmetic)
import * as T from '../../src/Three.Core.js';
const N=3000;
const clip=new T.AnimationClip('c',2,[new T.VectorKeyframeTrack('.position',[0,1,2],[0,0,0,1,1,1,0,0,0])]);
const ms=[],as=[];for(let i=0;i<N;i++){const o=new T.Object3D(),m=new T.AnimationMixer(o),a=m.clipAction(clip);a.play();if(process.argv[2]==='fade'){a.fadeIn(1e6);a.warp(1,.5,1e6);}ms.push(m);as.push(a);}
const med=(f,n=400)=>{const a=[];for(let i=0;i<n;i++){const t=performance.now();f();a.push(performance.now()-t);}a.sort((x,y)=>x-y);return (a[n>>1]*1e6/N).toFixed(1);};
console.log('mixer.update ns/action',med(()=>{for(let i=0;i<N;i++)ms[i].update(.001)}));
let s=0;
const book=()=>{for(let i=0;i<N;i++){const a=as[i];const d=.001*a._updateTimeScale(1);s+=a._updateTime(d)+a._updateWeight(1);}};
console.log('bookkeeping alone',med(book));
const B=new Float64Array(N*16);
const move=()=>{for(let i=0,o=0;i<N;i++,o+=16){const a=as[i];B[o]=a.enabled?1:0;B[o+1]=a.weight;B[o+2]=a.timeScale;B[o+3]=a.paused?1:0;B[o+4]=a.time;B[o+5]=a.loop;B[o+6]=a._loopCount;B[o+7]=a.repetitions;B[o+8]=a._clip.duration;B[o+9]=a._startTime===null?0:1;const w=a._weightInterpolant,u=a._timeScaleInterpolant;B[o+10]=w===null?0:w.sampleValues[0];B[o+11]=u===null?0:u.sampleValues[0];}
 for(let i=0,o=0;i<N;i++,o+=16){const a=as[i];a.time=B[o+4];a._loopCount=B[o+6];a._effectiveWeight=B[o+1];a._effectiveTimeScale=B[o+2];}};
console.log('moving its fields to and from wasm memory, no arithmetic',med(move));
// one mixer, thousands of actions
const root=new T.Object3D(),mm=new T.AnimationMixer(root),bs=[];for(let i=0;i<N;i++){const o=new T.Object3D();o.name='n'+i;root.add(o);const a=mm.clipAction(new T.AnimationClip('c'+i,2,[new T.VectorKeyframeTrack('n'+i+'.position',[0,1,2],[0,0,0,1,1,1,0,0,0])]));a.play();bs.push(a);}
console.log('one mixer of 3000 actions, ns/action',med(()=>mm.update(.001)));
console.log(s>0);
