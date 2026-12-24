// Organ `geom`: every bulk operation with a function patched that stock's loops call: on Vector3, Vector2, Box3, Math, BufferAttribute
// or BufferGeometry, or on one object or subclass. The patched function must be honoured as in stock and called as often, and the
// kernel must take over again once it is put back. Sizes lie around and above the organ's smallest ones.
import { coverage } from '../../../src/wasm/geom.js';

export const name = 'geom-patched';

let BGU = null;

// examples/jsm imports the bare specifier 'three': point it at this tree (in Node as well as on the gate's page)
async function loadBGU() {

	const url = new URL( '../../../examples/jsm/utils/BufferGeometryUtils.js', import.meta.url ), three = new URL( '../../../src/Three.Core.js', import.meta.url ).href;
	const text = url.protocol === 'file:' ? ( await import( 'node:fs' ) ).readFileSync( url, 'utf8' ) : await ( await fetch( url ) ).text();
	const src = text.replace( /from 'three';/, `from '${three}';` );
	if ( url.protocol === 'file:' ) { // Node: no blob modules, and a data: module may not import a file

		const fs = await import( 'node:fs' ), os = await import( 'node:os' ), dir = fs.mkdtempSync( os.tmpdir() + '/3rs-bgu-' );
		fs.writeFileSync( dir + '/bgu.mjs', src );
		try { return await import( 'file://' + dir + '/bgu.mjs' ); } finally { fs.rmSync( dir, { recursive: true } ); }

	}

	const blob = URL.createObjectURL( new Blob( [ src ], { type: 'text/javascript' } ) );
	try { return await import( blob ); } finally { URL.revokeObjectURL( blob ); }

}

