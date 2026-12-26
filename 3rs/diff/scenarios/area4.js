// User code on objects whose numbers an organ reads or writes directly (area 4 of the outside review, 2026-12-23): own
// setters among the animated properties, own getX on an attribute, patched prototypes, a frozen geometry, a path that
// counts its samplings, a loader called from inside a loader. Each case runs a small thing and records what came out
// and what the user's code saw, in order. Side B also checks that the ordinary form of each thing still takes the kernel.
import { stats as animStats } from '../../../src/wasm/anim.js';
import { coverage as rays, raycastConfig } from '../../../src/wasm/raycast.js';
import { coverage as every } from '../../../src/wasm/pickrays.js';
import { geomStats, coverage as geoms } from '../../../src/wasm/geom.js';
import { coverage as shapes3rs } from '../../../src/wasm/shape.js';
import { slab } from '../../../src/wasm/slab.js';

export const name = 'area4';

const patched = ( o, key, make, fn ) => { const d = Object.getOwnPropertyDescriptor( o, key ); o[ key ] = make( o[ key ] ); try { fn(); } finally { if ( d ) Object.defineProperty( o, key, d ); else delete o[ key ]; } };
const plus = n => f => function ( i ) { return f.call( this, i ) + n; };

// ---- f01: a mixer that moves `a` in the kernel, and something of `b` through PropertyBinding
function animate( { THREE, rng, record, side }, label, prepare, path, size, opt = {} ) {

	const root = new THREE.Group(), a = new THREE.Mesh( new THREE.BoxGeometry(), new THREE.MeshBasicMaterial() ), b = new THREE.Mesh( new THREE.BoxGeometry(), new THREE.MeshStandardMaterial() );
	a.name = 'a'; b.name = 'b'; root.add( a, b );
	const log = [], see = x => log.push( a.position.x, a.position.y, a.quaternion.x, ...( Array.isArray( x ) ? x : [ x ] ) );
	prepare( b, a, see );
	const v = n => Array.from( { length: n }, () => rng() * 0.8 + 0.1 ), T = [ 0, 0.5, 1 ];
	const user = path === null ? [] : [ new ( opt.Track || THREE.NumberKeyframeTrack )( path, T, opt.values || v( 3 * size ) ) ];
	const moves = [ new THREE.VectorKeyframeTrack( 'a.position', T, v( 9 ) ), new THREE.QuaternionKeyframeTrack( 'a.quaternion', T, [ 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0 ] ) ];
	const mixer = new THREE.AnimationMixer( root );
	const before = animStats.mixerConflicts;
	mixer.clipAction( new THREE.AnimationClip( 'c', - 1, opt.last ? [ ...moves, ...user ] : [ ...user, ...moves ] ) ).play();
	for ( let f = 0; f < 4; f ++ ) { mixer.update( 0.17 ); record( label, [ ...a.position, ...a.quaternion, ...a.rotation.toArray().slice( 0, 3 ), ...b.position, ...b.quaternion, b.rotation.x, b.material.opacity, ...b.material.color ] ); }
	record( label + ' saw', log );
	if ( opt.plain && side === 'B' && animStats.mixerConflicts !== before ) throw new Error( `area4: ${label} left the kernel path` );

}

const accessor = ( o, key, see, back ) => { let v = o[ key ]; Object.defineProperty( o, key, { get: () => v, set: x => { v = x; see( x ); if ( back ) back( x ); }, configurable: true, enumerable: true } ); };

