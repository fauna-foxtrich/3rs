// Differential test for the geom organ: every operation runs twice on identical seeded inputs,
// once with `__3RS.off = true` (three's own JS) and once through the kernel, and every output
// byte is compared. Runs in Node (`node 3rs/geom-test/run-node.mjs`) and in Chrome (page.html).
//
// Floats are compared bit-for-bit except that any NaN equals any NaN: a NaN's payload is not
// observable through three's API and V8 does not keep it stable between its own tiers. Raw-bit
// NaN mismatches are still counted and reported.

export function mulberry32( seed ) {

	let a = seed >>> 0;
	return function () {

		a = ( a + 0x6D2B79F5 ) | 0;
		let t = Math.imul( a ^ ( a >>> 15 ), 1 | a );
		t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t;
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

}

const SPECIAL = [ 0, - 0, NaN, Infinity, - Infinity, 1e-45, - 1e-45, 3.4028234663852886e38, 1, - 1, 0.5, 1e-20, 1e20 ];

// ---- geometry generator ---------------------------------------------------------------------

// opts: { n, indexed, u32, soup, weld, special, degenerate, attrs: [ 'normal', 'uv', 'color', 'skin' ], morphs, relative, groups }
export function makeArrays( opts, seed ) {

	const rnd = mulberry32( seed );
	const n = opts.n;
	const position = new Float32Array( n * 3 );
	const scale = opts.scale || 10;

	if ( opts.weld ) {

		// many exactly repeated and nearly repeated vertices, for mergeVertices
		const pool = Math.max( 1, Math.floor( n / opts.weld ) );
		const base = new Float32Array( pool * 3 );
		for ( let i = 0; i < base.length; i ++ ) base[ i ] = ( rnd() * 2 - 1 ) * scale;

		for ( let i = 0; i < n; i ++ ) {

			const k = Math.floor( rnd() * pool ) * 3;
			const jitter = rnd() < 0.3 ? ( rnd() - 0.5 ) * 2e-4 : 0;
			position[ i * 3 ] = base[ k ] + jitter;
			position[ i * 3 + 1 ] = base[ k + 1 ];
			position[ i * 3 + 2 ] = base[ k + 2 ] - jitter;

		}

	} else {

		for ( let i = 0; i < position.length; i ++ ) position[ i ] = ( rnd() * 2 - 1 ) * scale;

	}

	if ( opts.special ) {

		// NaN, infinities, signed zeros, denormals: three defines all of these through IEEE arithmetic
		const k = Math.max( 1, Math.floor( position.length * opts.special ) );
		for ( let i = 0; i < k; i ++ ) position[ Math.floor( rnd() * position.length ) ] = SPECIAL[ Math.floor( rnd() * SPECIAL.length ) ];

	}

	if ( opts.zeros ) {

		// signed zeros only (keeps every other value finite)
		const k = Math.max( 1, Math.floor( position.length * opts.zeros ) );
		for ( let i = 0; i < k; i ++ ) position[ Math.floor( rnd() * position.length ) ] = rnd() < 0.5 ? 0 : - 0;

	}

	const out = { position, n };

	if ( opts.indexed ) {

		const tris = opts.tris || n * 2;
		const index = new ( opts.u32 ? Uint32Array : Uint16Array )( tris * 3 );
		const top = opts.u32 ? n : Math.min( n, 65536 );

		for ( let t = 0; t < tris; t ++ ) {

			let a = Math.floor( rnd() * top ), b, c;

			if ( rnd() < 0.7 ) {

				// mostly local triangles, like a real mesh
				b = ( a + 1 + Math.floor( rnd() * 8 ) ) % top;
				c = ( a + 1 + Math.floor( rnd() * 8 ) ) % top;

			} else {

				b = Math.floor( rnd() * top );
				c = Math.floor( rnd() * top );

			}

			if ( opts.degenerate && rnd() < opts.degenerate ) {

				// repeated indices: zero-area triangles, and the aliasing case in computeVertexNormals
				const r = rnd();
				if ( r < 0.4 ) b = a; else if ( r < 0.7 ) c = b; else { b = a; c = a; }

			}

			index[ t * 3 ] = a; index[ t * 3 + 1 ] = b; index[ t * 3 + 2 ] = c;

		}

		out.index = index;

	} else if ( opts.degenerate ) {

		// zero-area triangles in a soup: copy a vertex over its neighbour
		for ( let t = 0; t + 2 < n; t += 3 ) {

			if ( rnd() < opts.degenerate ) {

				for ( let c = 0; c < 3; c ++ ) position[ ( t + 1 ) * 3 + c ] = position[ t * 3 + c ];

			}

		}

	}

	const attrs = opts.attrs || [];

	if ( attrs.includes( 'normal' ) ) {

		const normal = new Float32Array( n * 3 );
		for ( let i = 0; i < normal.length; i ++ ) normal[ i ] = rnd() * 2 - 1;
		if ( opts.special ) for ( let i = 0; i < 6 && i < n; i ++ ) normal.fill( SPECIAL[ i % 3 ], i * 3, i * 3 + 3 ); // zero and NaN normals
		out.normal = normal;

	}

	if ( attrs.includes( 'uv' ) ) {

		const uv = new Float32Array( n * 2 );
		for ( let i = 0; i < uv.length; i ++ ) uv[ i ] = rnd();

		if ( opts.degenerate ) {

			// coincident uvs: r = 1 / 0 in computeTangents
			for ( let i = 0; i + 1 < n; i ++ ) if ( rnd() < opts.degenerate ) { uv[ ( i + 1 ) * 2 ] = uv[ i * 2 ]; uv[ ( i + 1 ) * 2 + 1 ] = uv[ i * 2 + 1 ]; }

		}

		out.uv = uv;

	}

	if ( attrs.includes( 'color' ) ) {

		const color = new Uint8Array( n * 4 );
		for ( let i = 0; i < color.length; i ++ ) color[ i ] = Math.floor( rnd() * 4 ) * 85;
		out.color = color;

	}

	if ( attrs.includes( 'skin' ) ) {

		const skin = new Uint16Array( n * 4 );
		for ( let i = 0; i < skin.length; i ++ ) skin[ i ] = Math.floor( rnd() * 40 );
		out.skin = skin;

	}

	if ( opts.morphs ) {

		out.morphs = [];

		for ( let m = 0; m < opts.morphs; m ++ ) {

			const a = new Float32Array( n * 3 );
			for ( let i = 0; i < a.length; i ++ ) a[ i ] = ( rnd() * 2 - 1 ) * ( opts.relative ? 1 : scale * 1.5 );
			if ( opts.special && m === 0 ) a[ Math.floor( rnd() * a.length ) ] = NaN;
			out.morphs.push( a );

		}

	}

	return out;

}

export function build( THREE, arrays, opts ) {

	const g = new THREE.BufferGeometry();
	g.setAttribute( 'position', new THREE.BufferAttribute( arrays.position.slice(), 3 ) );
	if ( arrays.normal ) g.setAttribute( 'normal', new THREE.BufferAttribute( arrays.normal.slice(), 3 ) );
	if ( arrays.uv ) g.setAttribute( 'uv', new THREE.BufferAttribute( arrays.uv.slice(), 2 ) );
	if ( arrays.color ) g.setAttribute( 'color', new THREE.BufferAttribute( arrays.color.slice(), 4 ) );
	if ( arrays.skin ) g.setAttribute( 'skinIndex', new THREE.BufferAttribute( arrays.skin.slice(), 4 ) );
	if ( arrays.index ) g.setIndex( new THREE.BufferAttribute( arrays.index.slice(), 1 ) );

	if ( arrays.morphs ) {

		g.morphAttributes.position = arrays.morphs.map( a => new THREE.BufferAttribute( a.slice(), 3 ) );
		g.morphTargetsRelative = opts.relative === true;

	}

	if ( opts.groups ) {

		const total = arrays.index ? arrays.index.length : arrays.n;
		const third = Math.floor( total / 9 ) * 3;
		g.addGroup( 0, third, 0 );
		g.addGroup( third, third, 1 );
		g.addGroup( third * 2, total - third * 2, 0 );

	}

	if ( opts.alias ) {

		// normal and tangent are views onto the position array's own bytes: writes land in the data being read
		const position = g.attributes.position;
		g.setAttribute( 'normal', new THREE.BufferAttribute( new Float32Array( position.array.buffer, 0, position.count * 3 ), 3 ) );

	}

	if ( opts.interleaved ) {

		// position + normal in one InterleavedBuffer: the organ must leave this to stock
		const n = arrays.n, data = new Float32Array( n * 6 );

		for ( let i = 0; i < n; i ++ ) {

			data.set( arrays.position.subarray( i * 3, i * 3 + 3 ), i * 6 );
			if ( arrays.normal ) data.set( arrays.normal.subarray( i * 3, i * 3 + 3 ), i * 6 + 3 );

		}

		const ib = new THREE.InterleavedBuffer( data, 6 );
		g.setAttribute( 'position', new THREE.InterleavedBufferAttribute( ib, 3, 0 ) );
		g.setAttribute( 'normal', new THREE.InterleavedBufferAttribute( ib, 3, 3 ) );

	}

	return g;

}

// ---- snapshot and comparison ----------------------------------------------------------------

function snapAttr( a ) {

	if ( a === null || a === undefined ) return null;
	const src = a.isInterleavedBufferAttribute ? a.data : a;
	return { type: src.array.constructor.name, cls: a.constructor.name, itemSize: a.itemSize, count: a.count, normalized: a.normalized, array: src.array };

}

function vec( v ) { return [ v.x, v.y, v.z ]; }

export function snapshot( g ) {

	if ( g === null || g === undefined ) return g;

	const s = { attributes: {}, morph: {}, index: snapAttr( g.index ), groups: JSON.stringify( g.groups ), relative: g.morphTargetsRelative };
	for ( const name in g.attributes ) s.attributes[ name ] = snapAttr( g.attributes[ name ] );
	for ( const name in g.morphAttributes ) s.morph[ name ] = g.morphAttributes[ name ].map( snapAttr );
	s.box = g.boundingBox ? [ ...vec( g.boundingBox.min ), ...vec( g.boundingBox.max ) ] : null;
	s.sphere = g.boundingSphere ? [ ...vec( g.boundingSphere.center ), g.boundingSphere.radius ] : null;
	return s;

}

const stats = { nanPayload: 0 };

function cmpArray( a, b, where, errs ) {

	if ( a.constructor !== b.constructor ) { errs.push( `${where}: array type ${a.constructor.name} vs ${b.constructor.name}` ); return; }
	if ( a.length !== b.length ) { errs.push( `${where}: length ${a.length} vs ${b.length}` ); return; }

	const ua = new Uint8Array( a.buffer, a.byteOffset, a.byteLength ), ub = new Uint8Array( b.buffer, b.byteOffset, b.byteLength );
	const isFloat = a instanceof Float32Array || a instanceof Float64Array;
	const n = ua.length;

	// fast path: compare 4 bytes at a time when aligned
	if ( ( a.byteOffset & 3 ) === 0 && ( b.byteOffset & 3 ) === 0 && ( n & 3 ) === 0 ) {

		const wa = new Uint32Array( a.buffer, a.byteOffset, n >> 2 ), wb = new Uint32Array( b.buffer, b.byteOffset, n >> 2 );
		let same = true;
		for ( let i = 0, l = wa.length; i < l; i ++ ) if ( wa[ i ] !== wb[ i ] ) { same = false; break; }
		if ( same ) return;

	}

	let bad = 0, first = - 1;

	for ( let i = 0, l = a.length; i < l; i ++ ) {

		const x = a[ i ], y = b[ i ];

		if ( Object.is( x, y ) ) {

			if ( isFloat && x !== x ) {

				// both NaN: count payload differences
				const w = a.BYTES_PER_ELEMENT;
				for ( let k = 0; k < w; k ++ ) if ( ua[ i * w + k ] !== ub[ i * w + k ] ) { stats.nanPayload ++; break; }

			}

			continue;

		}

		if ( bad === 0 ) first = i;
		bad ++;

	}

	if ( bad > 0 ) errs.push( `${where}: ${bad} of ${a.length} elements differ, first at ${first}: stock ${a[ first ]} vs organ ${b[ first ]}` );

}

function cmpAttr( a, b, where, errs ) {

	if ( ( a === null ) !== ( b === null ) ) { errs.push( `${where}: presence differs` ); return; }
	if ( a === null ) return;
	for ( const k of [ 'type', 'cls', 'itemSize', 'count', 'normalized' ] ) if ( a[ k ] !== b[ k ] ) errs.push( `${where}.${k}: ${a[ k ]} vs ${b[ k ]}` );
	cmpArray( a.array, b.array, where, errs );

}

export function compare( a, b, errs = [] ) {

	if ( a === null || a === undefined || b === null || b === undefined ) {

		if ( a !== b ) errs.push( `result: ${a} vs ${b}` );
		return errs;

	}

	const names = Object.keys( a.attributes ), namesB = Object.keys( b.attributes );
	if ( names.join() !== namesB.join() ) errs.push( `attribute names: ${names} vs ${namesB}` );
	for ( const name of names ) if ( b.attributes[ name ] ) cmpAttr( a.attributes[ name ], b.attributes[ name ], name, errs );

	if ( Object.keys( a.morph ).join() !== Object.keys( b.morph ).join() ) errs.push( 'morph names differ' );
	for ( const name in a.morph ) ( a.morph[ name ] || [] ).forEach( ( m, i ) => cmpAttr( m, ( b.morph[ name ] || [] )[ i ] || null, `morph.${name}[${i}]`, errs ) );

	cmpAttr( a.index, b.index, 'index', errs );
	if ( a.groups !== b.groups ) errs.push( `groups: ${a.groups} vs ${b.groups}` );
	if ( a.relative !== b.relative ) errs.push( 'morphTargetsRelative differs' );

	for ( const k of [ 'box', 'sphere' ] ) {

		if ( ( a[ k ] === null ) !== ( b[ k ] === null ) ) { errs.push( `${k}: presence differs` ); continue; }
		if ( a[ k ] === null ) continue;
		for ( let i = 0; i < a[ k ].length; i ++ ) if ( ! Object.is( a[ k ][ i ], b[ k ][ i ] ) ) errs.push( `${k}[${i}]: stock ${a[ k ][ i ]} vs organ ${b[ k ][ i ]}` );

	}

	return errs;

}

// ---- operations -----------------------------------------------------------------------------

const M4 = [ 0.36, 0.48, - 0.8, 0, - 0.8, 0.6, 0, 0, 0.48, 0.64, 0.6, 0, 1.5, - 2.25, 3.125, 1 ];
const M4P = [ 1.2, 0.1, 0, 0.01, 0.3, 0.9, - 0.2, 0.02, 0, 0.4, 1.1, - 0.03, 5, - 6, 7, 1.5 ]; // projective: w divide
const M3 = [ 0.5, 0.25, - 1, 2, - 0.125, 0.75, 1.5, 3, - 0.3 ];

export function operations( THREE, BGU ) {

	const m4 = new THREE.Matrix4().fromArray( M4 ), m4p = new THREE.Matrix4().fromArray( M4P ), m3 = new THREE.Matrix3().fromArray( M3 );

	return {
		computeBoundingBox: { run: g => { g.computeBoundingBox(); return g; } },
		computeBoundingSphere: { run: g => { g.computeBoundingSphere(); return g; } },
		'Box3.setFromBufferAttribute': { run: g => { g.boundingBox = new THREE.Box3().setFromBufferAttribute( g.attributes.position ); return g; }, plain: true },
		computeVertexNormals: { run: g => { g.computeVertexNormals(); return g; } },
		'computeVertexNormals (reuse)': { run: g => { g.computeVertexNormals(); g.attributes.position.applyMatrix4( m4 ); g.computeVertexNormals(); return g; }, plain: true },
		normalizeNormals: { run: g => { g.normalizeNormals(); return g; }, needs: 'normal' },
		'attribute.applyMatrix4': { run: g => { g.attributes.position.applyMatrix4( m4 ); return g; }, plain: true },
		'attribute.applyMatrix4 (projective)': { run: g => { g.attributes.position.applyMatrix4( m4p ); return g; }, plain: true },
		'attribute.applyMatrix3': { run: g => { g.attributes.position.applyMatrix3( m3 ); if ( g.attributes.uv ) g.attributes.uv.applyMatrix3( m3 ); return g; }, plain: true },
		'attribute.applyNormalMatrix': { run: g => { g.attributes.normal.applyNormalMatrix( m3 ); return g; }, needs: 'normal', plain: true },
		'attribute.transformDirection': { run: g => { g.attributes.normal.transformDirection( m4 ); return g; }, needs: 'normal', plain: true },
		'geometry.applyMatrix4': { run: g => { g.computeBoundingBox(); g.computeBoundingSphere(); g.applyMatrix4( m4 ); return g; } },
		computeTangents: { run: g => { g.computeTangents(); return g; }, needs: 'uv', indexedOnly: true },
		'computeTangents (reuse)': { run: g => { g.setAttribute( 'tangent', new THREE.BufferAttribute( new Float32Array( g.attributes.position.count * 4 ).fill( 7 ), 4 ) ); g.computeTangents(); return g; }, needs: 'uv', indexedOnly: true, plain: true },
		toNonIndexed: { run: g => g.toNonIndexed(), indexedOnly: true },
		mergeVertices: { run: g => BGU.mergeVertices( g ), finite: true },
		'mergeVertices (tolerance 0.01)': { run: g => BGU.mergeVertices( g, 0.01 ), finite: true },
		mergeGeometries: { run: ( g, g2 ) => BGU.mergeGeometries( [ g, g2, g ], false ), two: true },
		'mergeGeometries (groups)': { run: ( g, g2 ) => BGU.mergeGeometries( [ g, g2 ], true ), two: true },
		'toTrianglesDrawMode (fan)': { run: g => BGU.toTrianglesDrawMode( g, THREE.TriangleFanDrawMode ) },
		'toTrianglesDrawMode (strip)': { run: g => BGU.toTrianglesDrawMode( g, THREE.TriangleStripDrawMode ) }
	};

}

// Runs one operation on one case both ways. Returns { errs, crossings }.
export function runCase( THREE, ops, opName, opts, seed ) {

	const op = ops[ opName ];
	const arrays = makeArrays( opts, seed );
	const arrays2 = op.two ? makeArrays( Object.assign( {}, opts, { n: Math.max( 3, Math.floor( opts.n / 2 ) ), tris: undefined } ), seed + 1 ) : null;
	const organ = globalThis[ Symbol.for( '3rs.geom' ) ];
	const cfg = globalThis.__3RS || ( globalThis.__3RS = {} );
	const quiet = console.error, quietW = console.warn;

	const once = off => {

		cfg.off = off;
		const g = build( THREE, arrays, opts ), g2 = arrays2 ? build( THREE, arrays2, opts ) : undefined;
		let logged = 0;
		console.error = console.warn = () => { logged ++; };

		try {

			const s = snapshot( op.run( g, g2 ) );
			if ( s ) s.logged = logged;
			return s;

		} finally {

			console.error = quiet; console.warn = quietW; cfg.off = undefined;

		}

	};

	const stock = once( true );
	const before = organ.stats.crossings;
	const mine = once( undefined );
	const crossings = organ.stats.crossings - before;

	const errs = compare( stock, mine );
	if ( stock && mine && stock.logged !== mine.logged ) errs.push( `console messages: stock ${stock.logged} vs organ ${mine.logged}` );
	return { errs, crossings };

}

export function applicable( op, opts ) {

	const attrs = opts.attrs || [];
	if ( op.needs && ! attrs.includes( op.needs ) && ! ( op.needs === 'normal' && opts.alias ) ) return false;
	if ( op.indexedOnly && ! opts.indexed ) return false;
	if ( op.finite && opts.special ) return true; // NaN keys are defined ("NaN,") and must merge alike
	if ( op.plain && opts.interleaved ) return false; // would throw or is meaningless on interleaved data
	return true;

}

export function caseList( sizes ) {

	const list = [];

	for ( const n of sizes ) {

		const big = n >= 1000000;
		const A = [ 'normal', 'uv' ];
		list.push( { name: 'soup', n: n - n % 3, attrs: A } );
		list.push( { name: 'indexed u32', n, indexed: true, u32: true, attrs: A } );

		if ( big ) {

			list.push( { name: 'indexed u32 degenerate+special', n, indexed: true, u32: true, attrs: A, degenerate: 0.05, special: 1e-5, groups: true } );
			continue;

		}

		list.push( { name: 'indexed u16', n, indexed: true, attrs: A } );
		list.push( { name: 'soup degenerate', n: n - n % 3, attrs: A, degenerate: 0.1 } );
		list.push( { name: 'indexed degenerate', n, indexed: true, u32: true, attrs: A, degenerate: 0.1 } );
		list.push( { name: 'soup special values', n: n - n % 3, attrs: A, special: 0.01 } );
		list.push( { name: 'indexed special values', n, indexed: true, u32: true, attrs: A, special: 0.01 } );
		list.push( { name: 'indexed signed zeros', n, indexed: true, u32: true, attrs: A, zeros: 0.2 } );
		list.push( { name: 'indexed groups', n, indexed: true, u32: true, attrs: A, groups: true } );
		list.push( { name: 'indexed welded + color + skin', n, indexed: true, u32: true, attrs: [ 'normal', 'uv', 'color', 'skin' ], weld: 4 } );
		list.push( { name: 'soup welded', n: n - n % 3, attrs: [ 'normal' ], weld: 6 } );
		list.push( { name: 'soup welded near zero', n: n - n % 3, attrs: [], weld: 3, scale: 2e-4, zeros: 0.05 } );
		list.push( { name: 'indexed morphs', n, indexed: true, u32: true, attrs: A, morphs: 3 } );
		list.push( { name: 'soup morphs relative', n: n - n % 3, attrs: A, morphs: 2, relative: true } );
		list.push( { name: 'indexed morphs special', n, indexed: true, u32: true, attrs: A, morphs: 2, relative: true, special: 0.001 } );
		list.push( { name: 'interleaved (stock path)', n, indexed: true, u32: true, attrs: A, interleaved: true } );
		list.push( { name: 'vertex count not a multiple of 3', n: n - n % 3 + 1, attrs: A } );
		list.push( { name: 'normal aliases position (stock path)', n: n - n % 3, attrs: [ 'uv' ], alias: true } );
		list.push( { name: 'indexed, normal aliases position (stock path)', n, indexed: true, u32: true, attrs: [ 'uv' ], alias: true } );

	}

	return list;

}

// ---- generators -----------------------------------------------------------------------------

// Seeded constructor arguments for the geometry classes whose buffers the kernel builds:
// defaults, ordinary values, fractional / zero / negative sizes, partial spheres, and segment
// counts on both sides of the Uint16 -> Uint32 index switch.
export function generatorCases( big ) {

	const rnd = mulberry32( 4242 );
	const R = ( a, b ) => a + ( b - a ) * rnd(), I = ( a, b ) => Math.floor( R( a, b + 1 ) );
	const PI = Math.PI;
	const list = [];
	const add = ( cls, ...args ) => list.push( { cls, args } );

	add( 'PlaneGeometry' ); add( 'PlaneGeometry', 2, 3 ); add( 'PlaneGeometry', 0, 0, 3, 3 ); add( 'PlaneGeometry', - 2, 5, 4, 1 );
	add( 'PlaneGeometry', 1, 1, 255, 255 ); add( 'PlaneGeometry', 1, 1, 255, 256 ); add( 'PlaneGeometry', 3, 1, 300, 300 );
	add( 'PlaneGeometry', 1, 1, 2.9, 3.1 ); add( 'PlaneGeometry', 1, 1, 0, 2 ); add( 'PlaneGeometry', 1, 1, - 2, 2 ); add( 'PlaneGeometry', NaN, 1, 2, 2 );
	add( 'PlaneGeometry', Infinity, 1, 2, 2 ); add( 'PlaneGeometry', '2', 1, 2, 2 ); add( 'PlaneGeometry', 1e-30, 1e30, 7, 3 );
	add( 'BoxGeometry' ); add( 'BoxGeometry', 2, 3, 4 ); add( 'BoxGeometry', 1, 1, 0, 2, 2, 1 ); add( 'BoxGeometry', - 1, 2, - 3, 2, 3, 4 );
	add( 'BoxGeometry', 1, 1, 1, 2.7, 1.2, 3.9 ); add( 'BoxGeometry', 1, 1, 1, 0, 1, 1 ); add( 'BoxGeometry', 1, 2, 3, 104, 104, 104 ); add( 'BoxGeometry', 1, 2, 3, 105, 105, 105 );
	add( 'BoxGeometry', NaN, 1, 1 ); add( 'BoxGeometry', 1, 1, 1, 1, NaN, 1 ); add( 'BoxGeometry', 0, 0, 0, 3, 3, 3 );
	add( 'SphereGeometry' ); add( 'SphereGeometry', 2, 8, 6 ); add( 'SphereGeometry', 1, 6, 4, 0, PI ); add( 'SphereGeometry', 1, 5, 5, 1, 2, 0.5, 1.5 );
	add( 'SphereGeometry', 1, 3, 2 ); add( 'SphereGeometry', 1, 1, 1 ); add( 'SphereGeometry', 1, 2.9, 2.9 ); add( 'SphereGeometry', 0, 8, 8 ); add( 'SphereGeometry', - 2, 8, 8 );
	add( 'SphereGeometry', 1, 8, 8, 0, PI * 2, 0, PI / 2 ); add( 'SphereGeometry', 1, 8, 8, 0, PI * 2, PI / 2, PI / 2 ); add( 'SphereGeometry', 1, 8, 8, 0, PI * 2, 0.3, 9 );
	add( 'SphereGeometry', 1, 8, 8, 0, PI * 2, - 1, 2 ); add( 'SphereGeometry', 1, 255, 255 ); add( 'SphereGeometry', 1, 255, 256 ); add( 'SphereGeometry', 1, 400, 300 );
	add( 'SphereGeometry', NaN, 8, 8 ); add( 'SphereGeometry', 1, NaN, 8 ); add( 'SphereGeometry', 1, 8, 8, NaN ); add( 'SphereGeometry', 1e20, 16, 8 ); add( 'SphereGeometry', 1, 8, 8, 0, 0 );

	for ( let i = 0; i < 60; i ++ ) {

		add( 'PlaneGeometry', R( - 50, 50 ), R( 0, 50 ), I( 1, 40 ), I( 1, 40 ) );
		add( 'BoxGeometry', R( - 5, 5 ), R( 0, 50 ), R( - 0.001, 0.001 ), I( 1, 12 ), I( 1, 12 ), I( 1, 12 ) );
		add( 'SphereGeometry', R( 0, 100 ), I( 1, 48 ), I( 1, 48 ), R( - 7, 7 ), R( - 7, 7 ), R( - 1, 4 ), R( - 1, 4 ) );

	}

	if ( big ) {

		add( 'PlaneGeometry', 10, 10, 1000, 1000 ); add( 'PlaneGeometry', 10, 10, 2235, 2235 );
		add( 'BoxGeometry', 1, 2, 3, 400, 400, 400 ); add( 'BoxGeometry', 1, 2, 3, 912, 912, 912 );
		add( 'SphereGeometry', 3, 1414, 707 ); add( 'SphereGeometry', 3, 3162, 1581 );

	}

	return list;

}

export function runGenerators( THREE, big, log = () => {} ) {

	const organ = globalThis[ Symbol.for( '3rs.geom' ) ];
	const cfg = globalThis.__3RS || ( globalThis.__3RS = {} );
	const rows = {};
	let cases = 0, failures = 0;

	for ( const c of generatorCases( big ) ) {

		const row = rows[ c.cls ] || ( rows[ c.cls ] = { op: 'new ' + c.cls, cases: 0, failed: 0, viaKernel: 0, errors: [] } );
		const make = off => { cfg.off = off; try { return snapshot( new THREE[ c.cls ]( ...c.args ) ); } finally { cfg.off = undefined; } };
		let errs;

		try {

			const stock = make( true );
			const before = organ.stats.crossings;
			const mine = make( undefined );
			if ( organ.stats.crossings > before ) row.viaKernel ++;
			errs = compare( stock, mine );

		} catch ( e ) {

			errs = [ 'threw: ' + ( e && e.stack || e ) ];

		}

		row.cases ++; cases ++;

		if ( errs.length > 0 ) {

			row.failed ++; failures ++;
			if ( row.errors.length < 4 ) row.errors.push( `${JSON.stringify( c.args )}: ${errs.slice( 0, 3 ).join( '; ' )}` );

		}

	}

	for ( const k in rows ) log( `${rows[ k ].failed === 0 ? 'ok  ' : 'FAIL'} ${rows[ k ].op}: ${rows[ k ].cases} cases, ${rows[ k ].viaKernel} through the kernel${rows[ k ].errors.length ? '\n     ' + rows[ k ].errors.join( '\n     ' ) : ''}` );
	return { rows: Object.values( rows ), cases, failures };

}

export function runAll( THREE, BGU, sizes, log = () => {} ) {

	const ops = operations( THREE, BGU );
	const rows = [];
	let seed = 1000, cases = 0, failures = 0;
	stats.nanPayload = 0;

	for ( const opName in ops ) {

		const row = { op: opName, cases: 0, failed: 0, viaKernel: 0, errors: [] };

		for ( const opts of caseList( sizes ) ) {

			if ( ! applicable( ops[ opName ], opts ) ) continue;
			seed ++;
			let r;

			try {

				r = runCase( THREE, ops, opName, opts, seed );

			} catch ( e ) {

				r = { errs: [ 'threw: ' + ( e && e.stack || e ) ], crossings: 0 };

			}

			row.cases ++; cases ++;
			if ( r.crossings > 0 ) row.viaKernel ++;

			if ( r.errs.length > 0 ) {

				row.failed ++; failures ++;
				if ( row.errors.length < 4 ) row.errors.push( `${opts.name} n=${opts.n}: ${r.errs.slice( 0, 3 ).join( '; ' )}` );

			}

		}

		log( `${row.failed === 0 ? 'ok  ' : 'FAIL'} ${opName}: ${row.cases} cases, ${row.viaKernel} through the kernel${row.errors.length ? '\n     ' + row.errors.join( '\n     ' ) : ''}` );
		rows.push( row );

	}

	const gen = runGenerators( THREE, sizes.some( n => n >= 1000000 ), log );
	return { rows: rows.concat( gen.rows ), cases: cases + gen.cases, failures: failures + gen.failures, nanPayload: stats.nanPayload };

}
