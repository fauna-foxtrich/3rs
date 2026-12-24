// Organ `solids` under the gate: every shape builder, EdgesGeometry and WireframeGeometry on seeded parameters, sane and
// not. One side per call: the harness (../lib.js) flips the switch and compares the records bit for bit. Each geometry is
// recorded whole: index and attributes with their array types, classes, names and order, groups, parameters, type.
// Besides values: the order in which a subclass sees the constructor call its methods, patched prototypes, getters that
// build geometries of their own, inputs left untouched, and that outputs are arrays of their own.
export const name = 'solids-ops';

import { coverage } from '../../../src/wasm/solids.js';

export function run( { THREE, rng, record, int, pick, side } ) {

	const T = THREE;

	// not where this runs with the organ off, or with modules that arrive while it does (async.scenario.mjs)
	const cfg = globalThis.__3RS, mustRun = cfg.deferKernel !== true && ! ( Array.isArray( cfg.off ) && cfg.off.includes( 'solids' ) );

	const geo = ( label, g ) => {

		const names = Object.keys( g.attributes );
		record( label + ' shape', JSON.stringify( [ g.type, g.constructor.name, names, g.index === null ? null : [ g.index.constructor.name, g.index.array.constructor.name, g.index.itemSize, g.index.count, g.index.normalized ],
			names.map( n => { const a = g.attributes[ n ]; return [ a.constructor.name, a.array.constructor.name, a.itemSize, a.count, a.normalized, a.version, a.usage, a.array.byteOffset, a.array.byteLength === a.array.buffer.byteLength ]; } ),
			g.groups, g.drawRange, Object.keys( g.parameters ) ] ) );
		if ( g.index !== null ) record( label + ' index', g.index.array );
		for ( const n of names ) record( label + ' ' + n, g.attributes[ n ].array );

	};

	// records what fn makes, or the error it threw; `sure`: on the Rust side the kernel must have made it
	const make = ( label, fn, sure = false ) => {

		const h = coverage.handled;
		let g;

		try {

			g = fn();

		} catch ( e ) {

			record( label + ' threw', String( e && e.name ) + String( e && e.message ).slice( 0, 60 ) );
			return null;

		}

		if ( sure && side === 'B' && mustRun && coverage.handled === h ) throw new Error( label + ': the kernel did not build it' );
		geo( label, g );
		return g;

	};

	const PI2 = Math.PI * 2;
	const num = () => pick( [ 1, rng() * 10, ( rng() - 0.5 ) * 4, 0, - 0, 1e-3, 1e5 * rng() ] );
	const pos = () => pick( [ 1, 0.5, rng() * 10 ] );
	const ang = () => pick( [ 0, PI2, Math.PI, rng() * PI2, - rng() * 9, rng() * 20 ] );
	const seg = () => 1 + int( 40 );

	const solids = {
		Circle: { arg: [ num, seg, ang, ang ] },
		Ring: { arg: [ num, num, seg, () => 1 + int( 8 ), ang, ang ] },
		Cylinder: { arg: [ num, num, num, seg, () => 1 + int( 12 ), () => rng() < 0.3, ang, ang ] },
		Cone: { arg: [ num, num, seg, () => 1 + int( 12 ), () => rng() < 0.3, ang, ang ] },
		Torus: { arg: [ num, num, seg, seg, ang, ang, ang ] },
		TorusKnot: { arg: [ num, num, seg, seg, () => pick( [ 1, 2, 3, 5, rng() * 4, 0 ] ), () => pick( [ 1, 2, 3, 7, rng() * 4, 0 ] ) ] },
		Capsule: { arg: [ num, num, () => 1 + int( 9 ), seg, () => 1 + int( 5 ) ] },
		Tetrahedron: { arg: [ num, () => int( 9 ) ] },
		Octahedron: { arg: [ num, () => int( 9 ) ] },
		Icosahedron: { arg: [ num, () => int( 9 ) ] },
		Dodecahedron: { arg: [ num, () => int( 5 ) ] }
	};
	const build = ( k, args ) => new T[ k + 'Geometry' ]( ...args );

	// ---- plain parameters: the kernel must take all of these ----
	for ( const k in solids ) {

		make( k + ' default', () => build( k, [] ), true );
		for ( let i = 0; i < 14; i ++ ) { const a = solids[ k ].arg.map( f => f() ); make( `${k} ${JSON.stringify( a )}`, () => build( k, a ), true ); }

	}

	const profile = n => Array.from( { length: n }, ( _, i ) => new T.Vector2( pick( [ 0, rng() * 5, ( rng() - 0.5 ) ] ), pick( [ i, i * 0.3, rng() * 3 ] ) ) );
	make( 'Lathe default', () => new T.LatheGeometry(), true );
	for ( let i = 0; i < 14; i ++ ) { const p = profile( 2 + int( 20 ) ), a = [ seg(), ang(), ang() ]; make( `Lathe ${p.length} ${a}`, () => new T.LatheGeometry( p, ...a ), true ); }
	{ const p = new T.Vector2( 1, 1 ); make( 'Lathe repeated point', () => new T.LatheGeometry( [ p, p, p, new T.Vector2( 1, 2 ) ], 5 ), true ); }

	for ( const s of [ 49, 98, 103, 107 ] ) make( `Lathe ${s} full turn`, () => new T.LatheGeometry( [ new T.Vector2( 1, 0 ), new T.Vector2( 1, 1 ) ], s ), true ); // s * ( 1 / s ) is not 1
	make( 'Capsule of negative radius', () => new T.CapsuleGeometry( - 0.3, 4, 2, 5, 12 ), true ); // v past 1 before the clamp

	// a user's polyhedron: a grid soup, vertices on the axis and at the origin, typed arrays
	for ( let i = 0; i < 8; i ++ ) {

		const nv = 4 + int( 9 ), v = Array.from( { length: nv * 3 }, () => pick( [ 0, 1, - 1, - 0, rng() - 0.5 ] ) ), f = Array.from( { length: 3 * ( 1 + int( 9 ) ) }, () => int( nv ) );
		const typed = i % 3 === 2, d = int( 7 );
		make( `Polyhedron ${i} ${d}`, () => new T.PolyhedronGeometry( typed ? new Float32Array( v ) : v, typed ? new Uint16Array( f ) : f, pos(), d ), true );

	}

	for ( let i = 0; i < 40; i ++ ) { // coordinates that overflow in the subdivision: NaN beside numbers

		const v = Array.from( { length: 18 }, () => pick( [ 0, 1, - 1, - 0.01, 0.01, 1.7e308, - 1.7e308 ] ) ), d = int( 3 );
		make( `Polyhedron overflow ${i} ${d}`, () => new T.PolyhedronGeometry( v, [ 0, 1, 2, 3, 4, 5, 0, 3, 4, 1, 5, 2 ], 1, d ), true );

	}

	for ( const at of [ 0, 1, 2 ] ) { // one NaN corner, the other two on either side of the seam: Math.max is NaN, nothing is corrected (stock's: the glue declines NaN)

		const c = [ [ 1, 0.3, 0.01 ], [ 1, - 0.3, - 0.01 ] ];
		c.splice( at, 0, [ NaN, 0, 0 ] );
		for ( const d of [ 0, 1, 3 ] ) make( `Polyhedron NaN corner ${at} ${d}`, () => new T.PolyhedronGeometry( [ ...c.flat(), 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1 ], [ 0, 1, 2, 0, 1, 2, 3, 4, 5, 4, 5, 6 ], 1, d ) );

	}

	// ---- index width: Uint16 up to a largest index of 65534 ----
	make( 'Circle 65532', () => new T.CircleGeometry( 1, 65532 ), true );
	make( 'Circle 65533', () => new T.CircleGeometry( 1, 65533 ), true );
	make( 'Circle 65534', () => new T.CircleGeometry( 1, 65534 ), true );
	make( 'Torus 255 x 255', () => new T.TorusGeometry( 1, 0.4, 255, 255 ), true ); // 65536 vertices
	make( 'Torus 254 x 256', () => new T.TorusGeometry( 1, 0.4, 254, 256 ), true ); // 65535
	make( 'Lathe 255 pts x 256', () => new T.LatheGeometry( profile( 255 ), 256 ), true );
	make( 'Cylinder open, both radii 0, 65536 vertices', () => new T.CylinderGeometry( 0, 0, 1, 255, 255, true ), true ); // the last vertices are in no triangle
	make( 'Cylinder open, bottom radius 0, one row', () => new T.CylinderGeometry( 1, 0, 1, 32767, 1, true ), true ); // 65536 vertices, the largest index used 65534
	make( 'TorusKnot 300 x 300', () => new T.TorusKnotGeometry( 1, 0.4, 300, 300 ), true );

	// ---- parameters that are not plain ----
	const odd = [ 0, - 1, - 3.5, 0.5, 2.5, 7.9, '6', '1.5', 'x', '', NaN, Infinity, - Infinity, null, true, undefined, [ 3 ], {}, 1e-320, 1.7e308 ];
	const finiteSegments = { Circle: 1, Ring: 2, Cylinder: 3, Cone: 2, Torus: 2, TorusKnot: 2, Capsule: 2 }; // where an infinite count would never end
	for ( const k in solids ) {

		const base = { Circle: [ 1, 5, 0, 6 ], Ring: [ 0.5, 1, 5, 2, 0, 6 ], Cylinder: [ 1, 2, 3, 5, 2, false, 0, 6 ], Cone: [ 1, 2, 5, 2, false, 0, 6 ], Torus: [ 1, 0.4, 4, 5, 6, 0, 6 ], TorusKnot: [ 1, 0.4, 5, 4, 2, 3 ], Capsule: [ 1, 1, 2, 5, 1 ] }[ k ] || [ 1, 1 ];

		for ( let j = 0; j < base.length; j ++ ) {

			const isCount = finiteSegments[ k ] === undefined ? j === 1 : ( base[ j ] === 5 || base[ j ] === 4 || ( base[ j ] === 2 && j === finiteSegments[ k ] + ( k === 'Capsule' ? 0 : 1 ) ) || ( k === 'Capsule' && j >= 2 ) );

			for ( const v of odd ) {

				if ( isCount && ! ( Math.abs( Number( v ) ) < 1e6 || Number( v ) !== Number( v ) ) ) continue;
				if ( finiteSegments[ k ] === undefined && j === 1 && typeof v === 'string' ) continue; // detail + 1 concatenates: millions of faces
				const a = base.slice(); a[ j ] = v;
				make( `${k} [${j}] = ${typeof v} ${String( v )}`, () => build( k, a ) );

			}

		}

	}

	for ( const v of [ '1', NaN, Infinity, null, undefined ] ) make( `Lathe point ${String( v )} ${typeof v}`, () => new T.LatheGeometry( [ new T.Vector2( 1, 0 ), new T.Vector2( v, 1 ), new T.Vector2( 1, 2 ) ], 4 ) );
	for ( const v of [ - 1, 0, 2.7, '3', NaN, null ] ) make( `Lathe segments ${String( v )} ${typeof v}`, () => new T.LatheGeometry( profile( 3 ), v ) );
	for ( const p of [ [], [ new T.Vector2( 1, 1 ) ], [ { x: 1, y: 0 }, { x: 2, y: 1 } ], [ null, null ], { length: 2, 0: { x: 1, y: 0 }, 1: { x: 2, y: 1 } } ] ) make( `Lathe points ${JSON.stringify( p )}`, () => new T.LatheGeometry( p, 4 ) );
	const cube = [ - 1, - 1, - 1, 1, - 1, - 1, 1, 1, - 1, - 1, 1, 1 ];
	for ( const [ v, f ] of [ [ cube, [ 0, 1, 2, 3 ] ], [ cube, [ 0, 1, 4 ] ], [ cube, [ 0, 1, - 1 ] ], [ cube, [ 0, 1, 0.5 ] ], [ cube, [ '0', 1, 2 ] ], [ [ ...cube.slice( 0, 11 ), NaN ], [ 0, 1, 3 ] ], [ cube.map( String ), [ 0, 1, 2 ] ], [ [], [] ], [ [ 0, 0, 0 ], [ 0, 0, 0 ] ], [ [ 1e200, 0, 0, 0, 1e200, 0, 0, 0, 1e-200 ], [ 0, 1, 2 ] ] ] )
		for ( const d of [ 0, 2 ] ) make( `Polyhedron ${JSON.stringify( [ v, f, d ] )}`, () => new T.PolyhedronGeometry( v, f, 1, d ) );

	// ---- edges and wireframes ----
	const both = ( label, g, sure = true ) => {

		const before = JSON.stringify( [ g.index && Array.from( g.index.array.slice( 0, 50 ) ), g.attributes.position && Array.from( ( g.attributes.position.array || [] ).slice( 0, 50 ) ) ] );
		make( label + ' wireframe', () => new T.WireframeGeometry( g ), sure );
		for ( const t of [ undefined, 0, 30, 90, 180, - 5, '20', NaN ] ) make( `${label} edges ${String( t )}`, () => new T.EdgesGeometry( g, t ), sure );
		record( label + ' untouched', String( before === JSON.stringify( [ g.index && Array.from( g.index.array.slice( 0, 50 ) ), g.attributes.position && Array.from( ( g.attributes.position.array || [] ).slice( 0, 50 ) ) ] ) ) );

	};

	const soup = ( corners, vertices, scale, indexed, itemSize = 3 ) => { // coordinates on a coarse grid, so that vertices coincide

		const g = new T.BufferGeometry(), n = indexed ? vertices : corners;
		g.setAttribute( 'position', new T.Float32BufferAttribute( Array.from( { length: n * itemSize }, () => pick( [ 0, - 0, int( 4 ) * scale, - int( 4 ) * scale, int( 3 ) * scale + 0.00004 ] ) ), itemSize ) );
		if ( indexed ) g.setIndex( Array.from( { length: corners }, () => int( vertices ) ) );
		return g;

	};

	both( 'box', new T.BoxGeometry( 1, 2, 3, 2, 3, 1 ) );
	both( 'sphere', new T.SphereGeometry( 3, 12, 9 ) );
	both( 'icosahedron', new T.IcosahedronGeometry( 2, 3 ) );
	both( 'tiny knot', new T.TorusKnotGeometry( 0.0004, 0.0001, 40, 5 ) ); // most vertices round to the same four digits
	for ( let i = 0; i < 6; i ++ ) both( `soup ${i}`, soup( 3 * ( 5 + int( 300 ) ), 5 + int( 200 ), pick( [ 1, 0.0001, 0.00005, 1e4 ] ), i % 2 === 0, 3 + i % 3 ) );
	{ const g = soup( 300, 80, 1, true ); g.setIndex( new T.Uint32BufferAttribute( g.index.array, 1 ) ); both( 'Uint32 index', g ); }
	{ const g = soup( 90, 0, 1, false ), a = g.attributes.position.array; a[ 4 ] = NaN; a[ 22 ] = Infinity; a[ 31 ] = - Infinity; a[ 40 ] = 3e38; a[ 50 ] = 1e-40; both( 'not finite', g ); }
	{ const g = new T.BufferGeometry(), a = new Float32Array( Array.from( { length: 270 }, () => pick( [ 1 / 32, 0.0312, 0.0313, - 1 / 32, - 0.0312, - 0.0313, 0 ] ) ) ); g.setAttribute( 'position', new T.BufferAttribute( a, 3 ) ); both( 'ties of Math.round', g ); }
	{ const g = soup( 90, 0, 1, false ), bits = new Uint32Array( g.attributes.position.array.buffer ); for ( let i = 0; i < 90; i ++ ) if ( i % 3 !== 0 ) bits[ i * 3 ] = pick( [ 0x7fc00000, 0x7fc00001, 0xffc00000 ] ); both( 'several NaNs', g ); }
	for ( const groups of [ [ [ 0, 12, 0 ], [ 6, 30, 1 ] ], [ [ 3, 10, 0 ] ], [ [ 1, 7, 0 ], [ 0, 0, 1 ] ], [ [ 280, 60, 0 ] ], [ [ 0, Infinity, 0 ] ].slice( 1 ), [ [ 0.5, 6, 0 ] ], [ [ - 3, 6, 0 ] ], [ [ 0, 30, 0 ], [ 30, Infinity, 1 ] ], [ [ 6, 9000, 0 ], [ 600, 9, 1 ] ], [ [ 301, 9, 1 ] ] ] ) {

		const g = soup( 300, 80, 1, true ); for ( const [ a, b, c ] of groups ) g.addGroup( a, b, c ); both( 'groups ' + JSON.stringify( groups ), g, false );

	}

	{ const g = soup( 300, 80, 1, true ); g.addGroup( 0, 150 ); g.addGroup( 150, Infinity ); g.addGroup( 330, 3 ); both( 'groups past the end', g ); } // r188 stops at the index's count
	{ const g = soup( 300, 80, 1, true ); g.index.count = 210; g.addGroup( 30, 270 ); both( 'groups past a shortened count', g ); }

	// ones the kernel must leave to stock
	{ const g = soup( 30, 9, 1, true ); g.index.array[ 7 ] = 60000; both( 'index out of range', g, false ); }
	{ const g = soup( 31, 9, 1, true ); both( 'index not whole triangles', g, false ); }
	{ const g = soup( 31, 0, 1, false ); both( 'corners not whole triangles', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.index.count = 60; both( 'index count past its array', g, false ); }
	{ const g = soup( 30, 0, 1, false ); g.attributes.position.count = 60; both( 'position count past its array', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.index.count = 12; g.attributes.position.count = 3; both( 'counts shortened', g, false ); }
	{ const g = soup( 30, 9, 1, true ), p = g.attributes.position; g.setAttribute( 'position', new T.InterleavedBufferAttribute( new T.InterleavedBuffer( new Float32Array( [ ...p.array, ...p.array ] ), 6 ), 3, 0 ) ); g.index.array.fill( 2, 0, 1 ); for ( let i = 0; i < 30; i ++ ) g.index.array[ i ] %= 9; both( 'interleaved', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.setAttribute( 'position', new T.Int16BufferAttribute( Array.from( { length: 27 }, () => int( 9 ) ), 3, true ) ); both( 'normalized Int16', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.setAttribute( 'position', new T.BufferAttribute( new Float64Array( Array.from( { length: 27 }, () => rng() ) ), 3 ) ); both( 'Float64', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.setAttribute( 'position', new T.Float32BufferAttribute( Array.from( { length: 18 }, () => int( 3 ) ), 2 ) ); both( 'two components', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.attributes.position.getY = function ( i ) { return this.array[ i * 3 + 1 ] * 2; }; both( 'own getY', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.index.getX = function ( i ) { return this.array[ 29 - i ]; }; both( 'own index getX', g, false ); }
	{ const g = soup( 30, 9, 1, true ); g.getIndex = () => null; both( 'own getIndex', g, false ); }
	{ const g = soup( 3000, 9000, 1, true ); g.setIndex( [ 0, 1, 2, 2, 1, 3 ] ); both( 'two triangles of a large buffer', g, false ); }
	both( 'no position', new T.BufferGeometry(), false );
	both( 'empty', new T.BufferGeometry().setAttribute( 'position', new T.Float32BufferAttribute( [], 3 ) ), false );
	make( 'edges of null', () => new T.EdgesGeometry( null ) );
	make( 'wireframe of null', () => new T.WireframeGeometry() );

	// ---- what a subclass sees: which methods the constructor calls, when, with what, and the state it finds ----
	const traced = Base => class Traced extends Base {

		note( ...x ) { ( this.log || ( this.log = [] ) ).push( [ ...x, this.index === null || this.index === undefined ? null : this.index.count, Object.keys( this.attributes ), this.groups.length ] ); }
		addGroup( a, b, c ) { this.note( 'addGroup', a, b, c ); super.addGroup( a, b, c ); }
		setAttribute( n, a ) { this.note( 'setAttribute', n, a.constructor.name, a.count, a.id === undefined ); return super.setAttribute( n, a ); }
		computeVertexNormals() { this.note( 'computeVertexNormals' ); super.computeVertexNormals(); }
		normalizeNormals() { this.note( 'normalizeNormals' ); super.normalizeNormals(); }

	};
	const indexed = Base => class Indexed extends Base { setIndex( i ) { this.got = [ Array.isArray( i ), i.length ]; return super.setIndex( Array.isArray( i ) ? i.slice().reverse() : i ); } };
	const sources = new T.BoxGeometry( 1, 1, 1, 3, 3, 3 );
	const some = { ...Object.fromEntries( Object.keys( solids ).map( k => [ k, [] ] ) ), Icosahedron: [ 1, 2 ], Lathe: [], Edges: [ sources ], Wireframe: [ sources ] };

	for ( const k in some ) {

		const A = traced( T[ k + 'Geometry' ] ), B = indexed( T[ k + 'Geometry' ] );
		const a = make( k + ' traced', () => new A( ...some[ k ] ), true );
		record( k + ' traced log', JSON.stringify( a.log ) );
		const b = make( k + ' own setIndex', () => new B( ...some[ k ] ) );
		record( k + ' own setIndex got', JSON.stringify( b.got === undefined ? null : b.got ) );

	}

	// attribute ids keep counting as in stock
	{ const g = new T.TorusGeometry(), base = g.index.id; record( 'ids', [ g.attributes.position.id - base, g.attributes.normal.id - base, g.attributes.uv.id - base, new T.LatheGeometry().attributes.normal.id - base ] ); }

	const V = T.Vector3.prototype;

	// ---- patched after load: honoured, and honoured again once restored ----
	let called = 0;
	const patched = ( label, object, key, value ) => {

		const own = object[ key ];
		object[ key ] = value( own );

		try {

			for ( const k in some ) {

				const c = called;
				make( `${label}: ${k}`, () => build( k, some[ k ] ) );
				record( `${label}: ${k} calls`, called - c );

			}

		} finally {

			object[ key ] = own;

		}

	};

	for ( const key of [ 'normalize', 'set', 'lerp', 'subVectors', 'crossVectors', 'addVectors', 'multiplyScalar', 'copy', 'clone', 'add', 'divideScalar', 'length', 'cross', 'dot', 'lengthSq', 'fromBufferAttribute' ] )
		patched( 'Vector3.' + key, V, key, own => function ( ...a ) { called ++; const r = own.apply( this, a ); if ( typeof r === 'number' ) return r * 1.25; this.x += 0.125; return r; } );
	patched( 'Vector2.set', T.Vector2.prototype, 'set', own => function ( x, y ) { return own.call( this, x + 0.5, y ); } );
	patched( 'Math.sin', Math, 'sin', own => x => own( x ) * 0.5 );
	patched( 'Math.cos', Math, 'cos', own => x => own( x ) * 0.5 );
	patched( 'Math.atan2', Math, 'atan2', own => ( y, x ) => own( y, x ) * 0.5 );
	patched( 'Math.sqrt', Math, 'sqrt', own => x => own( x ) * 0.5 );
	patched( 'Math.round', Math, 'round', own => x => own( x / 2 ) );
	patched( 'Math.max', Math, 'max', own => ( ...a ) => own( ...a ) * 1.0 ); // same values: only that nothing breaks
	patched( 'Triangle.getNormal', T.Triangle, 'getNormal', own => ( a, b, c, t ) => own( b, a, c, t ).multiplyScalar( 0.5 ) );
	patched( 'Triangle.prototype.getNormal', T.Triangle.prototype, 'getNormal', own => function ( t ) { return own.call( this, t ).multiplyScalar( 0.5 ); } );
	patched( 'BufferGeometry.setIndex', T.BufferGeometry.prototype, 'setIndex', own => function ( i ) { return own.call( this, Array.isArray( i ) ? i.slice().reverse() : i ); } );
	patched( 'BufferGeometry.setAttribute', T.BufferGeometry.prototype, 'setAttribute', own => function ( n, a ) { return own.call( this, n + '2', a ); } );
	patched( 'BufferAttribute.getX', T.BufferAttribute.prototype, 'getX', own => function ( i ) { const x = own.call( this, i ); return this.itemSize === 1 ? x : x * 2; } );
	for ( const k in some ) make( `restored: ${k}`, () => build( k, some[ k ] ), true );

	// ---- getters that build geometries, and that throw ----
	class Busy extends T.Vector2 { get x() { this.other = new T.TorusKnotGeometry( 1, 0.3, 20, 6 ); return this._x; } set x( v ) { this._x = v; } }
	{ const p = [ new Busy( 1, 0 ), new Busy( 2, 1 ), new Busy( 1, 2 ) ]; make( 'Lathe of busy points', () => new T.LatheGeometry( p, 9 ), true ); geo( 'the busy point\'s own', p[ 1 ].other ); }
	make( 'Lathe of a throwing point', () => new T.LatheGeometry( [ new T.Vector2( 1, 0 ), { get x() { throw new RangeError( 'no x' ); }, y: 1 }, new T.Vector2( 1, 2 ) ], 9 ) );
	{ const g = new T.BoxGeometry(); g.groups = [ { get start() { new T.WireframeGeometry( sources ); return 0; }, count: 12 } ]; make( 'Wireframe of busy groups', () => new T.WireframeGeometry( g ), true ); }
	{ class Nested extends T.CylinderGeometry { addGroup( a, b, c ) { ( this.inner || ( this.inner = [] ) ).push( new T.CapsuleGeometry( 1, 1, 3, 6 + c ) ); super.addGroup( a, b, c ); } } const g = make( 'Cylinder with a nested build', () => new Nested( 1, 2, 3, 7, 2 ), true ); g.inner.forEach( ( h, i ) => geo( 'nested ' + i, h ) ); }

	// ---- outputs are the user's: later calls leave them alone ----
	{ const g = new T.IcosahedronGeometry( 1, 3 ), copy = g.attributes.position.array.slice(); new T.TorusKnotGeometry( 2, 1, 200, 20 ); new T.EdgesGeometry( g ); record( 'kept', String( copy.every( ( v, i ) => v === g.attributes.position.array[ i ] ) ) ); g.attributes.position.array[ 0 ] = 9; record( 'normal is another array', String( g.attributes.normal.array[ 0 ] !== 9 ) ); }

	// ---- clone, toJSON, and big ones (a block of their own instead of the shared workspace) ----
	for ( const k in some ) if ( k !== 'Edges' && k !== 'Wireframe' ) { const g = build( k, some[ k ] ); geo( k + ' clone', g.clone() ); record( k + ' json', JSON.stringify( { ...g.toJSON(), uuid: 0 } ) ); }
	const big = make( 'big capsule', () => new T.CapsuleGeometry( 1, 2, 60, 200, 20 ), true );
	make( 'big edges', () => new T.EdgesGeometry( big, 3 ), true );
	make( 'big wireframe', () => new T.WireframeGeometry( big ), true );
	make( 'big icosahedron', () => new T.IcosahedronGeometry( 1, 60 ), true );

	// ---- attributes without an array: stock takes the geometry for an empty one, or throws ----
	for ( const none of [ undefined, null ] ) for ( const what of [ 'position', 'index' ] ) for ( const Class of [ T.EdgesGeometry, T.WireframeGeometry ] ) {

		const g = new T.BoxGeometry(), a = new T.BufferAttribute( undefined, what === 'index' ? 1 : 3 );
		a.array = none;
		if ( what === 'index' ) g.index = a; else { g.attributes.position = a; g.index = null; }
		const label = `${Class.name}: ${what} array ${none}`, made = make( label, () => new Class( g ) ) !== null;
		if ( made === false ) throw new Error( label + ': threw, not as in r188' ); // (the tests before the kernel run on side A too)

	}

}
