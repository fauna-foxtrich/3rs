// Picking organ against stock: side A runs everything stock, side B the kernel (run with alwaysWasm, so that small
// inputs reach it too). Each part builds its own objects from the shared random stream and records every field of every
// hit in the order the caller sees, raw ( object.raycast ) and sorted ( intersectObject ), or the resulting volumes.
//   lines, points, triangles, tree     rays
//   boxes, boxTree, spheres, distances bounds
//   userCode, alias, lifetime          what a caller can do in the middle, or hand in twice
export const name = 'picking';

export function run( ctx ) {

	const { THREE: T, rng: r, record, int, pick } = ctx;
	const rv = s => ( r() * 2 - 1 ) * s;
	const chance = p => r() < p;

	// ---- records ----

	const num = v => Object.is( v, - 0 ) ? '-0' : String( v );
	const flat = v => v === undefined ? 'u' : v === null ? 'n' : v.toArray ? v.toArray().map( num ).join( ',' ) : num( v );
	const ids = new Map();
	const id = o => {

		if ( ids.has( o ) === false ) ids.set( o, ids.size );
		return ids.get( o );

	};

	const dump = h => Object.keys( h ).map( k => k + '=' + ( k === 'object' ? id( h[ k ] ) : k === 'face' ? ( h.face ? [ h.face.a, h.face.b, h.face.c, h.face.materialIndex, flat( h.face.normal ) ].join( '/' ) : 'n' ) : flat( h[ k ] ) ) ).join( ' ' );
	const hits = ( label, list ) => record( label, list.length + '|' + list.map( dump ).join( '\n' ) );
	const attempt = ( label, f ) => {

		const { warn, error } = console, said = [];
		console.warn = console.error = ( ...a ) => said.push( String( a[ 0 ] ).slice( 0, 60 ) );
		try {

			f();

		} catch ( e ) {

			said.push( 'threw ' + e.constructor.name );

		} finally {

			console.warn = warn; console.error = error;

		}

		record( label + ' said', said.join( ';' ) );

	};

	const box = ( label, b ) => record( label, [ b.min, b.max ] );
	const ball = ( label, s ) => record( label, [ s.center, s.radius ] );

	// ---- attributes: every storage three can read ----

	const TYPES = [ Float32Array, Float32Array, Float32Array, Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float64Array ];

	function attribute( values, { nan = 0, special = 0 } = {} ) { // values: triples within [ - 1, 1 ]

		const Type = pick( TYPES ), float = Type === Float32Array || Type === Float64Array, bits = Type.BYTES_PER_ELEMENT * 8;
		const normalized = float ? chance( 0.05 ) && Type === Float32Array : chance( 0.7 );
		const signed = float || Type.name[ 0 ] === 'I', top = float ? 1 : signed ? 2 ** ( bits - 1 ) - 1 : 2 ** bits - 1;
		const scale = float ? 1 : normalized ? top : Math.min( top, 90 );
		const enc = v => {

			if ( float ) return v;
			v = Math.round( v * scale );
			return signed ? ( chance( 0.02 ) ? - top - 1 : v ) : Math.max( 0, v );

		};

		const n = values.length / 3, size = chance( 0.2 ) ? 4 : 3;
		const at = ( i, c ) => {

			if ( float && nan > 0 && chance( nan ) ) return NaN;
			if ( float && special > 0 && chance( special ) ) return pick( [ 0, - 0, Infinity, - Infinity, 1e30, 1e-30 ] );
			return enc( values[ 3 * i + c ] );

		};

		if ( chance( 0.3 ) ) {

			const stride = size + int( 5 ), offset = int( stride - size + 1 ), a = new Type( n * stride );
			for ( let i = 0; i < n; i ++ ) for ( let c = 0; c < 3; c ++ ) a[ i * stride + offset + c ] = at( i, c );
			const B = chance( 0.2 ) ? T.InstancedInterleavedBuffer : T.InterleavedBuffer;
			return new T.InterleavedBufferAttribute( new B( a, stride ), size, offset, normalized );

		}

		const a = new Type( n * size );
		for ( let i = 0; i < n; i ++ ) for ( let c = 0; c < 3; c ++ ) a[ i * size + c ] = at( i, c );
		return new T.BufferAttribute( a, size, normalized );

	}

	const cloud = n => Float32Array.from( { length: 3 * n }, () => chance( 0.03 ) ? 0 : rv( 1 ) );
	const path = n => {

		const a = new Float32Array( 3 * n ), p = [ rv( 1 ), rv( 1 ), rv( 1 ) ];
		for ( let i = 0; i < n; i ++ ) for ( let c = 0; c < 3; c ++ ) a[ 3 * i + c ] = p[ c ] = chance( 0.05 ) ? p[ c ] : Math.max( - 1, Math.min( 1, p[ c ] + rv( 0.4 ) ) );
		return a;

	};

	function place( o, s = 1 ) {

		o.position.set( rv( s ), rv( s ), rv( s ) );
		o.rotation.set( rv( 3 ), rv( 3 ), rv( 3 ) );
		o.scale.set( 0.5 + r(), 0.5 + r(), chance( 0.2 ) ? - 0.7 : 0.5 + r() );
		if ( chance( 0.1 ) ) o.scale.setScalar( 1 );
		if ( chance( 0.1 ) ) {

			o.updateMatrix(); o.matrixAutoUpdate = false;

		}

		if ( chance( 0.1 ) ) o.matrixWorld; // handed out
		if ( chance( 0.05 ) ) o.matrixWorld = new T.Matrix4();
		return o;

	}

	const caster = ( target, from = 5 ) => {

		const o = new T.Vector3( rv( from ), rv( from ), rv( from ) ), c = new T.Raycaster();
		if ( chance( 0.1 ) ) o.set( 0, 0, from );
		c.set( o, target.clone().sub( o ).normalize() );
		if ( chance( 0.1 ) ) c.ray.direction.set( pick( [ 0, - 0, 1 ] ), 0, pick( [ 1, - 1 ] ) );
		if ( chance( 0.05 ) ) c.ray.direction.set( 0, 0, 0 );
		if ( chance( 0.03 ) ) c.ray.direction.x = NaN;
		if ( chance( 0.25 ) ) c.near = r() * 6;
		if ( chance( 0.25 ) ) c.far = 2 + r() * 6;
		c.params.Line.threshold = pick( [ 0, 0.01, 0.1, 0.5, 1 ] );
		c.params.Points.threshold = pick( [ 0, 0.02, 0.1, 0.5, 1 ] );
		return c;

	};

	const aim = o => o.localToWorld( new T.Vector3( rv( 0.8 ), rv( 0.8 ), rv( 0.8 ) ) );

	function ranged( g, n ) {

		if ( chance( 0.35 ) ) g.setDrawRange( pick( [ 0, int( n ), 3 * int( n / 3 ), - 2 ] ), pick( [ Infinity, int( n ), 3 * int( n / 3 ), n + 9, 0 ] ) );
		return g;

	}

	function indexed( g, n, m ) {

		const I = pick( [ Uint16Array, Uint32Array, Uint32Array, Uint8Array ] ), a = new I( m );
		for ( let i = 0; i < m; i ++ ) a[ i ] = chance( 0.01 ) ? n + 3 : int( n );
		return g.setIndex( new T.BufferAttribute( a, 1 ) );

	}

	function cast( label, o ) {

		o.updateMatrixWorld();

		for ( let k = 0; k < 4; k ++ ) {

			const c = caster( aim( o ) );
			const raw = [];
			attempt( label, () => {

				o.raycast( c, raw ); hits( label + ' raw', raw );
				hits( label + ' sorted', c.intersectObject( o ) );

			} );

		}

	}

	// ---- lines, points ----

	for ( let round = 0; round < 40; round ++ ) {

		const n = pick( [ 0, 1, 2, 3, 5, 17, 40, 150, 401 ] ), odd = chance( 0.15 );
		const g = new T.BufferGeometry().setAttribute( 'position', attribute( path( n ), { nan: odd ? 0.01 : 0, special: odd ? 0.01 : 0 } ) );
		if ( n > 0 && chance( 0.4 ) ) indexed( g, Math.min( n, 250 ), int( 2 * n ) + 1 );
		ranged( g, n );
		if ( chance( 0.2 ) ) g.boundingSphere = new T.Sphere( new T.Vector3(), 3 );
		const o = place( new ( pick( [ T.Line, T.LineSegments, T.LineLoop, T.Points, T.Points ] ) )( g ) );
		cast( 'line/point ' + o.type, o );

		if ( n > 0 ) { // rewritten in place, no needsUpdate

			g.attributes.position.setXYZ( int( n ), rv( 1 ), rv( 1 ), rv( 1 ) );
			cast( 'line/point edited ' + o.type, o );

		}

	}

	// ---- triangles ----

	function mesh() {

		const src = pick( [ () => new T.SphereGeometry( 0.9, 4 + int( 8 ), 3 + int( 6 ) ), () => new T.BoxGeometry( 1.5, 1.5, 1.5, 1 + int( 3 ) ), () => new T.PlaneGeometry( 1.8, 1.8, 1 + int( 5 ), 1 + int( 5 ) ), () => new T.TorusKnotGeometry( 0.6, 0.2, 20, 5 ) ] )();
		if ( chance( 0.3 ) ) src.setIndex( null );
		const n = src.attributes.position.count, bad = chance( 0.1 ) ? 0.01 : 0;
		src.setAttribute( 'position', attribute( src.attributes.position.array, { nan: bad, special: bad } ) );
		if ( chance( 0.2 ) ) src.deleteAttribute( 'uv' );
		if ( chance( 0.2 ) ) src.deleteAttribute( 'normal' );
		if ( chance( 0.2 ) && src.attributes.uv ) src.setAttribute( 'uv1', src.attributes.uv.clone() );

		const kind = int( 5 ), morph = kind === 1 || kind === 3, skin = kind >= 2;
		if ( morph ) {

			const deltas = int( 4 );
			src.morphTargetsRelative = chance( 0.6 );
			src.morphAttributes.position = Array.from( { length: deltas }, () => attribute( cloud( n ).map( x => src.morphTargetsRelative ? x * 0.2 : x * 0.2 + rv( 0.5 ) ) ) );
			// r188: what a hit says of these goes through the morphs too, and through the bones
			for ( const name of [ 'uv', 'uv1', 'normal' ] ) if ( src.attributes[ name ] && chance( 0.4 ) ) {

				const wide = name === 'normal' ? 3 : 2;
				src.morphAttributes[ name ] = Array.from( { length: chance( 0.8 ) ? deltas : int( 4 ) }, () => name === 'normal' ? attribute( cloud( n ) ) : new T.BufferAttribute( Float32Array.from( { length: wide * n }, () => rv( 0.5 ) ), wide ) );

			}

		}

		if ( skin ) {

			const si = new ( pick( [ Uint16Array, Uint8Array, Float32Array ] ) )( 4 * n ), sw = new Float32Array( 4 * n );
			for ( let i = 0; i < 4 * n; i ++ ) {

				si[ i ] = int( 4 ); sw[ i ] = chance( 0.3 ) ? 0 : r();

			}

			if ( chance( 0.05 ) ) si[ int( n ) * 4 ] = 9; // no such bone
			src.setAttribute( 'skinIndex', new T.BufferAttribute( si, 4 ) );
			src.setAttribute( 'skinWeight', chance( 0.3 ) ? new T.BufferAttribute( Uint8Array.from( sw, x => x * 255 ), 4, true ) : new T.BufferAttribute( sw, 4 ) );

		}

		const mat = () => new T.MeshBasicMaterial( { side: pick( [ T.FrontSide, T.BackSide, T.DoubleSide ] ) } );
		const count = src.index ? src.index.count : n;
		let m = mat();
		if ( chance( 0.3 ) ) {

			m = [ mat(), mat(), mat() ]; src.clearGroups();
			for ( let s = 0; s < count; ) {

				const c = chance( 0.85 ) ? 3 * ( 1 + int( count / 9 ) ) : 1 + int( count / 4 ); src.addGroup( s, c, int( 3 ) ); s += chance( 0.9 ) ? c : 3;

			}

		} else ranged( src, count );

		const o = skin ? new T.SkinnedMesh( src, m ) : new T.Mesh( src, m );
		if ( morph ) for ( let i = 0; i < o.morphTargetInfluences.length; i ++ ) o.morphTargetInfluences[ i ] = pick( [ 0, 1, rv( 1 ) ] );
		place( o );

		if ( skin ) {

			const bones = Array.from( { length: 4 }, () => new T.Bone() );
			bones.forEach( ( b, i ) => ( i ? bones[ int( i ) ] : o ).add( b ) );
			bones.forEach( b => b.position.set( rv( 0.3 ), rv( 0.3 ), rv( 0.3 ) ) );
			o.updateMatrixWorld( true );
			o.bindMode = pick( [ T.AttachedBindMode, T.DetachedBindMode ] );
			o.bind( new T.Skeleton( bones ) );
			bones.forEach( b => b.rotation.set( rv( 0.5 ), rv( 0.5 ), rv( 0.5 ) ) );

		}

		return o;

	}

	for ( let round = 0; round < 60; round ++ ) {

		const o = mesh();
		cast( 'mesh ' + o.type, o );
		const v = new T.Vector3(), b = new T.Box3();
		attempt( 'precise', () => box( 'precise', b.setFromObject( o, true ) ) );
		attempt( 'loose', () => box( 'loose', b.expandByObject( o ) ) );
		attempt( 'vertex', () => record( 'vertex', o.getVertexPosition( 0, v ) ) );
		o.position.x += 0.1; if ( o.morphTargetInfluences ) o.morphTargetInfluences[ 0 ] = r();
		cast( 'mesh moved', o );

	}

	// ---- trees ----

	let nested = false;
	class Odd extends T.Mesh {

		raycast( c, list ) {

			const k = this.odd;
			if ( k !== 1 ) super.raycast( c, list );
			if ( k === 2 ) this.parent.position.x += 0.5, this.parent.updateMatrixWorld( true );
			if ( k === 3 ) list.push( { distance: 1, point: new T.Vector3( 1, 2, 3 ), object: this } );
			if ( k === 4 && this.parent.children.length > 1 ) this.parent.remove( this.parent.children[ this.parent.children.length - 1 ] );
			if ( k === 5 ) c.far = 7;
			if ( k === 6 && nested === false ) { // one level: it meets itself again

				nested = true;
				try {

					new T.Raycaster( c.ray.origin, c.ray.direction ).intersectObject( this.parent ).slice( 0, 3 ).forEach( h => list.push( h ) );

				} finally {

					nested = false;

				}

			}

			return k !== 1;

		}

	}

	class OddLayers extends T.Layers {

		test( l ) {

			return this.flip !== ( super.test( l ) );

		}

	}

	for ( let round = 0; round < 14; round ++ ) {

		const root = new T.Scene(), nodes = [ root ], n = pick( [ 1, 5, 40, 300, 620 ] ), odd = round % 3 === 0 ? 0.04 : 0;
		const geos = [ new T.BoxGeometry( 0.6, 0.6, 0.6 ), new T.SphereGeometry( 0.4, 8, 6 ), new T.BufferGeometry().setAttribute( 'position', new T.BufferAttribute( cloud( 30 ), 3 ) ), new T.BufferGeometry() ];
		const mats = [ new T.MeshBasicMaterial(), new T.MeshBasicMaterial( { side: T.DoubleSide } ) ];
		if ( chance( 0.7 ) ) geos.slice( 0, 3 ).forEach( g => g.computeBoundingSphere() );
		if ( chance( 0.3 ) ) geos[ 0 ].boundingSphere = new T.Sphere( new T.Vector3( 0, 0, 0 ), pick( [ - 1, 0, 0.2, NaN ] ) );

		for ( let i = 0; i < n; i ++ ) {

			const k = r();
			let o;
			if ( k < odd ) {

				o = new Odd( geos[ int( 2 ) ], pick( mats ) ); o.odd = int( 7 );

			} else if ( k < 0.6 ) o = new T.Mesh( geos[ int( 2 ) ], chance( 0.03 ) ? mats : pick( mats ) );
			else if ( k < 0.65 ) o = new T.Group();
			else if ( k < 0.72 ) o = new T.Points( geos[ 2 ] );
			else if ( k < 0.8 ) o = new ( pick( [ T.Line, T.LineSegments, T.LineLoop ] ) )( geos[ 2 ] );
			else if ( k < 0.83 ) o = new T.Sprite();
			else if ( k < 0.86 ) {

				o = new T.LOD(); o.addLevel( new T.Mesh( geos[ 0 ], mats[ 0 ] ), 0 ); o.addLevel( new T.Mesh( geos[ 1 ], mats[ 0 ] ), 4 );

			} else if ( k < 0.88 ) {

				o = new T.InstancedMesh( geos[ 0 ], mats[ 0 ], 5 );
				for ( let j = 0; j < 5; j ++ ) o.setMatrixAt( j, new T.Matrix4().makeTranslation( rv( 2 ), rv( 2 ), rv( 2 ) ) );

			} else if ( k < 0.9 ) o = new T.Mesh( geos[ 3 ], mats[ 0 ] );
			else if ( k < 0.91 ) {

				o = new T.Mesh( geos[ 0 ], mats[ 0 ] ); o.material = undefined;

			} else o = new T.Mesh( geos[ int( 2 ) ], pick( mats ) );

			place( o, 3 );
			if ( chance( 0.1 ) ) o.layers.set( int( 3 ) );
			if ( odd > 0 && chance( 0.03 ) ) {

				o.layers = new OddLayers(); o.layers.flip = chance( 0.5 );

			}

			if ( odd > 0 && chance( 0.02 ) ) Object.defineProperty( o, 'raycast', { value: () => false } );
			nodes[ int( nodes.length ) ].add( o ); // equal transforms below give equal distances
			nodes.push( o );
			if ( chance( 0.05 ) && o.isMesh && ! o.isInstancedMesh && o.constructor === T.Mesh ) for ( let j = 0; j < 3; j ++ ) o.parent.add( o.clone( false ) );

		}

		root.updateMatrixWorld();

		for ( let k = 0; k < 6; k ++ ) {

			const c = caster( new T.Vector3( rv( 2 ), rv( 2 ), rv( 2 ) ), 9 );
			c.layers.mask = pick( [ 1, 1, 3, - 1 ] );
			if ( chance( 0.8 ) ) c.camera = new T.PerspectiveCamera();
			if ( chance( 0.05 ) ) c.params.Points.threshold = NaN;
			const list = chance( 0.3 ) ? [ { distance: 2, object: root } ] : [];
			attempt( 'tree', () => {

				hits( 'tree', k % 3 === 0 ? c.intersectObjects( root.children, chance( 0.7 ), list ) : k % 3 === 1 ? c.intersectObject( root, true, list ) : c.intersectObjects( [ root, nodes[ int( nodes.length ) ], root ] ) );

			} );
			record( 'tree far', [ c.far, root.children.length ] );
			if ( chance( 0.5 ) ) {

				const o = pick( nodes ); o.position.x += rv( 1 ); root.updateMatrixWorld();

			}

		}

		for ( const o of nodes ) if ( o.isMesh && o.material === undefined ) o.material = mats[ 0 ];
		const b = new T.Box3();
		for ( let k = 0; k < 3; k ++ ) {

			const o = pick( nodes );
			o.position.y += rv( 1 ); o.scale.x *= pick( [ 1, - 1, 0 ] ); // not updated by hand: expandByObject does it
			const target = k === 2 ? root : o;
			attempt( 'box tree', () => box( 'box tree', chance( 0.5 ) ? b.setFromObject( target ) : b.expandByObject( target ) ) );
			attempt( 'box tree precise', () => box( 'box tree precise', b.setFromObject( target, true ) ) );
			record( 'box tree matrices', nodes.slice( 0, 60 ).map( x => x.matrixWorld ) );

		}

	}

	// ---- arrays, attributes, distances ----

	for ( let round = 0; round < 150; round ++ ) {

		const n = pick( [ 0, 1, 2, 3, 8, 33, 200 ] ), odd = chance( 0.3 ), o = { nan: odd ? 0.03 : 0, special: odd ? 0.1 : 0 };
		const a = attribute( cloud( n ), o ), b = new T.Box3( new T.Vector3( 1, 2, 3 ), new T.Vector3( 4, 5, 6 ) ), g = new T.BufferGeometry().setAttribute( 'position', a );
		box( 'attribute', b.setFromBufferAttribute( a ) );
		const flatten = ( a.isInterleavedBufferAttribute ? a.data.array : a.array );
		attempt( 'array', () => box( 'array', b.setFromArray( flatten ) ) );
		attempt( 'plain array', () => box( 'plain array', b.setFromArray( Array.from( flatten ) ) ) );
		const pts = Array.from( { length: n }, ( _, i ) => new T.Vector3().fromBufferAttribute( a, i ) );
		box( 'points', b.setFromPoints( pts ) );
		const s = new T.Sphere( new T.Vector3( 9, 9, 9 ), 9 );
		ball( 'sphere', s.setFromPoints( pts ) );
		ball( 'sphere at', s.setFromPoints( pts, new T.Vector3( 1, 0, 0 ) ) );
		attempt( 'geometry', () => {

			g.computeBoundingBox(); g.computeBoundingSphere(); box( 'geometry box', g.boundingBox ); ball( 'geometry sphere', g.boundingSphere );

		} );
		if ( n > 0 && chance( 0.3 ) ) {

			g.morphAttributes.position = [ attribute( cloud( n ), o ) ]; g.morphTargetsRelative = chance( 0.5 );
			attempt( 'geometry morph', () => {

				g.computeBoundingBox(); g.computeBoundingSphere(); box( 'geometry box', g.boundingBox ); ball( 'geometry sphere', g.boundingSphere );

			} );

		}

		const l = new ( pick( [ T.Line, T.LineSegments, T.LineLoop ] ) )( g );
		attempt( 'distances', () => {

			const d = l.computeLineDistances().geometry.attributes.lineDistance;
			record( 'distances', [ d.array, d.itemSize, d.count, d.array instanceof Float32Array ? 1 : 0, d.array.buffer.byteLength === d.array.byteLength ? 1 : 0 ] );

		} );

	}

	// ---- user code in the middle ----

	{

		const g = new T.BufferGeometry().setAttribute( 'position', new T.BufferAttribute( path( 80 ), 3 ) );
		const o = new T.Line( g ); o.updateMatrixWorld();
		const intoRay = ( c, i ) => { // the three vertices of the triangle there, around the ray

			const a = g.attributes.position.array, q = c.ray.origin;
			for ( let k = 0, v = 3 * ( Math.floor( i / 3 ) % 26 ); k < 3; k ++, v ++ ) a.set( [ q.x + [ - 0.1, 0.1, 0 ][ k ], q.y + [ - 0.1, - 0.1, 0.1 ][ k ], 0.01 * v ], 3 * v );

		};

		const tests = {

			// each hit brings a later vertex, one that was no candidate before, into the ray
			far: c => {

				let k = 0, f = 50;
				Object.defineProperty( c, 'far', { configurable: true, get: () => {

					intoRay( c, 3 * k ++ + 40 ); return f;

				}, set: v => {

					f = v;

				} } );

			},
			push: ( c, list ) => {

				list.push = function ( h ) {

					intoRay( c, ( h.index !== undefined ? h.index : h.face.a ) + 7 ); return Array.prototype.push.call( this, h );

				};

			},
			getX: () => {

				g.attributes.position.getX = function ( i ) {

					return this.array[ 3 * i ] + 0.1;

				};

			},
			origin: c => {

				const q = c.ray.origin.clone(); Object.defineProperty( c.ray, 'origin', { configurable: true, get: () => q } );

			},
			grow: c => {

				const n = c.near; Object.defineProperty( c, 'near', { configurable: true, get: () => {

					if ( ctx.slab.grow ) ctx.slab.grow(); return n;

				} } );

			}
		};

		for ( const key of Object.keys( tests ) ) for ( const kind of [ T.Line, T.Points, T.LineSegments, T.Mesh ] ) {

			const keep = g.attributes.position.array.slice();
			const p = new kind( g ), c = new T.Raycaster( new T.Vector3( rv( 2 ), rv( 2 ), 5 ), new T.Vector3( 0, 0, - 1 ) ), list = [];
			c.params.Line.threshold = c.params.Points.threshold = 0.6;
			if ( p.isMesh ) p.material.side = T.DoubleSide;
			p.updateMatrixWorld();
			tests[ key ]( c, list );
			attempt( 'user ' + key, () => {

				p.raycast( c, list ); hits( 'user ' + key, list );
				const root = new T.Group(); for ( let i = 0; i < 6; i ++ ) root.add( new kind( g, p.material ) );
				root.updateMatrixWorld(); list.length = 0;
				hits( 'user tree ' + key, c.intersectObject( root, true, list ) );

			} );
			delete g.attributes.position.getX;
			g.attributes.position.array.set( keep );

		}

	}

	// ---- subclasses and patched prototypes ----

	{

		class Wide extends T.Mesh {

			getVertexPosition( i, v ) {

				return super.getVertexPosition( i, v ).multiplyScalar( 1.2 );

			}

		}
		class Moved extends T.Mesh { // r188: this is what a ray asks, not getVertexPosition

			getVertexAttribute( name, i, v ) {

				super.getVertexAttribute( name, i, v ); v.x += name === 'position' ? 0.3 : 0.1; return v;

			}

		}
		class MovedSkin extends T.SkinnedMesh {

			getVertexAttribute( name, i, v ) {

				super.getVertexAttribute( name, i, v ); v.y += name === 'position' ? 0.2 : 0.1; return v;

			}

		}
		class SkinPosition extends T.SkinnedMesh {

			getVertexPosition( i, v ) {

				return super.getVertexPosition( i, v ).multiplyScalar( 1.2 );

			}

		}
		class Bones extends T.SkinnedMesh {

			applyBoneTransform( i, v ) {

				return v.addScalar( 0.05 );

			}

		}
		class Loud extends T.Box3 {

			expandByPoint( p ) {

				this.n = ( this.n || 0 ) + 1; return super.expandByPoint( p );

			}

		}
		class Counted extends T.Box3 {

			union( b ) {

				this.n = ( this.n || 0 ) + 1; return super.union( b );

			}

		}
		const g = new T.SphereGeometry( 1, 40, 30 ), n = g.attributes.position.count;
		g.setAttribute( 'skinIndex', new T.BufferAttribute( new Uint16Array( 4 * n ), 4 ) );
		g.setAttribute( 'skinWeight', new T.BufferAttribute( new Float32Array( 4 * n ).fill( 0.25 ), 4 ) );
		const root = new T.Group(), c = new T.Raycaster( new T.Vector3( 0.1, 0.2, 5 ), new T.Vector3( 0, 0, - 1 ) );
		for ( const K of [ Wide, Moved, Bones, MovedSkin, SkinPosition, T.SkinnedMesh, T.Mesh ] ) {

			const m = new K( g );
			if ( m.isSkinnedMesh ) {

				const b = new T.Bone(); m.add( b ); m.bind( new T.Skeleton( [ b ] ) );

			}

			root.add( m );
			m.updateMatrixWorld();
			hits( 'subclass', c.intersectObject( m ) );
			box( 'subclass box', new T.Box3().setFromObject( m, true ) );

		}

		const mg = new T.SphereGeometry( 1, 40, 30 );
		mg.morphAttributes.position = [ new T.BufferAttribute( cloud( n ).map( x => 0.1 * x ), 3 ) ];
		mg.morphAttributes.normal = [ new T.BufferAttribute( cloud( n ), 3 ) ];
		mg.morphTargetsRelative = true;
		const mm = new T.Mesh( mg ); mm.morphTargetInfluences[ 0 ] = 0.7; mm.updateMatrixWorld(); root.add( mm );
		{ // user code that a hit runs through a morph target: it brings the last triangle, no candidate before, into the ray

			const a = mg.morphAttributes.normal[ 0 ], keep = mg.attributes.position.array.slice();
			mm.material.side = T.DoubleSide;
			a.getX = function ( i ) {

				const p = mg.attributes.position, k = mg.index;
				for ( let j = 0; j < 3; j ++ ) p.setXYZ( k.getX( k.count - 3 + j ), [ - 5, 5, 0 ][ j ], [ - 5, - 5, 5 ][ j ], 0.3 );
				return this.array[ 3 * i ];

			};
			hits( 'morphed normal of the user', c.intersectObject( mm ) );
			delete a.getX; mg.attributes.position.array.set( keep );
			hits( 'morphed normal', c.intersectObject( mm ) );

		}

		for ( const K of [ Loud, Counted ] ) for ( const f of [ b => b.setFromObject( root ), b => b.setFromObject( root, true ), b => b.setFromBufferAttribute( g.attributes.position ), b => b.setFromArray( g.attributes.position.array ), b => b.setFromBufferAttribute( new T.BufferAttribute( new Int8Array( 30 ), 3, true ) ) ] ) {

			const b = f( new K() );
			box( 'subclass of Box3', b ); record( 'calls', b.n === undefined ? - 1 : b.n );

		}

		// prototypes patched after everything has run, and often enough for the raycast organ to have built its BVH
		for ( let k = 0; k < 40; k ++ ) hits( 'before patches', c.intersectObject( root.children[ 6 ] ) ); // the plain mesh
		const patch = ( proto, key, make, label ) => {

			const stock = proto[ key ];
			proto[ key ] = make( stock );
			try {

				for ( const o of root.children ) attempt( label, () => hits( label, c.intersectObject( o ) ) ); // (one of them may throw: a bone number of 0.25)
				attempt( label, () => box( label + ' box', new T.Box3().setFromObject( root, true ) ) );
				box( label + ' loose', new T.Box3().setFromObject( root ) );
				box( label + ' attr', new T.Box3().setFromBufferAttribute( new T.BufferAttribute( Int8Array.from( cloud( 12 ), x => x * 100 ), 3, true ) ) );

			} finally {

				proto[ key ] = stock;

			}

		};

		const off = f => function ( ...a ) {

			return f.apply( this, a ) + 0.25;

		};

		patch( T.BufferAttribute.prototype, 'getX', off, 'patched getX' );
		patch( T.BufferAttribute.prototype, 'getZ', off, 'patched getZ' );
		patch( T.Mesh.prototype, 'getVertexPosition', f => function ( i, v ) {

			f.call( this, i, v ); v.x += 0.3; return v; // sideways: the ray meets other triangles

		}, 'patched getVertexPosition' );
		for ( const K of [ T.Mesh, T.SkinnedMesh ] ) patch( K.prototype, 'getVertexAttribute', f => function ( name, i, v ) {

			f.call( this, name, i, v ); if ( name === 'position' ) v.x += 0.3; return v;

		}, 'patched getVertexAttribute' );
		patch( T.Vector4.prototype, 'fromBufferAttribute', f => function ( ...a ) {

			f.apply( this, a ); this.x += 0.3; return this;

		}, 'patched Vector4.fromBufferAttribute' );
		patch( T.SkinnedMesh.prototype, 'applyBoneTransform', () => ( i, v ) => v.multiplyScalar( 1.1 ), 'patched applyBoneTransform' );
		const cloudy = new T.BufferGeometry().setAttribute( 'position', new T.BufferAttribute( path( 60 ), 3 ) );
		const others = [ T.Line, T.LineSegments, T.Points ].map( K => new K( cloudy ) );
		others.forEach( o => o.updateMatrixWorld() );
		const also = ( proto, key, make, label ) => {

			const stock = proto[ key ];
			proto[ key ] = make( stock );
			try {

				c.params.Line.threshold = c.params.Points.threshold = 0.4;
				for ( const o of root.children ) attempt( label, () => hits( label, c.intersectObject( o ) ) );
				others.forEach( o => hits( label + ' ' + o.type, c.intersectObject( o ) ) );

			} finally {

				proto[ key ] = stock;

			}

		};

		also( T.Ray.prototype, 'distanceSqToSegment', f => function ( ...a ) { // further away: other segments count

			return f.apply( this, a ) * 0.2;

		}, 'patched distanceSqToSegment' );
		also( T.Ray.prototype, 'distanceSqToPoint', f => function ( p ) {

			return f.call( this, p ) * 0.2;

		}, 'patched distanceSqToPoint' );
		also( T.Ray.prototype, 'intersectTriangle', f => function ( a, b, d, cull, t ) {

			return f.call( this, a, b, d, false, t ); // back faces too

		}, 'patched intersectTriangle' );
		also( T.Vector3.prototype, 'fromBufferAttribute', f => function ( ...a ) {

			f.apply( this, a ); this.x += 0.2; return this;

		}, 'patched fromBufferAttribute' );
		patch( T.Mesh.prototype, 'raycast', f => function ( ...a ) {

			f.apply( this, a ); a[ 1 ].push( { distance: 3, object: this } );

		}, 'patched raycast' );
		patch( T.Mesh.prototype, '_computeIntersections', f => function ( ...a ) {

			f.apply( this, a ); a[ 1 ].push( { distance: 3, object: this } );

		}, 'patched _computeIntersections' );
		patch( T.Layers.prototype, 'test', () => () => false, 'patched layers' );
		patch( T.Box3.prototype, 'expandByPoint', f => function ( p ) {

			return f.call( this, p.clone().multiplyScalar( 2 ) );

		}, 'patched expandByPoint' );
		patch( T.Box3.prototype, 'union', f => function ( b ) {

			f.call( this, b ); this.max.x += 1; return this;

		}, 'patched union' );
		patch( T.Box3.prototype, 'setFromPoints', f => function ( p ) {

			f.call( this, p ); this.min.z -= 1; return this;

		}, 'patched setFromPoints' );
		patch( T.Box3.prototype, 'applyMatrix4', f => function ( m ) {

			f.call( this, m ); this.min.z -= 1; return this;

		}, 'patched applyMatrix4' );
		patch( T.BufferGeometry.prototype, 'computeBoundingBox', f => function () {

			f.call( this ); this.boundingBox.max.y += 1;

		}, 'patched computeBoundingBox' );
		patch( T.Object3D.prototype, 'updateWorldMatrix', f => function ( ...a ) {

			this.position.x += 0.1; return f.apply( this, a );

		}, 'patched updateWorldMatrix' );

	}

	// ---- aliasing ----

	{

		const b = new T.Box3(), pts = Array.from( { length: 9 }, () => new T.Vector3( rv( 1 ), rv( 1 ), rv( 1 ) ) );
		b.setFromPoints( pts ); pts[ 4 ] = b.max; pts[ 7 ] = b.min;
		box( 'aliased box', b.setFromPoints( pts ) );
		const s = new T.Sphere(); pts[ 3 ] = s.center;
		ball( 'aliased sphere', s.setFromPoints( pts ) );
		const m = new T.Mesh( new T.BoxGeometry() ), root = new T.Group().add( m, new T.Mesh( new T.SphereGeometry( 2, 5, 4 ) ) );
		m.geometry.computeBoundingBox();
		box( 'aliased geometry box', m.geometry.boundingBox.setFromObject( root ) );
		box( 'aliased geometry box', m.geometry.boundingBox.expandByObject( root ) );
		m.boundingBox = new T.Box3( new T.Vector3( - 1, - 1, - 1 ), new T.Vector3( 0, 0, 0 ) );
		box( 'own box', new T.Box3().setFromObject( root ) );
		m.boundingBox.makeEmpty();
		box( 'empty box', new T.Box3().setFromObject( root ) );

	}

	// ---- a group and a draw range that both start below 0: stock reads vertices that are not there ----

	for ( const Type of [ Float64Array, Int16Array ] ) for ( const withIndex of [ false, true ] ) {

		const g = new T.BufferGeometry(), at = Array( 24 ).fill( [ - 1, - 1, 0, 1, - 1, 0, 0, 1, 0 ] ).flat();
		g.setAttribute( 'position', new T.BufferAttribute( new Type( at ), 3 ) );
		if ( withIndex ) g.setIndex( new T.BufferAttribute( Uint16Array.from( { length: 72 }, ( _, i ) => i ), 1 ) );
		g.boundingSphere = new T.Sphere( new T.Vector3(), 9 );
		g.addGroup( - 3, 75, 0 ); g.setDrawRange( - 3, 75 );
		const o = new T.Mesh( g, [ new T.MeshBasicMaterial() ] ), found = [];
		attempt( 'negative start', () => { o.raycast( new T.Raycaster( new T.Vector3( 0, 0, 1 ), new T.Vector3( 0, 0, - 1 ) ), found ); } );
		hits( 'negative start', found );

	}

	// ---- odd input that must reach stock (review of release 2): an index that is every second number of an interleaved buffer,
	// a vertex count below 0, a skinned mesh without a skeleton, a ray that goes nowhere, an instance count below 0 ----

	const down = ( x, y = 0 ) => new T.Raycaster( new T.Vector3( x, y, 9 ), new T.Vector3( 0, 0, - 1 ) );
	const shoot = ( label, o, ray ) => { const found = []; attempt( label, () => { o.raycast( ray, found ); } ); hits( label, found ); };
	const odd = ( Type, at, index ) => { const g = new T.BufferGeometry(); g.setAttribute( 'position', new T.BufferAttribute( new Type( at ), 3 ) ); g.index = index; g.boundingSphere = new T.Sphere( new T.Vector3(), 900 ); return g; };

	for ( const what of [ 'interleaved', 'negative count' ] ) {

		const index = n => {

			if ( what !== 'interleaved' ) return new T.BufferAttribute( Uint16Array.from( { length: n }, ( _, i ) => i ), 1 );
			const a = new Uint16Array( 2 * n );
			for ( let i = 0; i < n; i ++ ) { a[ 2 * i ] = n - 1; a[ 2 * i + 1 ] = i; }
			return new T.InterleavedBufferAttribute( new T.InterleavedBuffer( a, 2 ), 1, 1 );

		};

		const row = Array.from( { length: 600 }, ( _, i ) => i % 3 ? 0 : i / 3 ), tris = Array.from( { length: 60 }, ( _, i ) => [ i * 3 - 1, - 1, 0, i * 3 + 1, - 1, 0, i * 3, 1, 0 ] ).flat();
		const list = [ new T.Points( odd( Float32Array, row, index( 200 ) ) ), new T.Line( odd( Float32Array, row, index( 200 ) ) ), new T.LineSegments( odd( Float32Array, row, index( 200 ) ) ), new T.Mesh( odd( Int16Array, tris, index( 180 ) ), new T.MeshBasicMaterial() ) ];
		for ( const o of list ) { if ( what !== 'interleaved' ) o.geometry.attributes.position.count = - 1; shoot( what + ' ' + o.type, o, down( 60 ) ); }

	}

	// a count beyond the end of the array: stock reads undefined there, and a line with such an end is a hit at distance NaN.
	// The line before it is long, whole and far from the ray, so its vertices are what a kernel left with old memory would see

	for ( const K of [ T.Line, T.LineSegments, T.LineLoop, T.Points ] ) {

		const away = Array.from( { length: 600 }, ( _, i ) => i % 3 === 1 ? 500 : i );
		shoot( 'whole ' + K.name, new K( odd( Float32Array, away, null ) ), down( 0 ) );
		const o = new K( odd( Float32Array, away.slice( 0, 300 ), null ) );
		o.geometry.attributes.position.count = 200;
		shoot( 'short array ' + K.name, o, down( 0 ) );

	}

	{

		const skinned = ( index ) => {

			const g = odd( Float32Array, Array( 180 ).fill( 1 ), index );
			g.setAttribute( 'skinIndex', new T.BufferAttribute( new Uint16Array( 240 ), 4 ) ); g.setAttribute( 'skinWeight', new T.BufferAttribute( new Float32Array( 240 ).fill( 1 ), 4 ) );
			const o = new T.SkinnedMesh( g, new T.MeshBasicMaterial() );
			o.bind( new T.Skeleton( [ new T.Bone() ] ) ); o.boundingSphere = g.boundingSphere;
			return o;

		};

		const none = skinned( null ); none.skeleton = null;
		shoot( 'no skeleton', none, down( 0 ) );
		const past = Uint16Array.from( { length: 60 }, ( _, i ) => i === 59 ? 70 : i );
		shoot( 'no direction', skinned( new T.BufferAttribute( past, 1 ) ), new T.Raycaster( new T.Vector3(), new T.Vector3( 0, 0, 0 ) ) );

		const less = new T.InstancedMesh( new T.BoxGeometry(), new T.MeshBasicMaterial(), 2 );
		less.boundingSphere = new T.Sphere( new T.Vector3(), 10 );
		for ( const n of [ - 1, NaN, 0 ] ) { less.count = n; shoot( 'instances ' + n, less, down( 0 ) ); if ( less.geometry.boundingSphere !== null ) throw new Error( 'instances ' + n + ': the geometry got a bounding sphere, which r187 does not make' ); } // (side A asks too)

		const g = new T.BoxGeometry(), bare = new T.InstancedMesh( g, new T.MeshBasicMaterial(), 0 );
		g.computeBoundingBox = g.computeBoundingSphere = () => {};
		attempt( 'no instances, no box', () => bare.computeBoundingBox() ); box( 'no instances, no box', bare.boundingBox );
		attempt( 'no instances, no sphere', () => bare.computeBoundingSphere() ); ball( 'no instances, no sphere', bare.boundingSphere );

	}

	// ---- what no case above could see (3rs/tools/picking-mutants.py, release 2) ----

	const strip = () => { // triangles, segments and points along x, all near the plane z = 0

		const at = Array.from( { length: 60 }, ( _, i ) => [ i * 3 - 1, - 1, 0, i * 3 + 1, - 1, 0, i * 3, 1, 0 ] ).flat();
		return at;

	};

	const kinds = ( Type, make = g => g ) => [ T.Line, T.LineSegments, T.LineLoop, T.Points, T.Mesh ].map( K => {

		const o = new K( make( odd( Type, strip(), null ) ), new T.MeshBasicMaterial( { side: T.DoubleSide } ) );
		o.updateMatrixWorld();
		return o;

	} );

	// the organ is asked at all: its answers are three's, so nothing else here would say that it is not
	if ( ctx.side === 'B' ) for ( const o of kinds( Int16Array ) ) {

		const before = ctx.slab.slab.crossings;
		o.raycast( down( 30 ), [] );
		if ( ctx.slab.slab.crossings === before ) throw new Error( o.type + '.raycast did not reach the picking organ' );

	}

	// a geometry whose sphere is computed at the first instance, by a method of the user's that moves the instances and adds some
	{

		const g = new T.BoxGeometry(), o = new T.InstancedMesh( g, new T.MeshBasicMaterial(), 4 ), at = ( i, x ) => o.setMatrixAt( i, new T.Matrix4().makeTranslation( x, 0, 0 ) );
		for ( let i = 0; i < 4; i ++ ) at( i, 20 * i );
		o.count = 2; o.boundingSphere = new T.Sphere( new T.Vector3(), 100 ); o.updateMatrixWorld();
		g.computeBoundingSphere = function () { at( 0, 20 ); at( 1, 0 ); at( 2, 0 ); o.count = 4; T.BufferGeometry.prototype.computeBoundingSphere.call( this ); };
		const found = [];
		o.raycast( down( 0 ), found );
		if ( found.map( h => h.instanceId ).join() !== '0,0,1,1' ) throw new Error( 'instances, own sphere: hits ' + found.map( h => h.instanceId ).join() + ', r187 has 0,0,1,1' ); // (side A asks for the sphere in the same place)
		shoot( 'instances, own sphere, again', o, down( 0 ) );

	}

	// an attribute whose getZ alone is the user's own, and a ray that meets other things by it
	for ( const Type of [ Float32Array, Int16Array ] ) for ( const o of kinds( Type, g => {

		g.attributes.position.getZ = function ( i ) { return Math.floor( i / 3 ) * 2; };
		return g;

	} ) ) shoot( 'own getZ ' + o.type, o, new T.Raycaster( new T.Vector3( - 9, 0, - 6 ), new T.Vector3( 3, 0, 2 ).normalize() ) );

	// a ray whose origin is an accessor: each hit reads it, and brings a later vertex into the ray
	for ( const Type of [ Float32Array, Int16Array ] ) for ( const o of kinds( Type ) ) {

		const c = down( 30 ), q = c.ray.origin, a = o.geometry.attributes.position.array;
		let reads = 0;
		Object.defineProperty( c.ray, 'origin', { configurable: true, get: () => {

			if ( ++ reads > 3 ) for ( let v = 120; v < 126; v ++ ) a[ 3 * v ] = 29 + v % 3;
			return q;

		} } );
		shoot( 'origin read ' + o.type, o, c );

	}

	// a direction that is no number: three still reads the vertices, and here one is missing
	{

		const past = Uint16Array.from( { length: 60 }, ( _, i ) => i === 59 ? 70 : i ), g = odd( Float32Array, Array( 180 ).fill( 1 ), new T.BufferAttribute( past, 1 ) );
		g.setAttribute( 'skinIndex', new T.BufferAttribute( new Uint16Array( 240 ), 4 ) ); g.setAttribute( 'skinWeight', new T.BufferAttribute( new Float32Array( 240 ).fill( 1 ), 4 ) );
		const o = new T.SkinnedMesh( g, new T.MeshBasicMaterial() );
		o.bind( new T.Skeleton( [ new T.Bone() ] ) ); o.boundingSphere = g.boundingSphere;
		shoot( 'direction NaN', o, new T.Raycaster( new T.Vector3(), new T.Vector3( NaN, 0, 0 ) ) );

	}

	// Mesh.prototype.getVertexPosition replaced: SkinnedMesh's own calls it
	{

		const g = odd( Float32Array, strip(), null ), n = g.attributes.position.count, stock = T.Mesh.prototype.getVertexPosition;
		g.setAttribute( 'skinIndex', new T.BufferAttribute( new Uint16Array( 4 * n ), 4 ) ); g.setAttribute( 'skinWeight', new T.BufferAttribute( new Float32Array( 4 * n ).fill( 0.25 ), 4 ) );
		const o = new T.SkinnedMesh( g, new T.MeshBasicMaterial() ), b = new T.Bone();
		o.add( b ); o.bind( new T.Skeleton( [ b ] ) ); o.boundingSphere = g.boundingSphere;
		const bounds = label => {

			o.boundingSphere = null; o.computeBoundingSphere(); ball( label + ' sphere', o.boundingSphere );
			o.boundingBox = null; o.computeBoundingBox(); box( label + ' box', o.boundingBox );

		};

		const swap = ( proto, key, f, then ) => {

			const was = proto[ key ];
			proto[ key ] = f;
			try { then(); } finally { proto[ key ] = was; }

		};

		swap( T.Mesh.prototype, 'getVertexPosition', function ( i, v ) { stock.call( this, i, v ); v.x += 9; return v; }, () => {

			shoot( 'skinned, Mesh patched', o, down( 9 ) );
			shoot( 'skinned, Mesh patched', o, down( 0 ) );
			bounds( 'skinned, Mesh patched' );
			box( 'skinned precise, Mesh patched', new T.Box3().setFromObject( o, true ) );

		} );

		const attribute = T.Mesh.prototype.getVertexAttribute; // since r188 SkinnedMesh's asks this one
		swap( T.Mesh.prototype, 'getVertexAttribute', function ( name, i, v ) { attribute.call( this, name, i, v ); v.x += 9; return v; }, () => {

			shoot( 'skinned, attribute patched', o, down( 9 ) );
			bounds( 'skinned, attribute patched' );

		} );

		const { expandByPoint: grow } = T.Box3.prototype, { expandByPoint: swell } = T.Sphere.prototype, { fromBufferAttribute: read } = T.Vector3.prototype;
		swap( T.Box3.prototype, 'expandByPoint', function ( p ) { return grow.call( this, p.clone().multiplyScalar( 2 ) ); }, () => bounds( 'skinned, Box3 patched' ) );
		swap( T.Sphere.prototype, 'expandByPoint', function ( p ) { return swell.call( this, p.clone().multiplyScalar( 2 ) ); }, () => bounds( 'skinned, Sphere patched' ) );
		swap( T.Vector3.prototype, 'fromBufferAttribute', function ( a, i ) { read.call( this, a, i ); this.y += 3; return this; }, () => bounds( 'skinned, Vector3 patched' ) );
		bounds( 'skinned, nothing patched' );
	}

}
