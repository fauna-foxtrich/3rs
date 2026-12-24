// Organ `data` when things go wrong or come late: a scratch request that fails (each one of every operation in turn, then a
// memory that is really full), who calls the module in, and a prototype patched before the module has arrived.
//   node 3rs/test/data/run.mjs        exits 1 on a failure
// (Bit-exactness: 3rs/diff/scenarios/data-ops.js. Arrival at every moment of a program and a frame: 3rs/test/door/run.mjs.)
import { fork } from 'node:child_process';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';

const src = new URL( '../../../src/', import.meta.url ).href;
const settle = () => new Promise( r => setTimeout( r, 300 ) );
const N = 241;

// every operation on made input: [ name, () => what it produced ]
async function operations( T, n = N ) {

	const { WebGLGeometries } = await import( src + 'renderers/webgl/WebGLGeometries.js' );
	const { WebGLMorphtargets } = await import( src + 'renderers/webgl/WebGLMorphtargets.js' );
	const BGU = await import( new URL( '../../../examples/jsm/utils/BufferGeometryUtils.js', import.meta.url ) );
	const values = ( C, len ) => { const a = new C( len ); for ( let i = 0, x = 7; i < len; i ++ ) { x = ( x * 1103515245 + 12345 ) & 0x7fffffff; a[ i ] = x >> 8; } return a; };
	const norm = k => new T.BufferAttribute( values( Int16Array, n * k ), k, true );
	const lane = k => new T.InterleavedBufferAttribute( new T.InterleavedBuffer( values( Int16Array, n * 6 ), 6 ), k, 1, true );
	const index = () => new T.BufferAttribute( values( Uint16Array, 600 ).map( x => x % n ), 1 );
	const geometry = ( position = norm( 3 ), ix = index() ) => { const g = new T.BufferGeometry(); g.setAttribute( 'position', position ); if ( ix !== null ) g.setIndex( ix ); return g; };
	const m = new T.Matrix4().makeRotationX( 0.3 ).setPosition( 0.1, 0.2, 0.3 );
	return [
		[ 'apply', () => norm( 3 ).applyMatrix4( m ).array ],
		[ 'apply, lane', () => lane( 3 ).applyMatrix4( m ).data.array ],
		[ 'box', () => { const b = new T.Box3().setFromBufferAttribute( norm( 3 ) ); return [ ...b.min, ...b.max ]; } ],
		[ 'box of an array', () => { const b = new T.Box3().setFromArray( values( Int16Array, n * 3 ) ); return [ ...b.min, ...b.max ]; } ],
		[ 'sphere', () => { const g = geometry(); g.morphAttributes.position = [ lane( 3 ), norm( 3 ) ]; g.computeBoundingSphere(); return [ ...g.boundingSphere.center, g.boundingSphere.radius ]; } ],
		[ 'normals', () => { const g = geometry(); g.computeVertexNormals(); return g.attributes.normal.array; } ],
		[ 'normals into integers', () => { const g = geometry(); g.setAttribute( 'normal', norm( 3 ) ); g.computeVertexNormals(); return g.attributes.normal.array; } ],
		[ 'normalize', () => { const g = geometry(); g.setAttribute( 'normal', norm( 3 ) ); g.normalizeNormals(); return g.attributes.normal.array; } ],
		[ 'tangents', () => { const g = geometry(); g.setAttribute( 'normal', norm( 3 ) ); g.setAttribute( 'uv', norm( 2 ) ); g.computeTangents(); return g.attributes.tangent.array; } ],
		[ 'line', () => new T.Line( geometry( norm( 3 ), null ) ).computeLineDistances().geometry.attributes.lineDistance.array ],
		[ 'gather', () => geometry( lane( 3 ) ).toNonIndexed().attributes.position.array ],
		[ 'clone', () => { const log = console.log; console.log = () => {}; try { return lane( 3 ).clone().array; } finally { console.log = log; } } ],
		[ 'wire', () => new WebGLGeometries( {}, { remove() {} }, { memory: { geometries: 0 } }, {} ).getWireframeAttribute( geometry() ).array ],
		[ 'morph', () => { const g = geometry(); g.morphAttributes.position = [ norm( 3 ), lane( 3 ) ]; g.morphAttributes.normal = [ norm( 3 ), norm( 3 ) ]; let t; new WebGLMorphtargets( {}, { maxTextureSize: 4096 }, {} ).update( { morphTargetInfluences: [ 0.5 ] }, g, { getUniforms: () => ( { setValue: ( gl, k, v ) => { if ( k === 'morphTargetsTexture' ) t = v; } } ) } ); return t.image.data; } ],
		[ 'convert', () => BGU.mergeAttributes( [ lane( 3 ), lane( 3 ) ] ).array ],
		[ 'convert, to lanes', () => BGU.interleaveAttributes( [ norm( 3 ), norm( 2 ) ] )[ 0 ].data.array ]
	];

}

