// What r188 changed in the geometry code, this tree's kernels against pristine three (3rs/stock.mjs) in one process: the
// scenarios compare with this tree's own JS. Each case also says how often a kernel must have done it.
//   node --js-float16array 3rs/test/data/stock.mjs        exits 1 on a difference, or when three did what the kernel should
import { register } from 'node:module';
import { pristine } from '../../stock.mjs';

globalThis.__3RS = { alwaysWasm: true };
const stock = 'file://' + pristine( { full: true } ) + '/', root = new URL( '../../../', import.meta.url ).href;
register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: ( c.parentURL.startsWith( '${stock}' ) ? '${stock}' : '${root}' ) + 'src/Three.js', shortCircuit: true } : n( s, c ); }` ) );
const load = async at => ( { T: await import( at + 'src/Three.js' ), U: await import( at + 'examples/jsm/utils/BufferGeometryUtils.js' ) } );
const A = await load( stock ), B = await load( root );
if ( A.T.REVISION !== B.T.REVISION ) throw new Error( `stock is r${A.T.REVISION}, this tree r${B.T.REVISION}` );
await ( await import( root + '3rs/gate/pages/organs.js' ) ).organsHere( root );
const organs = {};
for ( const k of [ 'data', 'geom', 'solids', 'shape' ] ) organs[ k ] = ( await import( `${root}src/wasm/${k}.js` ) ).coverage;
const F16 = globalThis.Float16Array;
if ( F16 === undefined ) console.log( 'no Float16Array here: run with --js-float16array' );

let x = 7;
const rng = () => ( x = ( x * 1103515245 + 12345 ) & 0x7fffffff ) / 0x7fffffff, int = n => Math.floor( rng() * n );
const floats = ( n, by = 0 ) => Array.from( { length: n }, () => rng() * 2 - 1 + by );
const TYPES = [ Float32Array, Float64Array, Int16Array ].concat( F16 || [] );
const typed = ( C, list ) => C === Int16Array ? Int16Array.from( list, v => v * 3000 ) : C.from( list );

// [ name, organ that must do it (null: three does), what it makes from ( T, U ) ]; every input is made before either side runs
const CASES = [];
const GROUPS = [ [], [ [ 0, 9 ], [ 9, Infinity ] ], [ [ 3, 9000 ], [ 900, 3 ] ], [ [ 0, 600 ] ], [ [ 0, 597 ], [ 597, 6 ] ], [ [ 30, - 9 ], [ 0, 30 ] ] ];

for ( const C of TYPES ) for ( const lanes of [ false, true ] ) for ( const groups of GROUPS ) for ( const flat of [ false, true ] ) {

	const n = 90, stride = lanes ? 5 : 0;
	const p = floats( n * ( stride || 3 ) ), uv = flat ? new Array( n * 2 ).fill( 0.5 ) : floats( n * 2 ), index = Array.from( { length: 600 }, () => int( n ) );
	const normal = Array.from( { length: n }, ( _, i ) => [ [ 1, 0, 0 ], [ 0, 1, 0 ], [ 0, 0, - 1 ], [ 0.6, 0.8, 0 ], [ 0.95, 0, 0.3 ] ][ i % 5 ] ).flat();
	CASES.push( [ `tangents ${C.name}${lanes ? ' lanes' : ''} ${JSON.stringify( groups )}${flat ? ' degenerate' : ''}`, C === Float32Array && ! lanes ? 'geom' : 'data', T => {

		const g = new T.BufferGeometry(), a = typed( C, p );
		g.setAttribute( 'position', lanes ? new T.InterleavedBufferAttribute( new T.InterleavedBuffer( a, stride ), 3, 1 ) : new T.BufferAttribute( a, 3 ) );
		g.setAttribute( 'normal', new T.Float32BufferAttribute( normal, 3 ) ); g.setAttribute( 'uv', new T.Float32BufferAttribute( uv, 2 ) );
		g.setIndex( index ); for ( const [ s, c ] of groups ) g.addGroup( s, c );
		g.computeTangents();
		return g;

	} ] );

}

for ( const C of TYPES ) for ( const by of [ 0, 9, - 9 ] ) for ( const relative of [ false, true ] ) {

	const p = floats( 300 ), morphs = [ floats( 300, by ), floats( 300, by * 2 ) ];
	CASES.push( [ `bounds of morphs ${C.name} ${by}${relative ? ' relative' : ''}`, C === Float32Array ? 'geom' : 'data', T => {

		const g = new T.BufferGeometry(); g.setAttribute( 'position', new T.BufferAttribute( typed( C, p ), 3 ) );
		g.morphAttributes.position = morphs.map( m => new T.BufferAttribute( typed( C, m ), 3 ) ); g.morphTargetsRelative = relative;
		g.computeBoundingBox(); g.computeBoundingSphere();
		return g;

	} ] );

}

{

	const p = floats( 900 ).map( v => v * 100 );
	for ( const [ name, f ] of Object.entries( {
		'applyMatrix4': ( T, a ) => a.applyMatrix4( new T.Matrix4().makeRotationX( 0.7 ).setPosition( 1, - 2, 3 ) ),
		'normalized': ( T, a ) => { a.normalized = true; return a.applyMatrix4( new T.Matrix4().makeRotationY( 1.1 ) ); },
		'normals': ( T, a ) => { const g = new T.BufferGeometry(); g.setAttribute( 'position', a ); g.setAttribute( 'normal', a.clone() ); g.computeVertexNormals(); return g; },
		'box': ( T, a ) => { const g = new T.BufferGeometry(); g.setAttribute( 'position', a ); g.computeBoundingBox(); return g; },
		'line': ( T, a ) => { const g = new T.BufferGeometry(); g.setAttribute( 'position', a ); new T.Line( g ).computeLineDistances(); return g; }
	} ) ) if ( F16 ) CASES.push( [ 'Float16BufferAttribute ' + name, 'data', T => f( T, new T.Float16BufferAttribute( p, 3 ) ) ] );
	if ( F16 ) CASES.push( [ 'Float16BufferAttribute interleaved', 'data', ( T, U ) => { const [ a, b ] = U.interleaveAttributes( [ new T.Float16BufferAttribute( p, 3 ), new T.Float16BufferAttribute( p.slice( 0, 600 ), 2 ) ] ); const g = new T.BufferGeometry(); g.setAttribute( 'position', a ); g.setAttribute( 'uv', b ); return g; } ] );

}

for ( const p of [ [], [ 2, 3, 5, 9, 4 ], [ 0.5, 0, 3, 7, 1 ], [ 1, 9, 12, 40, 3 ], [ - 0.3, 4, 2, 5, 2 ] ] ) CASES.push( [ `capsule ${p}`, 'solids', T => new T.CapsuleGeometry( ...p ) ] );

for ( let k = 0; k < 16; k ++ ) CASES.push( [ `extrude, turns ${k}`, 'shape', T => {

	const ring = ( x, r, n, turn ) => { const q = Array.from( { length: n }, ( _, i ) => new T.Vector2( x + Math.cos( i / n * 6.28318 ) * r, Math.sin( i / n * 6.28318 ) * r ) ); return turn ? q.reverse() : q; };
	const s = new T.Shape( ring( 0, 10, 12, k & 1 ) );
	s.holes.push( new T.Path( ring( - 4, 2, 7, k & 2 ) ), new T.Path( ring( 4, 2, 9, k & 4 ) ) );
	return new T.ExtrudeGeometry( s, { depth: 3, steps: 2, bevelEnabled: ( k & 8 ) > 0, bevelSize: 0.3, bevelSegments: 2 } );

} ] );

for ( const groups of GROUPS ) for ( const shortened of [ 600, 300 ] ) {

	const p = floats( 270 ), index = Array.from( { length: 600 }, () => int( 90 ) );
	CASES.push( [ `wireframe ${JSON.stringify( groups )} of ${shortened}`, 'solids', T => {

		const g = new T.BufferGeometry(); g.setAttribute( 'position', new T.Float32BufferAttribute( p, 3 ) );
		g.setIndex( index ); g.index.count = shortened; for ( const [ s, c ] of groups ) g.addGroup( s, c );
		return new T.WireframeGeometry( g );

	} ] );

}

for ( const closed of [ false, true ] ) for ( const how of [ 'made', 'copy', 'clone' ] ) {

	const p = floats( 18 );
	CASES.push( [ `tube ${how} ${closed}`, 'shape', T => {

		const curve = new T.CatmullRomCurve3( Array.from( { length: 6 }, ( _, i ) => new T.Vector3().fromArray( p, i * 3 ).multiplyScalar( 9 ) ) );
		const t = new T.TubeGeometry( curve, 40, 0.7, 7, closed );
		return how === 'made' ? t : ( how === 'copy' ? new T.TubeGeometry().copy( t ) : t.clone() );

	} ] );

}

for ( const indexed of [ true, false ] ) CASES.push( [ `mergeVertices ${indexed}`, null, ( T, U ) => { const g = new T.SphereGeometry( 1, 20, 14 ); return U.mergeVertices( indexed ? g : g.toNonIndexed() ); } ] );

function plain( v ) {

	const out = {}, put = ( k, a ) => { out[ k ] = `${a.constructor.name} ${a.itemSize} ${a.count} ${a.normalized}`; out[ k + '.array' ] = ( a.data || a ).array; };
	if ( v.isBufferAttribute ) put( 'attribute', v );
	else {

		for ( const k in v.attributes ) put( k, v.attributes[ k ] );
		if ( v.index ) put( 'index', v.index );
		out.groups = JSON.stringify( v.groups );
		if ( v.boundingBox ) out.box = [ ...v.boundingBox.min, ...v.boundingBox.max ];
		if ( v.boundingSphere ) out.sphere = [ ...v.boundingSphere.center, v.boundingSphere.radius ];
		for ( const k of [ 'tangents', 'normals', 'binormals' ] ) if ( v[ k ] ) out[ k ] = v[ k ].flatMap( q => [ ...q ] );

	}

	return out;

}

let bad = 0, numbers = 0;
const did = {};
for ( const [ name, organ, make ] of CASES ) {

	const a = plain( make( A.T, A.U ) ), before = organ && organs[ organ ].handled, b = plain( make( B.T, B.U ) );
	const wrong = Object.keys( a ).join() !== Object.keys( b ).join() ? [ 'names' ] : Object.keys( a ).filter( k => {

		if ( typeof a[ k ] === 'string' ) return a[ k ] !== b[ k ];
		numbers += a[ k ].length;
		return a[ k ].constructor !== b[ k ].constructor || a[ k ].length !== b[ k ].length || a[ k ].some( ( v, i ) => ! Object.is( v, b[ k ][ i ] ) );

	} );
	const n = organ && organs[ organ ].handled - before;
	if ( n === 0 ) wrong.push( `the ${organ} kernel did not run` );
	if ( wrong.length > 0 ) { bad ++; console.log( `${name}: ${wrong}` ); }
	const kind = `${name.split( ' ' )[ 0 ]} (${organ || 'three'})`, c = did[ kind ] = did[ kind ] || [ 0, 0 ];
	c[ 0 ] ++; c[ 1 ] += n;

}

for ( const k in did ) console.log( `${k}: ${did[ k ][ 0 ]} cases, ${did[ k ][ 1 ]} operations handled by the kernel` );
console.log( `r${A.T.REVISION}: ${CASES.length} cases, ${numbers} numbers, ${bad} wrong` );
process.exit( bad > 0 ? 1 : 0 );