function animation( env ) {

	const { THREE } = env, run = ( ...x ) => animate( env, ...x );
	run( 'setter of its own', ( b, a, see ) => { b.heat = 0; accessor( b, 'heat', see ); }, 'b.heat', 1 );
	run( 'setter that moves the other object', ( b, a, see ) => { b.heat = 0; accessor( b, 'heat', see, () => { a.position.x = 99; } ); }, 'b.heat', 1 );
	run( 'the same, after it in the clip', ( b, a, see ) => { b.heat = 0; accessor( b, 'heat', see, () => { a.position.x = 99; } ); }, 'b.heat', 1, { last: true } );
	run( 'setter on material.opacity', ( b, a, see ) => accessor( b.material, 'opacity', see ), 'b.material.opacity', 1 );
	run( 'needsUpdate of a material', ( b, a, see ) => accessor( b.material, 'needsUpdate', see ), 'b.material.opacity', 1 );
	run( 'needsUpdate of a material class', ( b, a, see ) => { b.material = new ( class extends THREE.MeshStandardMaterial { set needsUpdate( v ) { see( 7 ); } } )(); }, 'b.material.opacity', 1 );
	run( 'matrixWorldNeedsUpdate of an object', ( b, a, see ) => { b.heat = 0; accessor( b, 'matrixWorldNeedsUpdate', see ); }, 'b.heat', 1 );
	run( 'setter on visible', ( b, a, see ) => accessor( b, 'visible', see ), 'b.visible', 1, { Track: THREE.BooleanKeyframeTrack, values: [ true, false, true ] } );
	run( 'component setter of a colour', ( b, a, see ) => accessor( b.material.color, 'g', see ), 'b.material.color', 3, { Track: THREE.ColorKeyframeTrack } );
	run( 'fromArray of a colour', ( b, a, see ) => { const c = b.material.color, f = c.fromArray; c.fromArray = function ( v, o ) { see( v[ o ] ); return f.call( this, v, o ); }; }, 'b.material.color', 3, { Track: THREE.ColorKeyframeTrack } );
	run( 'fromArray of a colour class', ( b, a, see ) => { b.material.color = new ( class extends THREE.Color { fromArray( v, o ) { see( v[ o ] ); return super.fromArray( v, o ); } } )(); }, 'b.material.color', 3, { Track: THREE.ColorKeyframeTrack } );
	run( 'fromArray of a vector', ( b, a, see ) => { const p = b.offset = new THREE.Vector3(), f = p.fromArray; p.fromArray = function ( v, o ) { see( v[ o ] ); return f.call( this, v, o ); }; }, 'b.offset', 3 );
	run( 'fromArray of a position', ( b, a, see ) => { const p = b.position, f = p.fromArray; p.fromArray = function ( v, o ) { see( v[ o ] ); return f.call( this, v, o ); }; }, 'b.position', 3 );
	run( 'setter on an element', ( b, a, see ) => { b.dial = { x: 0 }; accessor( b.dial, 'x', see ); }, 'b.dial[x]', 1 );
	run( 'setter on position.x', ( b, a, see ) => { const p = b.position; Object.defineProperty( p, 'x', { get: () => 3, set: x => see( x ), configurable: true } ); }, 'b.position[x]', 1 );
	run( 'rotation._onChange', ( b, a, see ) => b.rotation._onChange( () => see( b.rotation.x ) ), 'b.rotation[x]', 1 );
	run( 'quaternion._onChange', ( b, a, see ) => b.quaternion._onChange( () => see( b.quaternion.x ) ), 'b.quaternion', 4, { Track: THREE.QuaternionKeyframeTrack } );
	run( 'an Euler of the user', ( b, a, see ) => { b.aim = new THREE.Euler(); b.aim._onChange( () => see( b.aim.x ) ); }, 'b.aim[x]', 1 );

	// and what must stay in the kernel
	run( 'plain: nothing else', () => {}, null, 0, { plain: true } );
	run( 'plain: opacity', () => {}, 'b.material.opacity', 1, { plain: true } );
	run( 'plain: colour', () => {}, 'b.material.color', 3, { Track: THREE.ColorKeyframeTrack, plain: true } );
	run( 'plain: visible', () => {}, 'b.visible', 1, { Track: THREE.BooleanKeyframeTrack, values: [ true, false, true ], plain: true } );
	run( 'plain: rotation[x]', () => {}, 'b.rotation[x]', 1, { plain: true } );
	run( 'plain: a number of the user', b => { b.heat = 0; }, 'b.heat', 1, { plain: true } );
	run( 'plain: a vector of the user', b => { b.offset = new THREE.Vector3(); }, 'b.offset', 3, { plain: true } );
	run( 'plain: morph targets', b => { b.geometry.morphAttributes.position = [ b.geometry.attributes.position.clone() ]; b.updateMorphTargets(); }, 'b.morphTargetInfluences', 1, { plain: true } );
	run( 'plain: one morph target', b => { b.geometry.morphAttributes.position = [ b.geometry.attributes.position.clone() ]; b.updateMorphTargets(); }, 'b.morphTargetInfluences[0]', 1, { plain: true } );

}