export async function run( { THREE: T, record, rng, side, int } ) {

	if ( BGU === null ) BGU = await loadBGU();

	const V = T.Vector3.prototype, V2 = T.Vector2.prototype, A = T.BufferAttribute.prototype, G = T.BufferGeometry.prototype, B = T.Box3.prototype;
	const floats = ( n, k = 4 ) => Float32Array.from( { length: n }, () => ( rng() - 0.5 ) * k );
	const attribute = ( n, size = 3, k ) => new T.BufferAttribute( floats( n * size, k ), size );

	const geometry = ( n, indexed = true, wide = false ) => {

		const g = new T.BufferGeometry();
		g.setAttribute( 'position', attribute( n ) ); g.setAttribute( 'normal', attribute( n ) ); g.setAttribute( 'uv', attribute( n, 2 ) );
		if ( indexed ) g.setIndex( new T.BufferAttribute( ( wide ? Uint32Array : Uint16Array ).from( { length: n * 3 }, () => int( n ) ), 1 ) );
		return g;

	};

	const morphed = ( n, relative ) => { const g = geometry( n, false ); g.morphAttributes.position = [ attribute( n ), attribute( n, 3, 9 ) ]; g.morphTargetsRelative = relative; return g; };
	const m4 = new T.Matrix4().compose( new T.Vector3( 1, 2, 3 ), new T.Quaternion( 0.1, 0.2, 0.3, 0.9 ).normalize(), new T.Vector3( 1, 2, 0.5 ) ), m3 = new T.Matrix3().getNormalMatrix( m4 );

	// each gives what is to be compared: attributes, boxes, spheres, geometries
	const OPS = {
		normalizeNormals: n => { const g = geometry( n ); g.normalizeNormals(); return g; },
		'computeVertexNormals 16': n => { const g = geometry( n ); g.computeVertexNormals(); return g; },
		'computeVertexNormals 32': n => { const g = geometry( n, true, true ); g.computeVertexNormals(); return g; },
		'computeVertexNormals soup': n => { const g = geometry( n, false ); g.computeVertexNormals(); return g; },
		computeTangents: n => { const g = geometry( n ); g.computeTangents(); return g; },
		'computeTangents degenerate, group past the end': n => { const g = geometry( n ); g.attributes.uv.array.fill( 0.5 ); for ( let i = 0; i < n; i += 3 ) g.attributes.normal.setXYZ( i, i % 2, 1 - i % 2, 0 ); g.addGroup( 0, 6 ); g.addGroup( 6, Infinity ); g.addGroup( n * 3 + 9, 3 ); g.computeTangents(); return g; },
		'Box3.setFromBufferAttribute': n => new T.Box3().setFromBufferAttribute( attribute( n ) ),
		computeBoundingBox: n => { const g = morphed( n, false ); g.computeBoundingBox(); return g.boundingBox; },
		'computeBoundingBox relative': n => { const g = morphed( n, true ); g.computeBoundingBox(); return g.boundingBox; },
		'computeBoundingBox relative, one way': n => { const g = morphed( n, true ); for ( const a of g.morphAttributes.position ) for ( let i = 0; i < a.array.length; i ++ ) a.array[ i ] += 20; g.computeBoundingBox(); return g.boundingBox; },
		'computeBoundingSphere relative, one way': n => { const g = morphed( n, true ); for ( const a of g.morphAttributes.position ) for ( let i = 0; i < a.array.length; i ++ ) a.array[ i ] -= 20; g.computeBoundingSphere(); return g.boundingSphere; },
		computeBoundingSphere: n => { const g = geometry( n, false ); g.computeBoundingSphere(); return g.boundingSphere; },
		'computeBoundingSphere morphs': n => { const g = morphed( n, false ); g.computeBoundingSphere(); return g.boundingSphere; },
		'computeBoundingSphere relative': n => { const g = morphed( n, true ); g.computeBoundingSphere(); return g.boundingSphere; },
		applyMatrix4: n => attribute( n ).applyMatrix4( m4 ),
		applyMatrix3: n => attribute( n ).applyMatrix3( m3 ),
		'applyMatrix3 of 2': n => attribute( n, 2 ).applyMatrix3( m3 ),
		applyNormalMatrix: n => attribute( n ).applyNormalMatrix( m3 ),
		transformDirection: n => attribute( n ).transformDirection( m4 ),
		'geometry.applyMatrix4': n => { const g = geometry( n ); g.boundingBox = new T.Box3(); g.boundingSphere = new T.Sphere(); return g.applyMatrix4( m4 ); },
		toNonIndexed: n => geometry( n ).toNonIndexed(),
		plane: n => new T.PlaneGeometry( 1, 2, 5, Math.ceil( n / 6 ) ),
		box: n => new T.BoxGeometry( 1, 2, 3, 2, 1, Math.ceil( n / 12 ) ),
		sphere: n => new T.SphereGeometry( 1.3, 8, Math.ceil( n / 9 ) ),
		mergeVertices: n => { const g = geometry( n, false ), p = g.attributes.position.array; for ( const a of Object.values( g.attributes ) ) a.array.copyWithin( a.itemSize * 3, 0, a.itemSize * 3 ); p[ 0 ] = p[ 9 ]; return BGU.mergeVertices( g ); },
		mergeGeometries: n => BGU.mergeGeometries( [ geometry( n ), geometry( n ) ] ),
		strip: n => BGU.toTrianglesDrawMode( geometry( n, false ), T.TriangleStripDrawMode ),
		fan: n => BGU.toTrianglesDrawMode( geometry( n ), T.TriangleFanDrawMode )
	};

	const put = ( label, r ) => {

		if ( r.isBufferAttribute ) record( label, r.array );
		else if ( r.isBox3 ) record( label, [ r.min.x, r.min.y, r.min.z, r.max.x, r.max.y, r.max.z ] );
		else if ( r.isSphere ) record( label, [ r.center.x, r.center.y, r.center.z, r.radius ] );
		else if ( r.isBufferGeometry ) {

			for ( const k in r.attributes ) record( `${label} ${k}`, r.attributes[ k ].array );
			record( label + ' index', r.index === null ? null : [ r.index.array.constructor === Uint32Array, r.index.array ] );
			record( label + ' groups', JSON.stringify( r.groups ) );
			if ( r.boundingBox ) put( label + ' box', r.boundingBox );
			if ( r.boundingSphere ) put( label + ' sphere', r.boundingSphere );

		}

	};

	const all = ( label, sure ) => {

		for ( const k in OPS ) for ( const n of [ 12, 99, 300 ] ) {

			const h = coverage.handled;
			let r;
			try { r = OPS[ k ]( n ); } catch ( e ) { record( `${label} | ${k} ${n}`, String( e ) ); continue; }
			if ( sure && n === 300 && side === 'B' && coverage.handled === h && k !== 'mergeVertices' ) throw new Error( `${label}: ${k}: the kernel did not run` );
			put( `${label} | ${k} ${n}`, r );

		}

	};

	let calls = 0;
	const patched = ( label, object, key, value ) => {

		const own = object[ key ], f = value( own );
		calls = 0;
		object[ key ] = function ( ...a ) { calls ++; return f.apply( this, a ); };
		try { all( label, false ); } finally { object[ key ] = own; }
		record( label + ' calls', calls );

	};

	all( 'plain', true );
	const nudge = own => function ( ...a ) { const r = own.apply( this, a ); this.x += 0.125; return r; }, more = own => function ( ...a ) { return own.apply( this, a ) * 1.25; }, same = own => own;
	for ( const key of [ 'fromBufferAttribute', 'set', 'copy', 'add', 'addVectors', 'addScaledVector', 'sub', 'subVectors', 'cross', 'crossVectors', 'multiplyScalar', 'divideScalar', 'normalize', 'min', 'max', 'applyMatrix3', 'applyMatrix4', 'applyNormalMatrix', 'transformDirection' ] ) patched( 'Vector3.' + key, V, key, nudge );
	for ( const key of [ 'length', 'lengthSq', 'dot', 'distanceToSquared' ] ) patched( 'Vector3.' + key, V, key, more );
	for ( const key of [ 'fromBufferAttribute', 'sub', 'applyMatrix3' ] ) patched( 'Vector2.' + key, V2, key, nudge );
	for ( const key of [ 'expandByPoint', 'setFromBufferAttribute' ] ) patched( 'Box3.' + key, B, key, own => function ( p ) { own.call( this, p ); this.max.y += 0.5; return this; } );
	for ( const key of [ 'makeEmpty', 'isEmpty' ] ) patched( 'Box3.' + key, B, key, same );
	patched( 'Box3.getCenter', B, 'getCenter', own => function ( t ) { own.call( this, t ); t.x += 1; return t; } );
	for ( const key of [ 'sqrt', 'sin', 'cos', 'min', 'max' ] ) patched( 'Math.' + key, Math, key, own => ( ...a ) => own( ...a ) * 0.5 );
	patched( 'Math.trunc', Math, 'trunc', own => x => own( x / 1e4 ) );
	for ( const key of [ 'getX', 'getY', 'getZ' ] ) patched( 'BufferAttribute.' + key, A, key, own => function ( i ) { const x = own.call( this, i ); return this.itemSize === 1 ? x : x * 2; } );
	for ( const key of [ 'setXY', 'setXYZ', 'setXYZW' ] ) patched( 'BufferAttribute.' + key, A, key, own => function ( i, x, y, ...z ) { return own.call( this, i, y, x, ...z ); } );
	patched( 'BufferGeometry.normalizeNormals', G, 'normalizeNormals', own => function () { own.call( this ); this.attributes.normal.array[ 0 ] = 7; } );
	patched( 'BufferGeometry.setIndex', G, 'setIndex', own => function ( i ) { return own.call( this, Array.isArray( i ) ? i.slice().reverse() : i ); } );
	patched( 'BufferGeometry.getAttribute', G, 'getAttribute', own => function ( n ) { return own.call( this, n === 'uv' ? 'normal' : n ); } );
	all( 'put back', true );

	// one object or subclass with a method of its own
	class Box extends T.Box3 { expandByPoint( p ) { super.expandByPoint( p ); this.seen = ( this.seen || 0 ) + 1; return this; } }
	const b = new Box().setFromBufferAttribute( attribute( 100 ) ); put( 'subclass of Box3', b ); record( 'subclass of Box3 saw', b.seen );
	class Empty extends T.Box3 { makeEmpty() { super.makeEmpty(); this.max.x = 50; return this; } }
	put( 'subclass of Box3, makeEmpty', new Empty().setFromBufferAttribute( attribute( 100 ) ) );
	for ( const key of [ 'min', 'max' ] ) { const c = new T.Box3(); c[ key ][ key ] = function ( v ) { V[ key ].call( this, v ); this.z += 0.01; return this; }; put( 'corner with its own ' + key, c.setFromBufferAttribute( attribute( 100 ) ) ); }
	for ( const [ key, f ] of [ [ 'distanceToSquared', more ], [ 'addVectors', nudge ], [ 'multiplyScalar', nudge ] ] ) { const g = geometry( 100 ); g.boundingSphere = new T.Sphere(); g.boundingSphere.center[ key ] = f( V[ key ] ); g.computeBoundingSphere(); put( 'centre with its own ' + key, g.boundingSphere ); }
	const log = [];
	for ( const k of [ 'PlaneGeometry', 'BoxGeometry', 'SphereGeometry' ] ) {

		const C = class extends T[ k ] { setIndex( i ) { log.push( 'index', Array.isArray( i ) ); return super.setIndex( i ); } setAttribute( n, a ) { log.push( n ); return super.setAttribute( n, a ); } addGroup( ...a ) { log.push( 'group', ...a ); return super.addGroup( ...a ); } };
		put( 'subclass of ' + k, new C( 1, 9, 9 ) );
		const D = class extends T[ k ] { addGroup( ...a ) { log.push( 'group', this.index === null, ...a ); return super.addGroup( ...a ); } };
		put( 'subclass of ' + k + ', groups', new D( 1, 9, 9 ) );

	}

	record( 'what subclasses saw', log.join() );

}
