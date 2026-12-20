// render seam S4: modelViewMatrix / normalMatrix as accessor-backed mirrors.   node 3rs/test/render/mirrors.mjs
// Drives the mv glue the way the draw loops do (mvRun, then mvPublish per item in order) and checks, against three's
// own math, what user code sees through the accessors at every step:
// - before an item is published its public matrices hold the previous value, whatever the kernel computed ahead
//   (the "never a value from its future" rule), both on the column path and on the scratch (ALT) path
// - after publication: the column's value (C bit), or a copy into a matrix user code holds (handed out)
// - a kernel run over objects whose column is current (published, never read) writes the scratch, not the column
// - three's own JS writes (mvW / nmW) and reads (mvR / nmR) never hand out; the shadow pass leaves normalMatrix alone
// - objects without a slot keep stock's own, non-writable properties
globalThis.__3RS = { mvMain: true };
const T = await import( '../../../src/Three.js' );
const MV = await import( '../../../src/wasm/mv.js' );
const { slab, worldOf, kF } = await import( '../../../src/wasm/slab.js' );

let fails = 0, checks = 0;
const ok = ( c, msg ) => { checks ++; if ( ! c ) { fails ++; console.log( 'FAIL', msg ); } };
const same = ( a, b ) => a.length === b.length && a.every( ( v, i ) => Object.is( v, b[ i ] ) );
const state = o => slab.U8[ o[ kF ] + 3 ];

const N = 12;
const scene = new T.Scene();
const geo = new T.BoxGeometry(), mat = new T.MeshBasicMaterial();
const objs = [];
for ( let i = 0; i < N; i ++ ) {

	const m = new T.Mesh( geo, mat );
	m.position.set( i * 0.7 - 3, Math.sin( i ), - 5 - i );
	m.rotation.set( i * 0.3, i * 0.1, 0.2 );
	m.scale.set( 1 + i * 0.1, 1, 0.5 + i * 0.05 );
	scene.add( m ); objs.push( m );

}

const camera = new T.PerspectiveCamera( 50, 1.5, 0.1, 100 );
const list = objs.map( object => ( { object, material: mat } ) );

// stock three: modelView = camera.matrixWorldInverse * matrixWorld, normal from it
function expected( o, cam ) {

	const mv = new T.Matrix4().multiplyMatrices( cam.matrixWorldInverse, worldOf( o ) );
	return { mv: mv.elements.slice(), nm: new T.Matrix3().getNormalMatrix( mv ).elements.slice() };

}

function frame( f ) {

	camera.position.set( f * 0.3, 0.2 * f, 4 ); camera.rotation.set( 0.01 * f, 0.02 * f, 0 );
	for ( const o of objs ) o.rotation.y += 0.1;
	scene.updateMatrixWorld(); camera.updateMatrixWorld();
	return objs.map( o => expected( o, camera ) );

}

ok( MV.mvOff( 'mv-main' ) === false, 'main passes on (mvMain) and the kernel is there' );

// objects never drawn: identity, as stock's fresh Matrix4 / Matrix3
ok( same( new T.Mesh().modelViewMatrix.elements, new T.Matrix4().elements ) && same( new T.Mesh().normalMatrix.elements, new T.Matrix3().elements ), 'fresh object: identity matrices' );

// ---- frame 1: column path ----
const e1 = frame( 1 );
let end = MV.mvRun( list, 0, N, camera, null );
ok( MV.mvComputed === true && end === N, 'run computed' );
ok( objs.every( o => ( state( o ) & 12 ) === 0 ), 'nothing current in the column before publication' );
// user code inside an earlier draw reads a later object: the value from before this frame (identity: never drawn)
const held7 = objs[ 7 ].modelViewMatrix; // hands object 7's modelViewMatrix out
ok( same( held7.elements, new T.Matrix4().elements ), 'unpublished item: previous value, not the one computed ahead' );
for ( let k = 0; k < N; k ++ ) {

	MV.mvPublish( objs[ k ] );
	if ( k === 3 ) ok( same( objs[ 3 ].modelViewMatrix.elements, e1[ 3 ].mv ) && same( objs[ 4 ].normalMatrix.elements, new T.Matrix3().elements ), 'mid-run: published item current, next one not yet' );

}

