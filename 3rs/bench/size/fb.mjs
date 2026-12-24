import { build, T } from './lib.mjs'; import { cut, rep, misses } from './cut.mjs';
const V={
 'matrix: Object3D stock paths':{ 'core/Object3D.js':c=>{c=cut(c,'Object3D.updateMatrixWorld','updateTree');c=cut(c,'Object3D.updateWorldMatrix','updateTree( this, force, true )');c=rep(c,/if \( _slot === null && _slabInstalled \) _stock\([^;]*;\s*else /g,'');c=rep(c,/_slot === null/g,'false');c=rep(c,/_slot !== null/g,'true');return c} },
 'cull: projectObject, projectStock, stock sort':{ 'renderers/WebGLRenderer.js':c=>cut(c,'projectObject'),'wasm/cull.js':c=>cut(c,'projectStock'),'renderers/webgl/WebGLRenderLists.js':c=>cut(cut(c,'painterSortStable'),'reversePainterSortStable')},
 'submit+mv: renderObjectsStock':{ 'renderers/WebGLRenderer.js':c=>cut(c,'renderObjectsStock')},
 'shadow: stock walk':{ 'renderers/webgl/WebGLShadowMap.js':c=>{c=cut(c,'renderObject');for(const f of ['renderCasters'])c=cut(c,f);return c}},
 'geom: stock loops':{ 'geometries/BoxGeometry.js':c=>cut(c,'BoxGeometry.constructor','geomBoxBuffers'),'core/BufferGeometry.js':c=>{c=cut(c,'BufferGeometry.computeVertexNormals','geomNormals');c=cut(c,'BufferGeometry.computeTangents','geomTangents');c=cut(c,'BufferGeometry.normalizeNormals','geomNormalize');c=rep(c,/\/\/ first, find the center of the bounding sphere[\s\S]*?(?=\n\t\t}\n\n\t}\n)/,'');return c},'core/BufferAttribute.js':c=>{for(const [m,k] of [['applyMatrix3','M3'],['applyMatrix4','M4'],['applyNormalMatrix','NORMAL'],['transformDirection','DIR']])c=cut(c,'BufferAttribute.'+m,'APPLY_'+k);return c},'math/Box3.js':c=>cut(c,'Box3.setFromBufferAttribute','geomBox')},
 'raycast: Mesh stock intersection loop':{ 'objects/Mesh.js':c=>cut(c,'Mesh._computeIntersections','raycastMesh')},
};
const all={};for(const v of Object.values(V))for(const f in v)(all[f]||=[]).push(v[f]);
const tr=v=>(c,id)=>v[id]?(Array.isArray(v[id])?v[id].reduce((a,f)=>f(a),c):v[id](c)):null;
const E=['WebGLRenderer app','Object3D only','Scene+Mesh+BoxGeometry+camera','+Raycaster','+AnimationMixer'];
const base={};for(const e of E)base[e]=await build(T,e);
for(const [n,v] of [...Object.entries(V),['ALL',all]]){const r=[];for(const e of E){try{const b=await build(T,e,{transform:tr(v)});r.push(b.gz-base[e].gz+' (min '+(b.min-base[e].min)+')')}catch(x){r.push('ERR '+x.message.slice(0,80))}}console.log(n,'|',r.join(' | '))}
console.log([...new Set(misses)]);
