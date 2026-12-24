import {A,B} from './lib.mjs';
const T=[A,B], show=(n,f)=>console.log(n,T.map(t=>{try{return JSON.stringify(f(t))}catch(e){return 'throws '+(e.message??e)}}).join('  |  '));
const V=(t,x,y)=>new t.Vector2(x,y);
show('Extrude, two leading points almost on the last',t=>new t.ExtrudeGeometry(new t.Shape([V(t,1,0),V(t,1+1.5e-10,0),V(t,1,1),V(t,0,1),V(t,1+8e-11,0)]),{bevelEnabled:false}).attributes.position.count);
show('Tube, CatmullRom of plain points',t=>new t.TubeGeometry(new t.CatmullRomCurve3([{x:0,y:0,z:0},{x:1,y:1,z:0},{x:2,y:0,z:0}])).attributes.position.count);
for(const c of ['EdgesGeometry','WireframeGeometry'])show(c+', position without an array',t=>{const g=new t.BufferGeometry();g.setAttribute('position',new t.BufferAttribute(undefined,3));return new t[c](g).attributes.position.count});
show('Tube subclass setIndex called',t=>{class X extends t.TubeGeometry{setIndex(i){this.hit=1;return super.setIndex(i)}}return new X().hit??0});
show('stale path lengths',t=>{new t.TubeGeometry();new t.ShapeGeometry(new t.Shape([V(t,0,0),V(t,1,0),V(t,1,1)]));const p=new t.CurvePath(),c=new t.SplineCurve([V(t,0,0),V(t,5,0),V(t,10,0)]);p.add(new t.LineCurve(V(t,0,0),V(t,10,0)));p.add(c);p.getCurveLengths();c.points[2].x=1;c.updateArcLengths();return p.getSpacedPoints(40).length});