ok( same( held7.elements, e1[ 7 ].mv ), 'handed-out matrix: copied at publication' );
ok( ( state( objs[ 7 ] ) & 4 ) === 0, 'handed out: column bit stays clear' );
ok( ( state( objs[ 5 ] ) & 12 ) === 12, 'not handed out: column current after publication' );
ok( same( MV.mvR( objs[ 6 ] ).elements, e1[ 6 ].mv ) && same( MV.nmR( objs[ 6 ] ).elements, e1[ 6 ].nm ), 'internal read fills from the column' );
ok( ( state( objs[ 6 ] ) & 12 ) === 0 && ( state( objs[ 6 ] ) & 3 ) === 0, 'internal read: column bits cleared, nothing handed out' );
const synced = MV.mvSync( objs[ 8 ] );
ok( same( synced.elements, e1[ 8 ].mv ) && same( objs[ 8 ][ MV.kNM ].elements, e1[ 8 ].nm ) && ( state( objs[ 8 ] ) & 15 ) === 0, 'mvSync (setProgram): both from the column, bits cleared, nothing handed out' );

// ---- frame 2: most columns are current (published, never read): the kernel must write the scratch ----
const e2 = frame( 2 );
end = MV.mvRun( list, 0, N, camera, null );
ok( MV.mvComputed === true && end === N, 'run 2 computed' );
const U32 = slab.U32, LIST = MV.mvScratch.list >> 2;
ok( ( U32[ LIST + 5 ] & 0x80000000 ) !== 0 && ( U32[ LIST + 6 ] & 0x80000000 ) === 0, 'busy column -> scratch (ALT); free column -> column' );
ok( same( objs[ 5 ].normalMatrix.elements, e1[ 5 ].nm ), 'ALT item, unpublished: previous value (frame 1) through the accessor' );
ok( same( MV.mvR( objs[ 2 ] ).elements, e1[ 2 ].mv ), 'ALT item, unpublished: previous value for three\'s own read' );
for ( let k = 0; k < N; k ++ ) MV.mvPublish( objs[ k ] );
let all2 = true;
for ( let k = 0; k < N; k ++ ) all2 = all2 && same( objs[ k ].modelViewMatrix.elements, e2[ k ].mv ) && same( objs[ k ].normalMatrix.elements, e2[ k ].nm );
ok( all2, 'frame 2: every object current after publication (ALT copies, column, handed-out copies)' );

// ---- frame 3: everything handed out now: every publication copies ----
const e3 = frame( 3 );
MV.mvRun( list, 0, N, camera, null );
ok( same( objs[ 9 ].modelViewMatrix.elements, e2[ 9 ].mv ), 'handed out, unpublished: previous value' );
for ( let k = 0; k < N; k ++ ) MV.mvPublish( objs[ k ] );
ok( objs.every( ( o, k ) => same( o.modelViewMatrix.elements, e3[ k ].mv ) && same( o.normalMatrix.elements, e3[ k ].nm ) ), 'frame 3: copies into held matrices' );

// ---- fresh objects, normalMatrix handed out alone; then the shadow pass ----
const fresh = [];
for ( let i = 0; i < 6; i ++ ) { const m = new T.Mesh( geo, mat ); m.position.set( i, 1, - 3 ); scene.add( m ); fresh.push( m ); }
const flist = fresh.map( object => ( { object, material: mat } ) );
const e4 = ( frame( 4 ), fresh.map( o => expected( o, camera ) ) );
const nm0 = fresh[ 0 ].normalMatrix; // hand out only the normal matrix
MV.mvRun( flist, 0, fresh.length, camera, null );
for ( const o of fresh ) MV.mvPublish( o );
ok( same( nm0.elements, e4[ 0 ].nm ) && ( state( fresh[ 0 ] ) & 15 ) === ( 2 | 4 ), 'normalMatrix held: copied; modelView: column bit' );
ok( same( fresh[ 0 ].modelViewMatrix.elements, e4[ 0 ].mv ), 'modelView from the column through the accessor' );