const same = ( a, b ) => a.length === b.length && a.constructor === b.constructor && a.every( ( x, i ) => Object.is( x, b[ i ] ) );

const CASES = {

	async 'failed allocation'( T, door ) {

		await door.doorsOpen();
		const { coverage } = await import( src + 'wasm/data.js' ), g = globalThis.__3RSguard, wrong = [];
		let failures = 0;
		for ( const [ name, op ] of await operations( T ) ) {

			globalThis.__3RS.off = true; const stock = op(); globalThis.__3RS.off = [];
			for ( let k = 0; k < 40; k ++ ) { // k = 0: none fails, so the kernel does it

				g.failAt = k; const failed = g.failed, handled = coverage.handled;
				const out = op();
				g.failAt = 0;
				if ( same( out, stock ) === false ) wrong.push( `${name}: differs when request ${k} fails` );
				if ( k === 0 && coverage.handled === handled ) wrong.push( name + ': the kernel never ran' );
				if ( k > 0 && g.failed === failed ) { if ( k < 2 ) wrong.push( name + ': asks for no memory' ); break; }
				if ( k > 0 ) failures ++;

			}

			const handled = coverage.handled; // and the next one is the kernel's again
			if ( same( op(), stock ) === false || coverage.handled === handled ) wrong.push( name + ': wrong after the failures' );

		}

		if ( g.broken.length > 0 ) wrong.push( 'scratch overrun: ' + g.broken[ 0 ] );
		if ( failures < 40 ) wrong.push( `only ${failures} failures` );
		console.log( `failed allocation: ${failures}, one at a time` );
		return wrong.join( '\n' );

	},
	async 'full memory'( T, door ) { // everything is reserved up front (1 MB): 300,000 vertices do not fit, 241 do

		await door.doorsOpen();
		const { coverage } = await import( src + 'wasm/data.js' ), small = await operations( T ), wrong = [];
		for ( const [ i, [ name, op ] ] of ( await operations( T, 300000 ) ).entries() ) {

			globalThis.__3RS.off = true; const stock = op(), stock2 = small[ i ][ 1 ](); globalThis.__3RS.off = [];
			if ( same( op(), stock ) === false ) wrong.push( name + ': differs' ); if ( process.env.V ) console.log( name, coverage );
			const handled = coverage.handled;
			if ( same( small[ i ][ 1 ](), stock2 ) === false || coverage.handled === handled ) wrong.push( name + ': the small one after it' );

		}

		console.log( `full memory: ${coverage.declined} operations found it full` );
		if ( coverage.declined < 8 ) wrong.push( `only ${coverage.declined} operations found the memory full` );
		return wrong.join( '\n' );

	},
	async quiet( T, door, here ) { // plain Float32 geometry of any size, and small geometry of any kind, leave the module where it is

		for ( const [ , op ] of await operations( T ) ) op();
		const g = new T.SphereGeometry( 1, 100, 100 ); g.computeTangents(); g.computeVertexNormals(); g.computeBoundingBox(); g.applyMatrix4( new T.Matrix4() ); g.toNonIndexed();
		new T.Box3().setFromArray( Array.from( { length: 9000 }, () => 1 ) );
		await settle();
		return here() ? 'the module was loaded' : '';

	},
	async large( T, door, here ) {

		const a = new T.BufferAttribute( new Int16Array( 6000 ), 3, true );
		a.applyMatrix4( new T.Matrix4() );
		if ( here() ) return 'there inside the call';
		await settle();
		return here() ? '' : 'a large normalized attribute did not load the module';

	},
	async off( T, door, here ) { globalThis.__3RS.off = [ 'data' ]; new T.BufferAttribute( new Int16Array( 6000 ), 3, true ).applyMatrix4( new T.Matrix4() ); await settle(); globalThis.__3RS.off = []; return here() ? 'loaded although switched off' : ''; },
	async patched( T, door ) { // user code patches a prototype after three has loaded and before the module has

		const wrong = [], make = await operations( T ), was = [];
		let calls = 0;
		for ( const [ C, keys ] of [ [ T.BufferAttribute, [ 'getY', 'setXYZ' ] ], [ T.InterleavedBufferAttribute, [ 'getY', 'getComponent' ] ], [ T.Vector3, [ 'fromBufferAttribute', 'fromArray' ] ], [ T.Vector2, [ 'fromBufferAttribute' ] ], [ T.Box3, [ 'expandByPoint' ] ] ] ) for ( const k of keys ) {

			const f = C.prototype[ k ]; was.push( [ C, k, f ] );
			C.prototype[ k ] = function ( ...a ) { calls ++; return f.apply( this, a ); };

		}

		await door.doorsOpen();
		const { coverage } = await import( src + 'wasm/data.js' );
		for ( const [ name, op ] of make ) {

			if ( /gather|clone|wire|morph/.test( name ) ) continue; // three's loops call none of these there (morph: Vector4)
			const handled = coverage.handled, before = calls; op();
			if ( coverage.handled !== handled || calls === before ) wrong.push( name + ': took the patch for three\'s own' );

		}

		for ( const [ C, k, f ] of was ) C.prototype[ k ] = f;
		const handled = coverage.handled; make[ 0 ][ 1 ]();
		if ( coverage.handled === handled ) wrong.push( 'not taken again once the patch is gone' );
		return wrong.join( '\n' );

	}

};

