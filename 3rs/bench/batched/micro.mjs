import * as W from '../../../src/Three.Core.js';
globalThis.__3RS = {};
const n = 200000;
function build(sort){
const geos = [ new W.BoxGeometry( 1, 1, 1 ), new W.SphereGeometry( 0.6, 8, 6 ) ];
const material = new W.MeshBasicMaterial();
const mesh = new W.BatchedMesh( n, 1000, 3000, material );
mesh.sortObjects = sort;
const gids = geos.map( g => mesh.addGeometry( g ) );
const m = new W.Matrix4(); let s = 1;
const rnd = () => ( s = ( s * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
for ( let i = 0; i < n; i ++ ) { const id = mesh.addInstance( gids[ i & 1 ] ); m.makeRotationX( rnd() ).setPosition( ( rnd() - 0.5 ) * 60, ( rnd() - 0.5 ) * 60, - 100 - rnd() * 300 ); mesh.setMatrixAt( id, m ); }
mesh.updateMatrixWorld( true );
return [mesh, material];}
const camera = new W.PerspectiveCamera( 60, 1.6, 1, 1000 ); camera.updateMatrixWorld( true );
for (const sort of [false,true]) { const [mesh, material] = build(sort);
const f = () => mesh.onBeforeRender( {}, null, camera, mesh.geometry, material );
for ( let i = 0; i < 50; i ++ ) f();
const ts = []; for ( let k = 0; k < 15; k ++ ) { const t = performance.now(); f(); ts.push( performance.now() - t ); }
ts.sort( ( a, b ) => a - b ); console.log( process.argv[2]||'', 'sort', sort, 'drawn', mesh._multiDrawCount, 'median ms', ts[ 7 ].toFixed( 3 ), 'min', ts[0].toFixed(3), 'ns/inst', ( ts[ 0 ] * 1e6 / n ).toFixed( 1 ) ); }
{ for (const sort of [false,true]) { const [mesh, material] = build(sort);
mesh.onBeforeRender( {}, null, camera, mesh.geometry, material );
const st = mesh[ Object.getOwnPropertySymbols( mesh ).find( s => s.description === '3rs_b_batched' || s.description === '3rs_batched' ) ];
const f = () => st.ex.batched_update();
for ( let i = 0; i < 50; i ++ ) f();
const ts = []; for ( let k = 0; k < 25; k ++ ) { const t = performance.now(); f(); ts.push( performance.now() - t ); }
ts.sort( ( a, b ) => a - b ); console.log( 'kernel only: sort', sort, 'median ms', ts[ 12 ].toFixed( 3 ), 'min', ts[0].toFixed(3), 'ns/inst', ( ts[ 0 ] * 1e6 / n ).toFixed( 1 ) );
// raw memory scan for scale: sum the matrices
const a = st.matrices; let acc = 0; const t = performance.now(); for ( let i = 0; i < a.length; i ++ ) acc += a[ i ]; console.log( 'JS sum over matrices', ( performance.now() - t ).toFixed( 3 ), 'ms' );
} }
