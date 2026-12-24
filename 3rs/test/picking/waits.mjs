// node 3rs/test/picking/waits.mjs   When is a BVH built, and what of its memory stays? (src/wasm/raycast.js, "When to build")
// As a user has it: no test settings. Counts rays, not time.
import assert from 'node:assert';
const T = await import( '../../../src/Three.Core.js' );
const { raycastStats, raycastInfo } = await import( '../../../src/wasm/raycast.js' );
const { slabStats, slab } = await import( '../../../src/wasm/slab.js' );
const plane = n => { const o = new T.Mesh( new T.PlaneGeometry( 4, 4, n, n ) ); o.updateMatrixWorld(); return o; };
const cast = ( o, trust ) => { const c = new T.Raycaster( new T.Vector3( 0.11, 0.12, 9 ), new T.Vector3( 0, 0, - 1 ) ); if ( trust !== undefined ) c.params.Mesh.trustVersion = trust; assert.equal( c.intersectObject( o ).length, 1 ); };
const edit = o => { o.geometry.attributes.position.needsUpdate = true; };
const builds = () => raycastStats().builds;
// how many rays pass before the build (Infinity: none within `most`)
const until = ( o, most, trust ) => { const b = builds(); for ( let i = 0; i < most; i ++ ) { cast( o, trust ); if ( builds() !== b ) return i; } return Infinity; };
const say = ( name, f ) => { f(); console.log( 'ok', name ); };

say( 'a still mesh: after what a build costs, once', () => {

	const o = plane( 100 ), n = until( o, 100 );
	assert( n > 50 && n <= 65, String( n ) ); assert.equal( until( o, 200 ), Infinity );
	const small = plane( 10 ); assert( until( small, 100 ) < 20 );

} );
say( 'edits start the sum again: never built with few rays between them', () => {

	const o = plane( 100 ), b = builds();
	for ( let e = 0; e < 20; e ++ ) { edit( o ); for ( let i = 0; i < 20; i ++ ) cast( o ); }
	assert.equal( builds(), b );

} );
say( 'builds that did not pay: waits longer, up to 8 times; one that did: as at first', () => {

	const o = plane( 100 ), first = until( o, 100 ), seen = [];
	for ( let e = 0; e < 5; e ++ ) { edit( o ); seen.push( Math.round( until( o, 1000 ) / first ) ); }
	assert.deepEqual( seen, [ 2, 4, 8, 8, 8 ] );
	for ( let i = 0; i < 100; i ++ ) cast( o );
	edit( o ); assert.equal( until( o, 1000 ), first );

} );
say( 'the same, written without needsUpdate', () => {

	const o = plane( 100 ), first = until( o, 100 );
	o.geometry.attributes.position.array[ 2 ] = 0.1; // the next ray notices
	const n = until( o, 1000 ); assert( n > 1.9 * first && n < 2.1 * first, n + ' after ' + first );

} );
say( 'asked for: at once, after every edit', () => {

	const o = plane( 100 );
	for ( const trust of [ true, 'task' ] ) for ( let e = 0; e < 4; e ++ ) { edit( o ); assert.equal( until( o, 1, trust ), 0 ); for ( let i = 0; i < 5; i ++ ) cast( o, trust ); }
	const p = plane( 100 ); cast( p ); assert.equal( until( p, 1, true ), 0 ); // also half way

} );
say( 'the workspace and, after dispose, the BVH: all of it can be used again', () => {

	const o = plane( 500 ), live = slabStats().arenaLive, top = slabStats().heapUsed;
	cast( o, true ); const with_ = slabStats().arenaLive - live, own = raycastInfo( o.geometry ).bytes;
	assert( with_ < 1.3 * own + 2e6, `${ with_ } bytes in use for a BVH of ${ own }` );
	o.geometry.dispose(); assert( slabStats().arenaLive - live < 1.1e6, String( slabStats().arenaLive - live ) );
	assert( slabStats().heapUsed - top < 1.1e6, 'the heap is ' + ( slabStats().heapUsed - top ) + ' longer' ); // what lies above it can serve any size
	const size = slabStats().memoryBytes;
	for ( let i = 0; i < 20; i ++ ) { edit( o ); cast( o, true ); cast( o ); } assert.equal( slabStats().memoryBytes, size );
	o.geometry.dispose(); slab.free( slab.malloc( 40e6 ) ); assert.equal( slabStats().memoryBytes, size );

} );
