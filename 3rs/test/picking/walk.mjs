// A raycast of a whole tree, against the pristine stock release in one Node process: random trees of every kind of object, with
// user code hung on some of them (another raycast on the object or its class, one that says no to its children, accessors, layers of
// one's own, a matrix or a children array somebody holds), changed between the rays and by that user code in the middle of one:
// what is hit, which user code is called, in what order and with what, what is thrown, and which bounding spheres are there afterwards.
//   node 3rs/test/picking/walk.mjs [--seeds 300] [--from 1] [--always] [--tree DIR] [--one SEED]
// `--always`: trees of any size, from the first ray. Fails too if the tree was not read from its order often enough (raywalk.js).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pristine } from '../../stock.mjs';
import { EMPTY, LIARS, mute } from '../first-touch/muted.mjs';

const arg = ( k, d ) => { const i = process.argv.indexOf( '--' + k ); return i < 0 ? d : process.argv[ i + 1 ]; };
const tree = path.resolve( arg( 'tree', path.join( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) ) ), seeds = Number( arg( 'seeds', 300 ) ), only = Number( arg( 'one', 0 ) ), start = Number( arg( 'from', 1 ) );
const at = ( dir, f ) => import( pathToFileURL( path.join( dir, f ) ).href );
if ( process.argv.includes( '--always' ) ) globalThis.__3RS = { alwaysWasm: true };
if ( arg( 'off' ) ) globalThis.__3RS = { ...globalThis.__3RS, off: arg( 'off' ).split( ',' ) };
const S = await at( pristine(), 'src/Three.Core.js' ), T = await at( tree, 'src/Three.Core.js' ), { coverage, walkStats } = await at( tree, 'src/wasm/raywalk.js' );
console.error = console.warn = () => {};

const random = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul( seed ^ seed >>> 15, 1 | seed ); t = t + Math.imul( t ^ t >>> 7, 61 | t ) ^ t; return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296; };
const text = v => typeof v === 'number' ? ( Object.is( v, - 0 ) ? '-0' : String( v ) ) : v && v.toArray ? v.toArray().map( text ).join() : String( v );
const hit = h => [ h.distance, h.distanceToRay, h.point, h.faceIndex, h.instanceId, h.batchId, h.index, h.uv, h.normal, h.object && h.object.name ].map( text ).join( ' ' );

