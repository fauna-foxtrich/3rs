// Organ modules that are fetched, never embedded (geom, solids, data: src/wasm/geom.js, "loading"): who starts the download, who does
// not, and that a program sees the same numbers, and WebGL the same calls and buffers, whether the module never comes, was
// there from the start, or arrives between any two operations, also in the middle of a frame (from inside an onBeforeRender
// or onBeforeShadow).
//   node 3rs/test/fetched/run.mjs        exits 1 on a failure
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fakeGL } from '../retain/gl.mjs';
import { organsHere } from '../../gate/pages/organs.js';
import { fileURLToPath } from 'node:url';

const src = new URL( '../../../src/', import.meta.url ).href;

// organ data's layouts: positions and normals as normalized integers, the uv interleaved with something else
function odd( T, g ) {

	const { position, normal, uv } = g.attributes, n = position.count, small = a => new T.BufferAttribute( new Int16Array( a.array.map( x => x * 8000 ) ), 3, true );
	const lanes = new T.InterleavedBuffer( new Float32Array( n * 4 ), 4 );
	for ( let i = 0; i < n; i ++ ) lanes.array.set( [ uv.getX( i ), uv.getY( i ), i, - i ], i * 4 );
	return g.setAttribute( 'position', small( position ) ).setAttribute( 'normal', small( normal ) ).setAttribute( 'uv', new T.InterleavedBufferAttribute( lanes, 2, 0 ) );

}

// one program, in steps; the organ may arrive between any two of them
function* program( T ) {

	const out = [];
	const note = g => { for ( const k of Object.keys( g.attributes ) ) out.push( Buffer.from( g.attributes[ k ].array.buffer.slice( g.attributes[ k ].array.byteOffset, g.attributes[ k ].array.byteOffset + g.attributes[ k ].array.byteLength ) ).toString( 'base64' ) ); if ( g.index ) out.push( g.index.array.join() ); out.push( JSON.stringify( [ g.boundingBox, g.boundingSphere ] ) ); };
	const m = new T.Matrix4().makeRotationX( 0.3 ).setPosition( 1, 2, 3 );
	for ( const make of [ () => new T.SphereGeometry( 2, 60, 40 ), () => new T.BoxGeometry( 1, 2, 3, 20, 20, 20 ), () => new T.PlaneGeometry( 3, 4, 50, 40 ), () => new T.TorusKnotGeometry( 1, 0.3, 40, 8 ), () => new T.CylinderGeometry( 1, 2, 3, 20, 4 ), () => odd( T, new T.SphereGeometry( 2, 40, 30 ) ) ] ) {

		const g = make(); yield out;
		g.computeBoundingBox(); g.computeBoundingSphere(); note( g ); yield out;
		g.applyMatrix4( m ); note( g ); yield out;
		g.computeTangents(); g.computeVertexNormals(); note( g ); yield out;
		const n = g.toNonIndexed(); yield out;
		note( new T.EdgesGeometry( g ) ); yield out;
		n.computeVertexNormals(); n.normalizeNormals(); note( n ); yield out;

	}

	return out;

}