// ---- f03, f04, f07 and the raycast half of f06
// Twice: with the BVH from the first ray (buildAfter 0), then as a user has it, the first rays testing every triangle.
function raycasts( env, buildAfter ) {

	const { THREE, side } = env, how = buildAfter === 0 ? ', BVH' : '', record = ( label, x ) => env.record( label + how, x );
	const answered = () => buildAfter === 0 ? rays.handled : rays.handled + every.handled;

	const ray = new THREE.Raycaster( new THREE.Vector3( 0.21, 0.17, 5 ), new THREE.Vector3( 0, 0, - 1 ) );
	const far = 7; // user accessors move the mesh by this much; the ray follows
	const mesh = ( { interleaved = false, indexed = true, n = 5 } = {} ) => {

		let g = new THREE.PlaneGeometry( 1, 1, n, n );
		if ( ! indexed ) g = g.toNonIndexed();
		if ( interleaved ) {

			const p = g.attributes.position, a = new Float32Array( p.count * 7 );
			for ( let i = 0; i < p.count; i ++ ) { a.set( [ p.getX( i ), p.getY( i ), p.getZ( i ) ], i * 7 ); a.set( [ p.getX( i ) + far, p.getY( i ), 1 ], i * 7 + 3 ); }
			g.setAttribute( 'position', new THREE.InterleavedBufferAttribute( new THREE.InterleavedBuffer( a, 7 ), 3, 0 ) );

		}

		g.boundingSphere = new THREE.Sphere( new THREE.Vector3(), 100 );
		return new THREE.Mesh( g, new THREE.MeshBasicMaterial( { side: THREE.DoubleSide } ) );

	};

	const cast = ( label, m ) => {

		for ( const [ x, y, dx ] of [ [ 0, 0, 0 ], [ far, 0, 0 ], [ 0, far, 0 ], [ - 6, 0, 6 ] ] ) { // (the last meets the mesh only where z is 7 lower)

			ray.ray.origin.set( 0.21 + x, 0.17 + y, 5 ); ray.ray.direction.set( dx, 0, - 12 ).normalize();
			let out;
			try { out = ray.intersectObject( m ).flatMap( h => [ h.faceIndex, h.distance, ...h.point, ...h.face.normal ] ); } catch ( e ) { out = String( e ); }
			record( label, out );

		}

	};

	const kernel = ( label, m, want ) => { const n = answered(); cast( label, m ); if ( side === 'B' && ( answered() > n ) !== want ) throw new Error( `area4: ${label}${how}: kernel ${want ? 'not used' : 'used'}` ); };

	for ( const interleaved of [ false, true ] ) for ( const indexed of [ true, false ] ) {

		const what = `${interleaved ? 'interleaved' : 'plain'}${indexed ? ' indexed' : ''}`;
		kernel( `${what}`, mesh( { interleaved, indexed } ), true );

		for ( const k of [ 'getX', 'getY', 'getZ' ] ) {

			const by = plus( k === 'getZ' ? - far : far );
			const m = mesh( { interleaved, indexed } ), p = m.geometry.attributes.position;
			p[ k ] = by( p[ k ] );
			cast( `${what}: own ${k}`, m );
			const l = mesh( { interleaved, indexed } ), q = l.geometry.attributes.position;
			kernel( `${what}: before ${k}`, l, true );
			q[ k ] = by( q[ k ] );
			cast( `${what}: ${k} later`, l );
			delete q[ k ];
			kernel( `${what}: ${k} gone`, l, true );

		}

		if ( indexed ) { const m = mesh( { interleaved } ); cast( `${what}: before index.getX`, m ); m.geometry.index.getX = i => [ 5, 30, 35 ][ i % 3 ]; cast( `${what}: index.getX`, m ); }

		const proto = interleaved ? THREE.InterleavedBufferAttribute.prototype : THREE.BufferAttribute.prototype;
		patched( proto, 'getX', plus( far ), () => cast( `${what}: prototype getX`, mesh( { interleaved, indexed } ) ) );
		patched( proto, 'getX', plus( far ), () => { const m = mesh( { interleaved: false, indexed } ); cast( `${what}: prototype getX, other kind`, m ); } );

	}

	class Shifted extends THREE.BufferAttribute { getX( i ) { return super.getX( i ) + far; } }
	const s = mesh(); s.geometry.setAttribute( 'position', new Shifted( s.geometry.attributes.position.array, 3 ) );
	cast( 'attribute class with getX', s );

	patched( THREE.Mesh.prototype, 'getVertexPosition', f => function ( i, t ) { f.call( this, i, t ); t.x += far; return t; }, () => cast( 'Mesh.prototype.getVertexPosition', mesh() ) );
	patched( THREE.Mesh.prototype, 'getVertexAttribute', f => function ( name, i, t ) { f.call( this, name, i, t ); t.x += far; return t; }, () => cast( 'Mesh.prototype.getVertexAttribute', mesh() ) );

	// the layout of an interleaved attribute, changed between rays
	const l = mesh( { interleaved: true } ), p = l.geometry.attributes.position;
	cast( 'offset 0', l ); p.offset = 3; cast( 'offset 3', l ); p.offset = 0; cast( 'offset 0 again', l );
	p.data.stride = 14; p.data.count >>= 1; l.geometry.setIndex( null ); cast( 'stride 14', l ); p.data.stride = 7; cast( 'stride 7', l );
	const t = mesh( { indexed: false } ); cast( 'itemSize 3', t ); t.geometry.attributes.position.itemSize = 4; cast( 'itemSize 4', t );

	// a frozen geometry; one frozen after its first ray
	for ( const lock of [ 'freeze', 'seal', 'preventExtensions' ] ) {

		const m = mesh(); Object[ lock ]( m.geometry ); cast( lock, m );
		const k = mesh(); cast( 'before ' + lock, k ); Object[ lock ]( k.geometry ); cast( lock + ' later', k ); k.geometry.attributes.position.array[ 0 ] += 0.1; k.geometry.attributes.position.version ++; cast( lock + ', edited', k );
		cast( lock + ', a new mesh', new THREE.Mesh( m.geometry, m.material ) );

	}

}

function rayRounds( env ) {

	const was = raycastConfig( { buildAfter: 0 } );
	try { raycasts( env, 0 ); } finally { raycastConfig( { buildAfter: was.buildAfter } ); }
	raycasts( env, was.buildAfter );

}