function program( X, seed ) {

	const r = random( seed * 7919 ), rv = k => ( r() * 2 - 1 ) * k, one = l => l[ Math.floor( r() * l.length ) ], chance = p => r() < p;
	const out = [], log = s => { out.push( s ); }, odd = [ 0, - 0, NaN, Infinity, - Infinity, 1e160, 1e-170, 1, - 1 ];
	const quiet = r() < 0.4 ? r() * 0.9 : 0; // how many are muted: raycast={ () => null }
	const wild = seed % 3; // 0: nothing of the user's, 1: some, 2: much of it, which also changes things
	const all = [], geometries = [], scene = new X.Scene(), rc = new X.Raycaster(), camera = new X.PerspectiveCamera();
	let deep = 0, within = 0, serial = 0, restore = null;
	const asked = new Set(), once = ( s, user ) => { if ( asked.has( s ) ) return; asked.add( s ); log( s ); if ( user ) { within ++; try { act(); } finally { within --; } } }; // an accessor: when it is first asked in a ray, not how often
	scene.name = 'scene';

	const geometry = () => {

		if ( geometries.length > 6 && chance( 0.8 ) ) return one( geometries );
		const g = one( [ () => new X.BoxGeometry(), () => new X.SphereGeometry( 0.6, 12, 8 ), () => new X.PlaneGeometry( 2, 2 ), () => new X.IcosahedronGeometry( 0.7, 1 ), () => new X.BufferGeometry() ] )();
		if ( chance( 0.5 ) ) g.computeBoundingSphere();
		if ( wild === 2 && chance( 0.05 ) ) g.computeBoundingSphere = function () { once( 'sphere of ' + geometries.indexOf( this ), true ); X.BufferGeometry.prototype.computeBoundingSphere.call( this ); };
		if ( wild === 2 && chance( 0.05 ) && g.attributes.position ) { const p = g.attributes.position, was = p.getX; const name = 'getX ' + geometries.length; p.getX = function ( i ) { once( name, true ); return was.call( this, i ); }; }
		geometries.push( g );
		return g;

	};
	const lines = () => { const n = 2 + Math.floor( r() * 6 ), g = new X.BufferGeometry().setAttribute( 'position', new X.BufferAttribute( new Float32Array( 3 * n ).map( () => rv( 1.5 ) ), 3 ) ); geometries.push( g ); return g; };
	const material = () => { const m = new X.MeshBasicMaterial( { side: one( [ 0, 1, 2 ] ) } ); if ( wild === 2 && chance( 0.1 ) ) { const name = 'side ' + serial; Object.defineProperty( m, 'side', { get() { once( name, true ); return 2; }, set() {} } ); } return chance( 0.05 ) ? [ m, m ] : m; };

	class Loud extends X.Mesh { raycast( c, l ) { log( 'Loud ' + this.name + ' ' + l.length ); act(); return super.raycast( c, l ); } }
	class Shy extends X.Group { raycast() { log( 'Shy ' + this.name ); return false; } }
	class Got extends X.Mesh { get raycast() { once( 'get raycast ' + this.name ); return X.Mesh.prototype.raycast; } }
	class Shape extends X.Mesh { constructor( g, m ) { super( g, m ); this.mine = g; } get geometry() { if ( this.mine ) once( 'get geometry ' + this.name ); return this.mine; } set geometry( v ) { this.mine = v; } }
	class Field extends X.Mesh { visible = true; layers = new X.Layers(); children = []; }
	class Pile extends X.Group { children = []; visible = false; }
	class Seen extends X.Mesh { visible = true; layers = new X.Layers(); }
	class Spot extends X.Object3D { raycast( c, l ) { log( 'Spot ' + this.name + text( c.ray.origin ) ); l.push( { distance: rv( 5 ) + 5, object: this } ); } }
	class Few extends X.Layers { test( l ) { log( 'Few' ); act(); return super.test( l ); } }

	const make = () => {

		const k = r(), o = k < 0.45 ? new X.Mesh( geometry(), material() ) : k < 0.6 ? new X.Group() : k < 0.65 ? new X.Line( lines() ) : k < 0.68 ? new X.LineSegments( lines() ) : k < 0.72 ? new X.Points( lines() ) :
			k < 0.76 ? new X.Sprite() : k < 0.78 ? new X.PointLight() : k < 0.8 ? new X.Bone() : k < 0.82 ? instanced() : k < 0.83 ? batched() : k < 0.84 ? lod() : k < 0.85 ? skinned() :
				wild === 0 ? new X.Mesh( geometry(), material() ) : k < 0.88 ? new Loud( geometry(), material() ) : k < 0.91 ? new Shy() : k < 0.915 ? new Got( geometry(), material() ) : k < 0.92 ? new Shape( geometry(), material() ) : k < 0.923 ? new Field( geometry(), material() ) : k < 0.93 ? one( [ () => new Pile(), () => new Seen( geometry(), material() ) ] )() : k < 0.95 ? new Spot() : new X.Mesh( geometry(), material() );
		dress( o );
		return o;

	};
	const user = o => get => { log( 'user ' + o.name ); if ( get !== true ) act(); }; // ( an accessor put there after the tree was read is asked in its turn, but what it changes is not looked for )
	const dress = o => {

		o.name = 'o' + serial ++; all.push( o );
		place( o );
		if ( chance( 0.05 ) ) o.layers.set( Math.floor( r() * 3 ) );
		if ( chance( 0.03 ) ) o.layers.enableAll();
		if ( ! ( o instanceof Got ) && chance( quiet ) ) mute( X, o, wild === 0 ? one( [ 'own', 'shared', 'proto' ] ) : one( [ 'own', 'own', 'shared', 'shared', 'liar', 'proto', chance( 0.1 ) ? 'getter' : 'own' ] ), Math.floor( r() * 40 ), user( o ) );
		if ( wild > 0 ) {

			if ( o instanceof Got ) return;
			if ( chance( 0.03 ) ) o.raycast = function ( c, l ) { log( 'own ' + o.name + ' ' + l.length ); act(); return Object.getPrototypeOf( o ).raycast.call( this, c, l ); };
			if ( chance( 0.02 ) ) o.raycast = () => { log( 'no ' + o.name ); return false; };
			if ( chance( 0.02 ) ) { o.layers = new Few(); }
			if ( chance( 0.02 ) ) { o.layers = new X.Layers(); o.layers.set( Math.floor( r() * 2 ) ); }
			if ( chance( 0.005 ) ) Object.defineProperty( o, 'children', { value: o.children, writable: true, enumerable: true, configurable: true } );
			if ( chance( 0.04 ) && o.isMesh && o.getVertexAttribute ) o.getVertexAttribute = function ( n, i, v ) { once( 'vertex ' + o.name, true ); return Object.getPrototypeOf( o ).getVertexAttribute.call( this, n, i, v ); };

		}

	};
	const place = o => {

		o.position.set( rv( 4 ), rv( 4 ), rv( 4 ) );
		if ( chance( 0.7 ) ) o.rotation.set( rv( 3 ), rv( 3 ), rv( 3 ) );
		if ( chance( 0.2 ) ) o.scale.set( rv( 2 ), rv( 2 ), rv( 2 ) );
		if ( chance( 0.02 ) ) o.scale.setScalar( one( odd ) );
		if ( chance( 0.01 ) ) o.position.z = one( odd );

	};
	const instanced = () => { const o = new X.InstancedMesh( geometry(), material(), 3 ), m = new X.Matrix4(); for ( let i = 0; i < 3; i ++ ) o.setMatrixAt( i, m.makeTranslation( rv( 2 ), rv( 2 ), rv( 2 ) ) ); return o; };
	const batched = () => { const o = new X.BatchedMesh( 2, 100, 100, new X.MeshBasicMaterial() ), g = o.addGeometry( new X.BoxGeometry() ); o.setMatrixAt( o.addInstance( g ), new X.Matrix4() ); return o; };
	const lod = () => { const o = new X.LOD(); for ( let i = 0; i < 2; i ++ ) { const m = make(); all.splice( all.indexOf( m ), 1 ); o.addLevel( m, i * 5 ); } return o; };
	const skinned = () => {

		const g = new X.BoxGeometry(), n = g.attributes.position.count, w = new Float32Array( 4 * n );
		for ( let i = 0; i < n; i ++ ) w[ 4 * i ] = 1;
		g.setAttribute( 'skinIndex', new X.Uint16BufferAttribute( new Uint16Array( 4 * n ), 4 ) ).setAttribute( 'skinWeight', new X.BufferAttribute( w, 4 ) );
		const o = new X.SkinnedMesh( g, material() ), b = new X.Bone();
		o.add( b ); o.bind( new X.Skeleton( [ b ] ) );
		return o;

	};

	// what user code may do in the middle of a raycast or between two
	const act = () => {

		if ( wild !== 2 || deep > 0 || chance( within > 0 ? 0.4 : 0.75 ) ) return;
		change( true );

	};
	const inside = ( a, o ) => { for ( ; o; o = o.parent ) if ( o === a ) return true; return false; };
	const change = during => {

		const o = one( all ), b = one( all ), k = Math.floor( r() * ( wild === 0 ? 14 : 31 ) );
		log( 'change ' + k + ' ' + o.name );

		switch ( k ) {

			case 0: { const c = make(); ( chance( 0.2 ) ? scene : o ).add( c ); if ( chance( 0.7 ) ) c.updateMatrixWorld(); break; }
			case 1: o.removeFromParent(); break;
			case 2: if ( ! inside( o, b ) ) b.add( o ); break;
			case 3: case 4: case 5: place( o ); o.updateWorldMatrix( true, true ); break;
			case 6: place( o ); break; // stale
			case 7: if ( o.isMesh && ! o.isInstancedMesh && ! o.isBatchedMesh && ! o.isSkinnedMesh ) o.geometry = geometry(); break;
			case 8: { const g = one( geometries ); if ( g ) g.boundingSphere = null; break; }
			case 9: { const g = one( geometries ); if ( g && g.boundingSphere ) { g.boundingSphere.radius *= one( [ 0.5, 2, 1, 1, - 1, NaN, 0 ] ); g.boundingSphere.center.x += rv( 1 ); } break; }
			case 10: o.layers.toggle( Math.floor( r() * 3 ) ); break;
			case 11: o.matrixWorld.elements[ 12 + Math.floor( r() * 3 ) ] += rv( 2 ); break; // by hand, and held from now on
			case 12: if ( chance( 0.3 ) ) o.matrixWorld.elements[ Math.floor( r() * 16 ) ] = one( odd ); break;
			case 13: scene.updateMatrixWorld( chance( 0.3 ) ); break;
			case 14: { const c = o.children; if ( c.length > 1 ) c.reverse(); break; }
			case 15: { const c = scene.children, i = Math.floor( r() * c.length ); c.push( ...c.splice( i, 1 ) ); break; }
			case 16: if ( scene.children.length > 1 ) scene.children.length --; break;
			case 17: if ( chance( 0.3 ) ) scene.children.push( make() ); break; // its parent is not told
			case 18: o.children = o.children.slice().reverse(); break;
			case 19: if ( o instanceof Got ) break; o.raycast = chance( 0.5 ) ? () => { log( 'late ' + o.name ); return chance( 0.5 ); } : X.Mesh.prototype.raycast; if ( chance( 0.3 ) ) delete o.raycast; break;
			case 20: o.layers = chance( 0.5 ) ? new Few() : new X.Layers(); break;
			case 21: if ( chance( 0.5 ) ) o.material = undefined; break;
			case 22: if ( chance( 0.3 ) ) o.matrixWorld = new X.Matrix4().makeTranslation( rv( 2 ), rv( 2 ), rv( 2 ) ); break;
			case 23: if ( during ) { rc.ray.origin.x += rv( 1 ); if ( chance( 0.3 ) ) rc.far = one( [ 3, 10, Infinity ] ); if ( chance( 0.2 ) ) rc.layers.toggle( 1 ); } break;
			case 24: if ( during && chance( 0.3 ) ) throw new RangeError( 'user' ); break;
			case 25: if ( during && within === 0 ) { // ( not from inside a mesh's own raycast(): three's scratch objects are then the inner one's, and what the outer one finds is chance )
				 deep ++; const c = new X.Raycaster( rc.ray.origin, rc.ray.direction ); c.camera = camera; try { log( 'nested ' + c.intersectObject( one( [ scene, o ] ) ).map( hit ).join( '\n' ) ); } finally { deep --; } } break;
			case 26: if ( restore === null ) { // the class itself

				const P = one( [ X.Mesh, X.Line, X.Points, X.Object3D ] ).prototype, was = P.raycast, first = all.length;
				P.raycast = function ( c, l ) { if ( this.name === 'o' + first % 7 ) log( 'patched ' + this.name ); return was.call( this, c, l ); };
				restore = () => { P.raycast = was; restore = null; };

			} else restore(); break;
			case 28: if ( restore === null ) { // what three's raycast() goes by

				const [ P, name ] = one( [ [ X.Ray, 'intersectSphere' ], [ X.Ray, 'intersectsSphere' ], [ X.Sphere, 'containsPoint' ], [ X.Layers, 'test' ] ] ), was = P.prototype[ name ];
				P.prototype[ name ] = function ( a, b ) { once( 'patched ' + name ); const x = was.call( this, a, b ); return name === 'containsPoint' ? true : x; };
				restore = () => { P.prototype[ name ] = was; restore = null; };

			} else restore(); break;
			case 29: case 30: if ( o instanceof Got ) break; mute( X, o, one( [ 'own', 'own', 'shared', 'back', 'back', 'liar' ] ), Math.floor( r() * 40 ), user( o ) ); break; // muted, or no longer, between two rays or during one
			case 27: { const g = one( geometries ); if ( g && g.attributes.position && chance( 0.4 ) ) g.boundingSphere = undefined; break; }

		}

	};

	const size = one( [ 1, 3, 8, 20, 20, 60, 150 ] );
	for ( let i = 0; i < size; i ++ ) { const o = make(); ( chance( 0.35 ) || all.length < 3 ? scene : one( all.slice( 0, - 1 ) ) ).add( o ); }
	if ( wild === 1 && chance( 0.05 ) ) { const p = make(); all.splice( all.indexOf( p ), 1 ); const q = new Proxy( p, { get( t, k, me ) { if ( k === 'raycast' && wild === 2 ) act(); return Reflect.get( t, k, me ); } } ); scene.add( q ); }
	camera.position.z = 12; camera.updateMatrixWorld();
	if ( chance( 0.9 ) ) scene.updateMatrixWorld();
	const still = chance( 0.5 );

	try {

		for ( let ray = 0; ray < 24; ray ++ ) {

			if ( still ? ray === 14 : chance( 0.5 ) ) try { change( false ); } catch ( e ) { log( 'outside ' + e.constructor.name ); }
			if ( chance( 0.1 ) ) scene.updateMatrixWorld();
			rc.near = chance( 0.1 ) ? r() * 8 : 0; rc.far = chance( 0.2 ) ? r() * 16 : Infinity; rc.camera = camera;
			rc.params.Line.threshold = one( [ 1, 0.1, 0 ] ); rc.params.Points.threshold = one( [ 1, 0.3, chance( 0.1 ) ? - 1 : 0 ] );
			if ( ray === 0 && seed % 5 === 0 ) rc.layers = camera.layers; // the camera's own: what it sees can be hit
			rc.layers.mask = 1; if ( chance( 0.2 ) ) rc.layers.enable( 1 ); if ( chance( 0.03 ) ) rc.layers.mask = 0;
			rc.set( new X.Vector3( rv( 4 ), rv( 4 ), rv( 12 ) ), new X.Vector3( rv( 1 ), rv( 1 ), rv( 3 ) ).normalize() );
			if ( chance( 0.02 ) ) rc.ray.direction.x = one( odd );
			asked.clear();
			const list = chance( 0.1 ) ? [ { distance: 2, object: scene } ] : [], from = r();
			try {

				if ( from < 0.75 ) rc.intersectObject( scene, true, list ); else if ( from < 0.9 ) rc.intersectObjects( scene.children, true, list ); else if ( from < 0.92 ) rc.intersectObjects( scene.children.slice(), true, list ); else if ( from < 0.95 ) rc.intersectObjects( one( all ).children, true, list ); else rc.intersectObject( one( all ), chance( 0.8 ), list );

			} catch ( e ) { log( e.constructor.name ); }

			log( list.map( hit ).join( '\n' ) );
			log( geometries.map( g => g.boundingSphere ? text( g.boundingSphere.radius ) : String( g.boundingSphere ) ).join() );

		}

	} finally { if ( restore !== null ) restore(); }

	return out;

}