const CASES = {

	async quiet( T, S ) { // small things download nothing

		new T.BoxGeometry(); const s = new T.SphereGeometry(); s.computeBoundingBox(); s.computeVertexNormals(); new T.PlaneGeometry(); new T.CylinderGeometry(); new T.TorusGeometry();
		new T.Box3().setFromObject( new T.Mesh( new T.BoxGeometry() ) );
		return S.slab.loaded.length > 0 ? 'default geometries loaded ' + S.slab.loaded.join() : null;

	},
	async large( T, S ) { new T.SphereGeometry( 1, 100, 100 ); new T.TorusGeometry( 1, 0.4, 60, 60 ); return S.slab.loaded.join() === 'geom,solids' ? null : 'loaded: ' + S.slab.loaded.join(); },
	async 'off'( T, S ) { globalThis.__3RS.off = true; new T.SphereGeometry( 1, 100, 100 ); new T.TorusGeometry( 1, 0.4, 60, 60 ); return S.slab.loaded.length > 0 ? 'an organ loaded although switched off' : null; },
	async lost( T, S ) { // a source that gives no URL, one whose file is missing, one that is not wasm: no error, one message

		let said = 0; const warn = console.warn; console.warn = () => { said ++; };
		const bad = [ () => new URL( './x.wasm', undefined ), () => new URL( './x.wasm', import.meta.url ), () => new URL( './run.mjs', import.meta.url ), () => new URL( 'http://127.0.0.1:9/x.wasm' ) ];
		const got = bad.map( ( src, i ) => S.slab.organReady( 'bad' + i, src ) );
		await S.slab._compiled(); console.warn = warn;
		return got.some( x => x !== false ) || bad.some( ( src, i ) => S.slab.organReady( 'bad' + i, src ) ) ? 'a missing module is said to be ready' : ( said !== 1 ? said + ' messages' : null );

	},
	async arrival( T, S, arrive, k ) { // before step k of the program; k = 0 is "from the start", -1 never

		const p = program( T ); let i = 0;
		for ( ; ; i ++ ) { if ( i === k ) arrive(); const r = p.next(); if ( r.done ) return { value: r.value, moments: i }; }

	},
	async frame( T, S, arrive, k ) { // inside the k-th callback of two frames; every callback reworks geometry that is drawn after it

		const value = [], hash = a => createHash( 'md5' ).update( new Uint8Array( a.buffer, a.byteOffset, a.byteLength ) ).digest( 'hex' );
		const gl = fakeGL( ( n, a ) => { value.push( n + ' ' + a.map( x => ArrayBuffer.isView( x ) ? hash( x ) : ( typeof x === 'object' && x !== null ? x.name || 'object' : String( x ) ) ).join() ); } );
		const renderer = new T.WebGLRenderer( { canvas: gl.canvas, context: gl } );
		renderer.shadowMap.enabled = true;
		const scene = new T.Scene(), camera = new T.PerspectiveCamera( 60, 1, 0.1, 100 ), light = new T.DirectionalLight();
		camera.position.z = 12; light.castShadow = true; light.position.set( 3, 5, 2 ); scene.add( light );
		const meshes = [], m = new T.Matrix4().makeRotationX( 0.2 ), w = new T.Vector3();
		let calls = 0, live = false;
		const work = i => {

			if ( live === false ) return;
			if ( calls ++ === k ) arrive();
			const next = meshes[ ( i + 1 ) % meshes.length ], g = next.geometry;
			g.applyMatrix4( m ); g.computeVertexNormals(); g.computeBoundingSphere();
			for ( const a of Object.values( g.attributes ) ) a.needsUpdate = true;
			if ( calls % 3 === 0 ) meshes[ ( i + 2 ) % meshes.length ].geometry = g.index !== null ? g.toNonIndexed() : ( calls % 2 ? new T.SphereGeometry( 1, 12 + calls, 9 ) : new T.ConeGeometry( 1, 2, 12 + calls ) );
			value.push( JSON.stringify( [ g.boundingSphere, new T.Box3().setFromObject( next, true ), next.getWorldPosition( w ) ] ) );

		};

		for ( let i = 0; i < 8; i ++ ) {

			const mesh = new T.Mesh( i % 2 ? new T.SphereGeometry( 1, 16, 12 ) : ( i % 4 ? odd( T, new T.PlaneGeometry( 2, 2, 12, 12 ) ) : new T.PlaneGeometry( 2, 2, 12, 12 ) ), new T.MeshLambertMaterial( { color: i * 1000 } ) );
			mesh.position.set( i - 4, i % 3, 0 ); mesh.castShadow = mesh.receiveShadow = true;
			mesh.onBeforeRender = mesh.onBeforeShadow = () => work( i );
			meshes.push( mesh ); scene.add( mesh );

		}

		renderer.render( scene, camera ); live = true;
		for ( let f = 0; f < 2; f ++ ) { for ( const o of meshes ) o.rotation.y += 0.1; renderer.render( scene, camera ); }
		return { value, moments: calls };

	}

};

const answer = m => new Promise( () => process.send( m, () => process.exit() ) ); // never resolves: the child must not go on into the parent's part

if ( process.argv[ 2 ] === '--case' ) {

	const name = process.argv[ 3 ], sweep = process.argv[ 4 ] !== undefined, k = Number( process.argv[ 4 ] );
	globalThis.__3RS = { off: sweep && k < 0 ? true : [], holdOrgans: sweep, alwaysWasm: sweep };
	const T = await import( src + 'Three.js' ), S = await import( src + 'wasm/slab.js' );
	if ( sweep === false ) await answer( { why: await CASES[ name ]( T, S ) } );
	const { geomStats } = await import( src + 'wasm/geom.js' ), solids = await import( src + 'wasm/solids.js' ), data = await import( src + 'wasm/data.js' );
	await organsHere( new URL( '../', src ).href );
	let before = 0;
	const work = () => geomStats.crossings + solids.coverage.handled + data.coverage.handled;
	const r = await CASES[ name ]( T, S, () => { before = work(); S.slab.arrive(); }, k );
	await answer( { hash: createHash( 'md5' ).update( JSON.stringify( r.value ) ).digest( 'hex' ), items: r.value.length, moments: r.moments, before, after: work() - before, data: data.coverage.handled } );

}

const one = ( ...args ) => new Promise( r => { let got = { why: 'crashed' }; fork( fileURLToPath( import.meta.url ), [ '--case', ...args.map( String ) ] ).on( 'message', m => { got = m; } ).on( 'exit', () => r( got ) ); } );
let cases = 0, failed = 0;
const check = ( name, why ) => { cases ++; if ( why ) { failed ++; console.log( name + ': ' + why ); } };

for ( const name of [ 'quiet', 'large', 'off', 'lost' ] ) check( name, ( await one( name ) ).why );
for ( const name of [ 'arrival', 'frame' ] ) {

	const stock = await one( name, - 1 );
	if ( stock.why || ! ( stock.moments > 10 ) ) { check( name, stock.why || 'the program does nothing' ); continue; }
	const ks = Array.from( { length: stock.moments }, ( _, k ) => k );
	for ( let i = 0; i < ks.length; i += 6 ) await Promise.all( ks.slice( i, i + 6 ).map( async k => {

		const r = await one( name, k );
		check( `${name}, arrival at ${k} of ${stock.moments}`, r.why || ( r.hash !== stock.hash ? 'differs from stock' : ( r.before > 0 ? 'the organ worked before it arrived' : ( r.after === 0 && k < stock.moments - 1 ? 'the kernel never ran' : ( k === 0 && r.data === 0 ? 'organ data never ran' : null ) ) ) ) );

	} ) );
	console.log( `${name}: ${stock.moments} moments, ${stock.items} records each` );

}

console.log( `fetched: ${cases} cases, ${failed} failed` );
process.exit( failed ? 1 : 0 );