// ---- f06: prototypes patched after three has loaded
function prototypes( { THREE, record, side } ) {

	const make = () => { const g = new THREE.SphereGeometry( 1, 24, 16 ); return g; };
	const all = label => {

		const g = make(); g.computeBoundingBox(); g.computeBoundingSphere(); record( label + ' bounds', [ ...g.boundingBox.min, ...g.boundingBox.max, ...g.boundingSphere.center, g.boundingSphere.radius ] );
		g.computeVertexNormals(); record( label + ' normals', g.attributes.normal.array );
		g.applyMatrix4( new THREE.Matrix4().makeRotationX( 0.3 ) ); record( label + ' applied', g.attributes.position.array );
		g.computeTangents(); record( label + ' tangents', g.attributes.tangent.array );

	};

	const n = geomStats.crossings; all( 'nothing patched' );
	if ( side === 'B' && geomStats.crossings === n ) throw new Error( 'area4: geometry left the kernel path' );
	const P = THREE.BufferAttribute.prototype;
	for ( const k of [ 'getX', 'getY', 'getZ' ] ) patched( P, k, plus( 0.25 ), () => all( 'BufferAttribute.' + k ) );
	patched( P, 'setXYZ', f => function ( i, x, y, z ) { return f.call( this, i, x + 1, y, z ); }, () => all( 'BufferAttribute.setXYZ' ) );
	patched( P, 'setXYZW', f => function ( i, x, y, z, w ) { return f.call( this, i, x, y, z, - w ); }, () => all( 'BufferAttribute.setXYZW' ) );
	patched( P, 'setXY', f => function ( i, x, y ) { return f.call( this, i, x + 1, y ); }, () => { const g = make(); g.attributes.uv.applyMatrix3( new THREE.Matrix3().makeRotation( 0.4 ) ); record( 'BufferAttribute.setXY', g.attributes.uv.array ); } );
	let calls = 0;
	patched( THREE.BufferGeometry.prototype, 'normalizeNormals', f => function () { calls ++; return f.call( this ); }, () => all( 'normalizeNormals' ) );
	record( 'normalizeNormals calls', calls );

	const bones = [ new THREE.Bone(), new THREE.Bone() ]; bones[ 0 ].add( bones[ 1 ] ); bones[ 1 ].position.y = 1;
	const g = make(), c = g.attributes.position.count;
	g.setAttribute( 'skinIndex', new THREE.Uint16BufferAttribute( new Uint16Array( c * 4 ).map( ( _, i ) => i % 4 < 2 ? i % 2 : 0 ), 4 ) );
	g.setAttribute( 'skinWeight', new THREE.Float32BufferAttribute( new Float32Array( c * 4 ).map( ( _, i ) => i % 4 < 2 ? 0.5 : 0 ), 4 ) );
	const skin = new THREE.SkinnedMesh( g, new THREE.MeshBasicMaterial() ); skin.add( bones[ 0 ] ); skin.updateMatrixWorld( true ); skin.bind( new THREE.Skeleton( bones ) );
	const bounds = label => { skin.computeBoundingBox(); skin.computeBoundingSphere(); record( label, [ ...skin.boundingBox.min, ...skin.boundingBox.max, skin.boundingSphere.radius ] ); };
	const skinned = animStats.skinningWasm; bounds( 'skinned' );
	if ( side === 'B' && animStats.skinningWasm === skinned ) throw new Error( 'area4: skinned bounds left the kernel path' );
	const push = f => function ( i, t ) { f.call( this, i, t ); t.x *= 2; return t; };
	patched( THREE.SkinnedMesh.prototype, 'getVertexPosition', push, () => bounds( 'SkinnedMesh.getVertexPosition' ) );
	patched( THREE.SkinnedMesh.prototype, 'applyBoneTransform', push, () => bounds( 'SkinnedMesh.applyBoneTransform' ) );
	const own = g.attributes.position; own.getX = plus( 3 )( own.getX ); bounds( 'skinned, own getX' ); delete own.getX;

}

// ---- f05: an extrusion path that is the user's, sampled as often as stock samples it
function paths( { THREE, record } ) {

	const shape = r => { const s = new THREE.Shape(); s.moveTo( 0, 0 ); s.lineTo( r, 0 ); s.lineTo( r, 1 ); s.quadraticCurveTo( 0, 1.5, 0, 0 ); return s; };
	const lines = () => new THREE.LineCurve3( new THREE.Vector3(), new THREE.Vector3( 0.3, 0, 2 ) );
	const curve = () => new THREE.CatmullRomCurve3( [ new THREE.Vector3(), new THREE.Vector3( 0.4, 0, 1 ), new THREE.Vector3( 0, 0.3, 2 ) ] );
	const run = ( label, path, shapes, calls ) => {

		const g = new THREE.ExtrudeGeometry( shapes, { extrudePath: path, steps: 5, curveSegments: 4 } );
		record( label, g.attributes.position.array ); record( label + ' groups', g.groups.flatMap( x => [ x.start, x.count, x.materialIndex ] ) );
		if ( calls ) record( label + ' calls', calls.n );

	};

	for ( const make of [ lines, curve ] ) for ( const n of [ 1, 2, 3 ] ) {

		const shapes = () => Array.from( { length: n }, ( _, i ) => shape( 1 + i ) ), id = `${make.name} x${n}`;
		run( id, make(), shapes() );

		for ( const k of [ 'getSpacedPoints', 'computeFrenetFrames', 'getPoint', 'getPointAt', 'getTangent', 'getTangentAt', 'getLengths', 'getUtoTmapping' ] ) {

			const calls = { n: 0 }, path = make(), f = path[ k ];
			path[ k ] = function ( ...a ) { // each call gives something else, and moves what the next one sees
				calls.n ++; const r = f.apply( this, a );
				const v = Array.isArray( r ) ? r[ r.length - 1 ] : r.normals ? r.normals[ 1 ] : r;
				if ( v !== null && typeof v === 'object' ) v.x += calls.n * 0.01;
				return r;

			};

			run( `${id} ${k}`, path, shapes(), calls );

		}

		const calls = { n: 0 }, path = make(), odd = shapes(), f = path.getSpacedPoints, e = odd[ n - 1 ].extractPoints; // the shape sends it to stock
		path.getSpacedPoints = function ( d ) { calls.n ++; const r = f.call( this, d ); r[ 0 ].x += calls.n; return r; };
		odd[ n - 1 ].extractPoints = function ( d ) { return e.call( this, d ); };
		run( id + ', a shape of the user', path, odd, calls );

	}

}