// fixed cases: name, what is built and called; the log and the hits are compared
const FIXED = {
	'Mesh.raycast on a group, which has no geometry'( X, log ) { const s = new X.Scene(), g = new X.Group(); g.raycast = X.Mesh.prototype.raycast; s.add( g ); g.add( new X.Mesh( new X.BoxGeometry() ) ); return s; },
	'the same with a material'( X, log ) { const s = new X.Scene(), g = new X.Group(); g.raycast = X.Mesh.prototype.raycast; g.material = new X.MeshBasicMaterial(); s.add( g, new X.Mesh( new X.BoxGeometry() ) ); return s; },
	'removes the next child'( X, log ) { const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry() ), b = a.clone(), c = a.clone(); s.add( a, b, c ); a.raycast = () => { log( 'a' ); s.remove( b ); }; b.name = 'b'; c.name = 'c'; return s; },
	'says no, and its child is not asked'( X, log ) { const s = new X.Scene(), a = new X.Group(), b = new X.Mesh( new X.BoxGeometry() ), c = b.clone(); a.add( b ); s.add( a, c ); a.raycast = () => { log( 'no' ); return false; }; b.raycast = () => log( 'never' ); return s; },
	'a layer of its own'( X, log ) { const s = new X.Scene(), a = new X.Group(), b = new X.Mesh( new X.BoxGeometry() ), c = b.clone(); a.add( b ); s.add( a, c ); a.layers.set( 3 ); c.layers.set( 3 ); b.name = 'below'; return s; },
	'gives its parent other children'( X, log ) { const s = new X.Scene(), g = new X.Group(), a = new X.Group(), b = new X.Mesh( new X.BoxGeometry() ), c = b.clone(); b.name = 'b'; c.name = 'c'; s.add( g ); g.add( a, b, c ); a.raycast = () => { g.children = [ g.children[ 0 ], g.children[ 2 ], g.children[ 1 ] ]; }; return s; },
	...Object.fromEntries( Object.entries( { // user code inside three's own raycast() brings a mesh that comes later under the ray, and the next ray finds it away again
		'a vertex method'( a, f ) { a.getVertexAttribute = function ( ...x ) { f(); return Object.getPrototypeOf( a ).getVertexAttribute.apply( this, x ); }; },
		'a side that is a getter'( a, f ) { Object.defineProperty( a.material, 'side', { get() { f(); return 0; } } ); },
		'a sphere method'( a, f, X ) { a.geometry.computeBoundingSphere = function () { f(); X.BufferGeometry.prototype.computeBoundingSphere.call( this ); }; a.renew = () => { a.geometry.boundingSphere = null; }; },
		'a getX'( a, f ) { a.geometry.index.getX = function ( i ) { f(); return Object.getPrototypeOf( this ).getX.call( this, i ); }; }
	} ).map( ( [ name, hang ] ) => [ name + ' moves another', ( X, log ) => {

		const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry(), new X.MeshBasicMaterial() ), b = new X.Mesh( new X.BoxGeometry(), new X.MeshBasicMaterial() ), away = new X.Group();
		const to = x => { b.position.x = x; b.updateMatrixWorld(); };
		hang( a, () => to( 0 ), X ); b.name = 'b';
		away.raycast = () => { log( 'away' ); to( 50 ); if ( a.renew ) a.renew(); };
		s.add( away, a, b ); return s;

	} ] ) ),
	// raycast={ () => null } and what only looks like it: each on a group that has a mesh below it, between two meshes, for the whole time or from the seventh ray on
	...Object.fromEntries( [ ...Object.entries( EMPTY ), ...Object.entries( LIARS ) ].flatMap( ( [ name, form ] ) => [ false, true ].map( late => [ 'muted, ' + name + ( late ? ', late' : '' ), ( X, log ) => {

		const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry() ), g = new X.Group(), b = a.clone(), c = a.clone(), f = form( () => { log( 'user' ); } );
		s.add( a, g, c ); g.add( b ); b.name = 'b'; c.name = 'c';
		if ( late ) s.each = i => { if ( i === 6 ) g.raycast = f; else if ( i === 9 ) delete g.raycast; }; else g.raycast = f;
		return s;

	} ] ) ) ),
	'muted by an accessor, from the seventh ray on'( X, log ) { const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry() ), b = a.clone(), f = () => null; s.add( a, b ); s.each = i => { if ( i === 6 ) Object.defineProperty( b, 'raycast', { get() { log( 'asked' ); return f; } } ); }; return s; },
	'an accessor with three\'s own, from the seventh ray on'( X, log ) { const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry(), new X.MeshBasicMaterial() ); s.add( a ); s.each = i => { if ( i === 6 ) Object.defineProperty( a, 'raycast', { get() { log( 'asked' ); return X.Mesh.prototype.raycast; } } ); }; return s; },
	'an accessor behind a layer'( X, log ) { const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry() ), b = a.clone(); s.add( a, b ); b.layers.set( 3 ); s.each = i => { if ( i === 6 ) Object.defineProperty( b, 'raycast', { get() { log( 'asked' ); return () => null; } } ); }; return s; },
	'user code, then an accessor'( X, log ) { const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry() ), b = a.clone(); s.add( a, b ); s.each = i => { if ( i === 6 ) { a.raycast = () => { log( 'first' ); }; Object.defineProperty( b, 'raycast', { get() { log( 'second' ); return () => null; } } ); } }; return s; },
	'a hit, then an accessor'( X, log ) { const s = new X.Scene(), a = new X.Mesh( new X.BoxGeometry(), new X.MeshBasicMaterial() ), b = a.clone(); s.add( a, b ); a.raycast = () => null; s.each = i => { if ( i === 6 ) { delete a.raycast; Object.defineProperty( b, 'raycast', { get() { log( 'asked' ); return () => null; } } ); } }; return s; },
	'a muted class'( X, log ) { class M extends X.Mesh {} M.prototype.raycast = () => null; const s = new X.Scene(), a = new M( new X.BoxGeometry() ), b = new X.Mesh( new X.BoxGeometry() ); a.add( b ); b.name = 'b'; s.add( a, new M( new X.BoxGeometry() ) ); s.each = i => { if ( i === 6 ) M.prototype.raycast = X.Mesh.prototype.raycast; else if ( i === 9 ) M.prototype.raycast = () => { log( 'class' ); return false; }; }; return s; },
	'muted by the one before it'( X, log ) { const s = new X.Scene(), a = new X.Group(), b = new X.Mesh( new X.BoxGeometry() ), c = b.clone(); b.name = 'b'; c.name = 'c'; s.add( a, b, c ); c.raycast = () => null; a.raycast = () => { log( 'a' ); if ( b.raycast === X.Mesh.prototype.raycast ) { b.raycast = c.raycast; delete c.raycast; } else { c.raycast = b.raycast; delete b.raycast; } }; return s; },
	'toString says all is empty'( X, log ) { const was = Function.prototype.toString, s = new X.Scene(), g = new X.Group(); g.raycast = () => { log( 'user' ); return false; }; g.add( new X.Mesh( new X.BoxGeometry() ) ); s.add( g ); s.each = i => { if ( i === 0 ) Function.prototype.toString = function () { log( 'toString' ); return '() => {}'; }; else if ( i === 11 ) Function.prototype.toString = was; }; return s; },
	'moved by one that is asked before it'( X, log ) { const s = new X.Scene(), a = new X.Group(), b = new X.Mesh( new X.BoxGeometry() ); s.add( a, b ); b.position.x = 50; a.raycast = () => { b.position.x = 0; b.updateMatrixWorld(); }; return s; }
};