const light = new T.OrthographicCamera( - 5, 5, 5, - 5, 0.1, 50 );
light.position.set( 2, 8, 3 ); light.lookAt( 0, 0, - 5 ); light.updateMatrixWorld();
const sh = fresh.map( o => expected( o, light ) );
ok( MV.mvOff( 'mv-shadow' ) === false, 'shadow pass on' );
MV.mvShadowFlush( fresh, fresh.length, light );
ok( same( fresh[ 3 ].modelViewMatrix.elements, e4[ 3 ].mv ), 'shadow run, unpublished: main-pass value' );
for ( const o of fresh ) MV.mvPublishShadow( o );
ok( fresh.every( ( o, k ) => same( o[ MV.kMV ].elements, sh[ k ].mv ) && ( state( o ) & 4 ) === 0 ), 'shadow pass: published by copy into the backing Matrix4, no column bit (s4-shadow-cost)' );
ok( fresh.every( ( o, k ) => same( o.modelViewMatrix.elements, sh[ k ].mv ) ), 'shadow pass: modelView published' );
ok( fresh.every( ( o, k ) => same( o.normalMatrix.elements, e4[ k ].nm ) ), 'shadow pass: normalMatrix keeps the main pass value' );

// ---- three's own JS writes ----
const w = fresh[ 4 ];
const wanted = new T.Matrix4().makeTranslation( 1, 2, 3 );
MV.mvW( w ).copy( wanted );
ok( same( w.modelViewMatrix.elements, wanted.elements ), 'mvW: JS write is what the accessor returns' );
const both = fresh[ 3 ];
MV.mvRun( flist, 0, fresh.length, camera, null ); for ( const o of fresh ) MV.mvPublish( o ); // columns current (fresh[ 0 ]: normal held)
const mb = MV.mvBoth( both ); mb.copy( wanted ); both[ MV.kNM ].identity();
ok( ( state( both ) & 12 ) === 0 && same( both.modelViewMatrix.elements, wanted.elements ) && same( both.normalMatrix.elements, new T.Matrix3().elements ), 'mvBoth (renderObject): clears both column bits' );
const u = fresh[ 5 ];
MV.mvRun( flist, 0, fresh.length, camera, null ); for ( const o of fresh ) MV.mvPublish( o ); // u's column current
MV.nmW( u ).identity();
ok( ( state( u ) & 8 ) === 0 && same( u.normalMatrix.elements, new T.Matrix3().elements ), 'nmW: clears the column bit' );

// ---- no slot (matrix organ off): stock's own properties ----
globalThis.__3RS.off = true;
const s = new T.Mesh();
const d = Object.getOwnPropertyDescriptor( s, 'modelViewMatrix' );
ok( d !== undefined && d.writable === false && d.enumerable === false && MV.mvR( s ) === s.modelViewMatrix && MV.nmW( s ) === s.normalMatrix, 'no slot: stock own properties, read by mvR / nmW' );
ok( MV.mvBoth( s ) === s.modelViewMatrix && MV.mvSync( s ) === s.modelViewMatrix && s[ MV.kNM ] === s.normalMatrix, 'no slot: mvBoth / mvSync / kNM are the own matrices' );
globalThis.__3RS.off = false;
const g = new T.Mesh();
ok( g[ MV.kMV ] !== null && g[ MV.kMV ].isMatrix4 && g[ MV.kNM ].isMatrix3 && MV.mvSync( g ) === g[ MV.kMV ] && ( state( g ) & 3 ) === 0, 'made at construction, as stock (s4-shadow-cost); mvSync returns it without handing out' );
const g2 = new T.Mesh(); g2.normalMatrix;
ok( MV.mvBoth( g2 ).isMatrix4 && g2[ MV.kNM ] === g2.normalMatrix, 'normalMatrix read first: mvBoth keeps it and makes the modelView' );

// ---- accessors as stock's properties look from outside ----
const p = objs[ 0 ];
ok( ! Object.keys( p ).includes( 'modelViewMatrix' ) && ! ( 'normalMatrix' in JSON.parse( JSON.stringify( { ...p } ) ) ), 'not enumerable' );
let threw = false;
try { p.modelViewMatrix = new T.Matrix4(); } catch ( e ) { threw = e instanceof TypeError; }
ok( threw && p.modelViewMatrix.isMatrix4, 'assignment throws in strict code, as on stock\'s non-writable property' );

console.log( ( fails === 0 ? 'PASS' : 'FAIL' ) + '  ' + ( checks - fails ) + '/' + checks );
process.exit( fails === 0 ? 0 : 1 );