// ---- f08: OBJLoader.parse called from inside OBJLoader.parse
const top = new URL( '../../../', import.meta.url ).href;
let OBJLoader = null, parseStats = null;

async function loaders() {

	if ( OBJLoader !== null ) return;

	if ( typeof document === 'undefined' ) { // Node: 'three' is this tree's source

		( await import( 'node:module' ) ).registerHooks( { resolve: ( id, ctx, next ) => id === 'three' ? { url: top + 'src/Three.Core.js', shortCircuit: true } : next( id, ctx ) } );
		OBJLoader = ( await import( top + 'examples/jsm/loaders/OBJLoader.js' ) ).OBJLoader;

	} else { // the gate's page has no import map

		const src = await ( await fetch( top + 'examples/jsm/loaders/OBJLoader.js' ) ).text();
		const code = src.replace( /from 'three';/, `from '${top}src/Three.js';` ).replace( /from '\.\.\/wasm\/parse\.js';/, `from '${top}examples/jsm/wasm/parse.js';` );
		const url = URL.createObjectURL( new Blob( [ code ], { type: 'text/javascript' } ) );
		OBJLoader = ( await import( url ) ).OBJLoader;
		URL.revokeObjectURL( url );

	}

	parseStats = ( await import( top + 'examples/jsm/wasm/parse.js' ) ).parseStats;

}

function nested( { record, side } ) {

	const pad = '#' + 'x'.repeat( 100000 ) + '\n'; // past the size under which a first file stays in JS
	const file = ( x, n, extra = '' ) => { let s = pad + extra; for ( let i = 0; i < n; i ++ ) s += `v ${x + i} 0 0\nv ${x + i + 1} 0 0\nv ${x + i} 1 0\nf ${3 * i + 1} ${3 * i + 2} ${3 * i + 3}\n`; return s; };
	const show = ( label, group ) => record( label, group.children.flatMap( c => [ ...c.geometry.attributes.position.array ] ) );

	const files = parseStats.files; show( 'one file', new OBJLoader().parse( file( 0, 5 ) ) );
	if ( side === 'B' && parseStats.files === files ) throw new Error( 'area4: OBJ left the kernel path' );

	for ( const [ what, extra ] of [ [ 'usemap', 'usemap one\nusemap two\n' ], [ 'unexpected line', 'hello\nworld\n' ] ] ) for ( const n of [ 1, 40, 4000 ] ) {

		const warn = console.warn, inner = [];
		console.warn = () => { inner.push( new OBJLoader().parse( file( 50, n ) ) ); };
		let outer;
		try { outer = new OBJLoader().parse( file( 0, 30, extra ) ); } finally { console.warn = warn; }
		show( `${what} ${n} outer`, outer ); for ( const g of inner ) show( `${what} ${n} inner`, g );

		// a warning that throws leaves the parser usable
		console.warn = () => { throw new Error( 'no' ); };
		let error = 'none';
		try { new OBJLoader().parse( file( 0, 30, extra ) ); } catch ( e ) { error = e.message; } finally { console.warn = warn; }
		record( 'thrown', error );
		const before = parseStats.files; show( 'after it', new OBJLoader().parse( file( 9, 3 ) ) );
		if ( side === 'B' && parseStats.files === before ) throw new Error( 'area4: OBJ stayed in JS after an error' );

	}

}

// ---- second reading: user code that builds, throws or adds in the middle of an operation

const grow = () => { if ( slab.memory !== null ) slab.free( slab.malloc( slab.memory.buffer.byteLength >> 1 ) ); };
const took = ( cov, side, label, fn ) => { const n = cov.handled; fn(); if ( side === 'B' && cov.handled === n ) throw new Error( `area4: ${label} left the kernel path` ); };