if ( process.argv[ 2 ] === '--case' ) {

	const name = process.argv[ 3 ];
	globalThis.__3RS = { off: [], alwaysWasm: name !== 'quiet' && name !== 'large', ...( name === 'full memory' ? { growth: 'fixed', maxNodes: 4096, organHeapMB: 1 } : {} ) };
	if ( name === 'failed allocation' ) register( new URL( './guard.mjs', import.meta.url ) );
	register( 'data:text/javascript,' + encodeURIComponent( `export async function resolve( s, c, n ) { return s === 'three' ? { url: '${src}Three.js', shortCircuit: true } : n( s, c ); }` ) );
	const T = await import( src + 'Three.js' ), door = await import( src + 'wasm/door.js' ), { data } = await import( src + 'wasm/datadoor.js' ), { stockBox3 } = await import( src + 'math/Box3.js' );
	const here = () => data( 'box', 0, new T.BufferAttribute( new Int16Array( 6000 ), 3, true ), new T.Box3(), stockBox3 ); // does the module do a box?
	const why = await CASES[ name ]( T, door, here ).catch( e => e.stack );
	process.send( why, () => process.exit() );
	await new Promise( () => {} ); // not on to the part below, which would fork again

}

let failed = 0;
for ( const name of Object.keys( CASES ) ) {

	if ( process.argv[ 2 ] === '--case' ) throw new Error( 'a case must not fork' ); // it would copy itself without end
	const why = await new Promise( r => { let got = 'crashed'; fork( fileURLToPath( import.meta.url ), [ '--case', name ] ).on( 'message', m => { got = m; } ).on( 'exit', () => r( got ) ); } );
	if ( why ) { failed ++; console.log( `${name}: ${why}` ); }

}

console.log( `data: ${Object.keys( CASES ).length} cases, ${failed} failed` );
process.exit( failed ? 1 : 0 );