let differ = 0, records = 0, hits = 0;

for ( const [ name, make ] of only ? [] : Object.entries( FIXED ) ) {

	const [ a, b ] = [ S, T ].map( X => {

		const out = [], s = make( X, x => { out.push( x ); } ), c = new X.Raycaster( new X.Vector3( 0.1, 0.2, 5 ), new X.Vector3( 0, 0, - 1 ) );
		for ( let i = 0; i < 8; i ++ ) s.add( new X.Object3D() );
		s.updateMatrixWorld();
		for ( let i = 0; i < 12; i ++ ) { if ( s.each ) s.each( i ); for ( const f of [ () => c.intersectObject( s ), () => c.intersectObjects( s.children ) ] ) try { out.push( f().map( hit ).join( '\n' ) ); } catch ( e ) { out.push( e.constructor.name + ( e instanceof TypeError ? e.message : '' ) ); } }
		return out.join( '\n' );

	} );
	if ( a !== b ) { differ ++; console.log( `  ${name}\n${a.slice( 0, 300 )}\n  here\n${b.slice( 0, 300 )}` ); }

}

const kinds = [ 0, 0, 0 ];

for ( let s = only || start; s < ( only ? only + 1 : start + seeds ); s ++ ) {

	const a = program( S, s ), before = coverage.handled, b = program( T, s );
	kinds[ s % 3 ] += coverage.handled - before;
	records += a.length;
	for ( const x of a ) if ( x.includes( ' ' ) && /^-?\d/.test( x ) ) hits ++;
	const i = a.findIndex( ( x, j ) => x !== b[ j ] );
	if ( i >= 0 || a.length !== b.length ) { if ( differ ++ < 5 ) console.log( `  seed ${s} #${i} of ${a.length}/${b.length}\n    before ${String( a[ i - 1 ] ).slice( 0, 200 )}\n    three ${String( a[ i ] ).slice( 0, 400 )}\n    here  ${String( b[ i ] ).slice( 0, 400 )}` ); }

}

const rare = only === 0 && ( kinds.some( n => n < seeds * ( globalThis.__3RS ? 1.5 : 0.5 ) ) || walkStats.rests < seeds / 100 || hits === 0 );
console.log( `${seeds} trees, ${records} records, ${hits} rays that hit, ${differ} different; read from the order ${kinds.join( ' / ' )} times (nothing, some, much of the user's), left half-way ${walkStats.rests} times${rare ? ': TOO SELDOM' : ''}` );
console.log( differ || rare ? 'FAIL' : 'PASS' );
process.exit( differ || rare ? 1 : 0 );