function sorting( { THREE, record } ) {

	for ( const [ what, at, act ] of [
		[ 'adds', 0, ( b, add ) => add( 0.5 ) ], [ 'adds later', 2, ( b, add ) => add( 0.5 ) ], [ 'adds twice', 0, ( b, add ) => { add( 0.5 ); add( 1.5 ); } ],
		[ 'more room', 0, ( b, add ) => { b.setInstanceCount( 20 ); add( 0.5 ); } ], [ 'deletes', 0, b => b.deleteInstance( 0 ) ], [ 'nothing', 0, () => {} ]
	] ) {

		const b = new THREE.BatchedMesh( 10, 1000, 1000, new THREE.MeshBasicMaterial() ), g = b.addGeometry( new THREE.BoxGeometry() );
		const add = x => b.setMatrixAt( b.addInstance( g ), new THREE.Matrix4().makeTranslation( x, 0, x ) );
		add( - 2 ); add( 2 );
		let frame = 0;
		b.setCustomSort( list => { if ( frame === at ) act( b, add ); list.sort( ( p, q ) => p.z - q.z ); } );
		const cam = new THREE.PerspectiveCamera( 60, 1.6, 0.1, 100 ); cam.position.z = 10; cam.updateMatrixWorld(); b.updateMatrixWorld();

		for ( ; frame < 5; frame ++ ) {

			b.onBeforeRender( {}, null, cam, b.geometry, b.material );
			const n = b._multiDrawCount;
			record( `sort ${what}`, [ n, ...b._multiDrawStarts.slice( 0, n ), ...b._multiDrawCounts.slice( 0, n ), ...b._indirectTexture.image.data.slice( 0, n ) ] );

		}

	}

}

function throwing( { THREE, record } ) {

	for ( const where of [ 'evaluate', 'setter', 'loop' ] ) {

		const one = new THREE.Object3D(), two = new THREE.Object3D(), T = [ 0, 1 ];
		one.name = 'one'; let v = 0, armed = false; const boom = () => { if ( armed ) { armed = false; throw new Error( 'boom' ); } };
		Object.defineProperty( one, 'heat', { get: () => v, set: x => { if ( where === 'setter' ) boom(); v = x; } } );
		const user = where === 'evaluate' ? new THREE.BooleanKeyframeTrack( '.visible', T, [ true, false ] ) : new THREE.NumberKeyframeTrack( '.heat', T, [ 0, 5 ] ); // (a number would make the kernel catch up before it)
		if ( where === 'evaluate' ) { const make = user.createInterpolant; user.createInterpolant = function ( r ) { const ip = make.call( this, r ), e = ip.evaluate; ip.evaluate = function ( t ) { boom(); return e.call( this, t ); }; return ip; }; }
		const move = to => new THREE.VectorKeyframeTrack( '.position', T, [ 0, 0, 0, to, 1, 2 ] );
		const a = new THREE.AnimationMixer( one ), b = new THREE.AnimationMixer( two );
		if ( where === 'loop' ) a.addEventListener( 'loop', boom );
		const first = a.clipAction( new THREE.AnimationClip( 'a', 1, [ move( 10 ) ] ) ).play(), second = a.clipAction( new THREE.AnimationClip( 'b', 1, [ user ] ) ).play();
		b.clipAction( new THREE.AnimationClip( 'c', 1, [ move( 20 ) ] ) ).play();
		a.update( 0.25 ); b.update( 0.25 );
		const weights = () => a._bindings.flatMap( m => [ m.cumulativeWeight, m.cumulativeWeightAdditive ] );
		armed = true;
		let error = 'none'; try { a.update( where === 'loop' ? 0.9 : 0.25 ); } catch ( e ) { error = e.message; }
		record( `${where} throws`, error ); record( `${where} weights`, weights() ); record( `${where} place`, [ ...one.position, v, one.visible ? 1 : 0 ] );
		for ( const m of a._bindings ) m.cumulativeWeight = 0;
		b.update( 0.1 ); record( `${where} weights after another mixer`, [ ...weights(), ...two.position ] );
		first.stop(); first.play(); second.setEffectiveWeight( 0.5 );
		for ( let f = 0; f < 3; f ++ ) { a.update( 0.1 ); b.update( 0.1 ); record( `${where} afterwards`, [ ...weights(), ...one.position, v, ...two.position ] ); }

	}

}

