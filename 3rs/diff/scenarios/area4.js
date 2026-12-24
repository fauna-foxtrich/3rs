// User code on objects whose numbers an organ reads or writes directly (area 4 of the outside review, 2026-12-23): own
// setters among the animated properties, own getX on an attribute, patched prototypes, a frozen geometry, a path that
// counts its samplings, a loader called from inside a loader. Each case runs a small thing and records what came out
// and what the user's code saw, in order. Side B also checks that the ordinary form of each thing still takes the kernel.
import { stats as animStats } from '../../../src/wasm/anim.js';
import { coverage as rays } from '../../../src/wasm/raycast.js';
import { geomStats } from '../../../src/wasm/geom.js';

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
function raycasts( { THREE, record, side } ) {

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

	const kernel = ( label, m, want ) => { const n = rays.handled; cast( label, m ); if ( side === 'B' && ( rays.handled > n ) !== want ) throw new Error( `area4: ${label}: kernel ${want ? 'not used' : 'used'}` ); };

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

export async function run( env ) {

	await loaders();
	animation( env ); raycasts( env ); prototypes( env ); paths( env ); nested( env );

}