function reentry( { THREE, record, side } ) {

	const poly = ( n, r ) => Array.from( { length: n }, ( _, i ) => new THREE.Vector2( r * Math.cos( i / n * 6.283 ), r * Math.sin( i / n * 6.283 ) ) );
	const show = ( label, g ) => { for ( const k in g.attributes ) record( `${label} ${k}`, g.attributes[ k ].array ); if ( g.index ) record( `${label} index`, g.index.array ); };
	const curve = () => new THREE.CatmullRomCurve3( [ new THREE.Vector3(), new THREE.Vector3( 1, 2, 0 ), new THREE.Vector3( 2, 0, 1 ), new THREE.Vector3( 3, 1, 1 ) ] );
	const inner = {
		shape: () => show( 'inner shape', new THREE.ShapeGeometry( new THREE.Shape( poly( 16, 5 ) ) ) ),
		two: () => show( 'inner two shapes', new THREE.ShapeGeometry( [ new THREE.Shape( poly( 40, 5 ) ), new THREE.Shape( poly( 30, 2 ) ) ] ) ),
		faces: () => record( 'inner faces', THREE.ShapeUtils.triangulateShape( poly( 400, 5 ), [] ).flat() ),
		extrude: () => show( 'inner extrude', new THREE.ExtrudeGeometry( new THREE.Shape( poly( 18, 5 ) ), { steps: 2 } ) ),
		tube: () => show( 'inner tube', new THREE.TubeGeometry( curve(), 20, 1, 6 ) ),
		grow
	};
	const hook = ( o, key, fn ) => { let v = o[ key ], on = true; Object.defineProperty( o, key, { get: () => { if ( on ) { on = false; fn(); } return v; }, set: x => { v = x; }, configurable: true } ); };
	const outer = {
		shape: fn => { const s = new THREE.Shape( poly( 20, 10 ) ); hook( s.curves[ 5 ], 'v1', fn ); return () => show( 'shape', new THREE.ShapeGeometry( s ) ); },
		'shape, point': fn => { const s = new THREE.Shape( poly( 20, 10 ) ); hook( s.curves[ 3 ].v2, 'x', fn ); return () => show( 'shape, point', new THREE.ShapeGeometry( s ) ); },
		faces: fn => { const p = poly( 16, 10 ); hook( p[ 3 ], 'x', fn ); return () => record( 'faces', THREE.ShapeUtils.triangulateShape( p, [] ).flat() ); },
		extrude: fn => { const s = new THREE.Shape( poly( 20, 10 ) ); hook( s.curves[ 7 ].v1, 'y', fn ); return () => show( 'extrude', new THREE.ExtrudeGeometry( s, { extrudePath: curve(), steps: 9 } ) ); },
		tube: fn => { const c = curve(); hook( c.points[ 1 ], 'y', fn ); return () => show( 'tube', new THREE.TubeGeometry( c, 30, 1, 5 ) ); },
		'tube, lengths': fn => { const c = curve(); hook( c, 'cacheArcLengths', fn ); return () => show( 'tube, lengths', new THREE.TubeGeometry( c, 30, 1, 5 ) ); }
	};
	for ( const o in outer ) for ( const i in inner ) outer[ o ]( inner[ i ] )();

	for ( const o in outer ) { const go = outer[ o ]( () => {} ); took( shapes3rs, side, o, go ); }
	const thrower = outer.shape( () => { throw new Error( 'no' ); } ); let error = 'none'; try { thrower(); } catch ( e ) { error = e.message; }
	record( 'shape, a getter throws', error ); took( shapes3rs, side, 'shape after a throw', outer.shape( () => {} ) );

	// an arc-length table of the user's that does not start at 0
	for ( const table of [ [ 1, 2, 3 ], [ 0, 2, 3 ] ] ) { const c = curve(); c.arcLengthDivisions = 2; c.cacheArcLengths = table; let r; try { r = c.getSpacedPoints( 16 ).flatMap( p => [ ...p ] ); } catch ( e ) { r = e.name; } record( 'arc lengths', r ); }

	// ShapeUtils patched
	for ( const k of [ 'triangulateShape', 'isClockWise' ] ) { let n = 0; patched( THREE.ShapeUtils, k, f => function ( ...a ) { n ++; return f.apply( this, a ); }, () => { new THREE.ShapeGeometry( new THREE.Shape( poly( 20, 1 ) ) ); new THREE.ExtrudeGeometry( new THREE.Shape( poly( 20, 1 ) ), { depth: 1 } ); } ); record( `ShapeUtils.${k} calls`, n ); }

	// the same for the geometry kernels
	const sphere = () => new THREE.SphereGeometry( 1, 20, 14 );
	const busy = { bounds: () => { const g = new THREE.SphereGeometry( 3, 22, 14 ); g.computeBoundingBox(); /* (nothing that applies a matrix: stock's own shared vector would not survive it) */ return [ ...g.boundingBox.min ]; }, normals: () => { const g = sphere(); g.computeVertexNormals(); return g.attributes.normal.array; }, grow: () => { grow(); return 0; } };

	for ( const i in busy ) {

		let on = true; const fire = () => { if ( on ) { on = false; record( 'inner ' + i, busy[ i ]() ); } };
		const m = new THREE.Matrix4().makeTranslation( 10, 20, 30 ), e = m.elements.slice();
		m.elements = new Proxy( e, { get: ( t, k ) => { if ( k === '5' ) fire(); return t[ k ]; } } );
		let g = sphere(); took( geoms, side, 'applyMatrix4', () => g.attributes.position.applyMatrix4( m ) ); record( `matrix elements, ${i}`, g.attributes.position.array );

		g = sphere(); { const a = g.index.array; let left = i === 'grow' ? 1 : 1e9, inside = false; Object.defineProperty( g.index, 'array', { get: () => { if ( ! inside && left -- > 0 ) { inside = true; busy[ i ](); inside = false; } return a; } } ); }
		took( geoms, side, 'computeVertexNormals', () => g.computeVertexNormals() ); record( `index.array getter, ${i}`, g.attributes.normal.array );

		on = true; g = sphere(); g.boundingBox = new THREE.Box3(); hook( g.boundingBox.min, 'x', () => {} );
		{ let x = 0; Object.defineProperty( g.boundingBox.max, 'x', { get: () => x, set: v => { if ( v > 0 ) fire(); x = v; }, configurable: true } ); }
		g.computeBoundingBox(); record( `box setter, ${i}`, [ ...g.boundingBox.min, ...g.boundingBox.max ] );

		on = true; g = sphere(); g.boundingSphere = new THREE.Sphere(); g.translate( 1, 2, 3 );
		{ let x = 0; Object.defineProperty( g.boundingSphere.center, 'x', { get: () => x, set: v => { if ( v > 0.9 ) fire(); x = v; }, configurable: true } ); }
		g.computeBoundingSphere(); record( `sphere setter, ${i}`, [ ...g.boundingSphere.center, g.boundingSphere.radius ] );

		on = true; g = sphere(); g.clearGroups(); const n = g.index.count; g.addGroup( 0, n / 2 - n / 2 % 3 ); g.addGroup( n / 2 - n / 2 % 3, 30 );
		{ let reads = 0; const c = g.groups[ 1 ].count; Object.defineProperty( g.groups[ 1 ], 'count', { get: () => { reads ++; fire(); return c; } } ); }
		took( geoms, side, 'computeTangents', () => g.computeTangents() ); record( `group getter, ${i}`, g.attributes.tangent.array );

	}

}

function small( { THREE, record, side } ) {

	// patched math under picking
	const ray = () => new THREE.Raycaster( new THREE.Vector3( 0.1, 0.05, 5 ), new THREE.Vector3( 0, 0, - 1 ) );
	const im = new THREE.InstancedMesh( sphereOf( THREE ), new THREE.MeshBasicMaterial(), 30 );
	for ( let i = 0; i < 30; i ++ ) im.setMatrixAt( i, new THREE.Matrix4().makeTranslation( i * 3, 0, 0 ) );
	const bm = new THREE.BatchedMesh( 30, 1000, 3000, new THREE.MeshBasicMaterial() ), id = bm.addGeometry( sphereOf( THREE ) );
	for ( let i = 0; i < 30; i ++ ) bm.setMatrixAt( bm.addInstance( id ), new THREE.Matrix4().makeTranslation( i * 3, 0, 0 ) );
	const mesh = new THREE.Mesh( sphereOf( THREE ), new THREE.MeshBasicMaterial() );
	for ( const o of [ im, bm, mesh ] ) o.updateMatrixWorld();
	const hits = ( label, o ) => record( label, ray().intersectObject( o ).flatMap( h => [ h.distance, h.faceIndex, h.instanceId, h.batchId ] ) );

	const was = raycastConfig( { buildAfter: 0 } ); // the mesh has its BVH from here on
	try { hits( 'with a BVH', mesh ); } finally { raycastConfig( { buildAfter: was.buildAfter } ); }

	for ( const [ proto, k ] of [ [ THREE.Ray.prototype, 'intersectTriangle' ], [ THREE.Ray.prototype, 'intersectSphere' ], [ THREE.Vector3.prototype, 'fromBufferAttribute' ] ] ) for ( const o of [ im, bm, mesh ] ) {

		let n = 0;
		patched( proto, k, f => function ( ...a ) { n ++; return f.apply( this, a ); }, () => hits( `${k} patched, ${o.type}`, o ) );
		record( `${k} calls, ${o.type}`, n );

	}

	// positions transferred to a worker, before the first ray and after it
	for ( const later of [ false, true ] ) for ( const what of [ 'position', 'index' ] ) {

		const m = new THREE.Mesh( sphereOf( THREE ), new THREE.MeshBasicMaterial( { side: THREE.DoubleSide } ) ), a = what === 'index' ? m.geometry.index : m.geometry.attributes.position;
		m.geometry.computeBoundingSphere(); if ( later ) hits( 'before the transfer', m );
		structuredClone( a.array.buffer, { transfer: [ a.array.buffer ] } );
		let r; try { r = ray().intersectObject( m ).length; } catch ( e ) { r = e.name; }
		record( `${what} transferred`, r );

	}

	// a disposed skeleton keeps no bone, and works again
	const bones = [ new THREE.Bone(), new THREE.Bone() ], skeleton = new THREE.Skeleton( bones ); bones[ 0 ].position.x = 2; bones[ 0 ].updateMatrixWorld();
	skeleton.update(); record( 'skeleton', skeleton.boneMatrices ); skeleton.dispose();
	if ( side === 'B' ) { const key = Object.getOwnPropertySymbols( skeleton ).find( k => k.description === '3rs_skel' ); if ( skeleton[ key ].bones.length !== 0 ) throw new Error( 'area4: a disposed skeleton keeps its bones' ); }
	bones[ 1 ].position.y = 3; bones[ 1 ].updateMatrixWorld(); skeleton.update(); record( 'skeleton after dispose', skeleton.boneMatrices );

}

const sphereOf = THREE => new THREE.SphereGeometry( 1, 20, 14 );

export async function run( env ) {

	await loaders();
	animation( env ); rayRounds( env ); prototypes( env ); paths( env ); nested( env );
	sorting( env ); throwing( env ); reentry( env ); small( env );

}
