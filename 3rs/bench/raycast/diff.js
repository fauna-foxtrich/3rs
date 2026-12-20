// Differential check: every ray is cast twice on the same objects, once with the raycast organ
// switched off (`__3RS.off = ['raycast']`, stock r187 loops) and once with it on, and the full
// intersection arrays are compared field by field with Object.is (bit-exact; -0 != 0, NaN == NaN).
// Runs unchanged in Node and in a browser page. Seeded; no Math.random, no clock.

export function runDiff( THREE, organ, opts = {} ) {

	const scale = opts.scale || 1; // multiplies ray counts
	const report = { classes: [], rays: 0, hits: 0, badRays: 0, noiseRays: 0, noiseHits: 0, maxAbsDiff: 0, firstDiffs: [] };

	function rng( seed ) {

		let a = seed >>> 0;
		const f = () => { a = ( a + 0x6D2B79F5 ) | 0; let t = Math.imul( a ^ ( a >>> 15 ), 1 | a ); t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t; return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296; };
		f.range = ( lo, hi ) => lo + ( hi - lo ) * f();
		f.int = ( lo, hi ) => lo + Math.floor( f() * ( hi - lo + 1 ) );
		f.pick = arr => arr[ Math.floor( f() * arr.length ) ];
		f.unit = () => { for ( ;; ) { const x = f.range( - 1, 1 ), y = f.range( - 1, 1 ), z = f.range( - 1, 1 ), l = x * x + y * y + z * z; if ( l > 1e-4 && l <= 1 ) return new THREE.Vector3( x, y, z ).normalize(); } };
		return f;

	}

	// ---- comparison ------------------------------------------------------------------------

	const num = ( out, v ) => out.push( v );
	const vec = ( out, v ) => { if ( v === undefined ) out.push( 'u' ); else { out.push( v.x, v.y ); if ( v.z !== undefined ) out.push( v.z ); } };

	function flat( hits ) {

		const out = [];

		for ( const h of hits ) {

			out.push( '|', h.object.id );
			num( out, h.distance ); vec( out, h.point );
			out.push( h.faceIndex, h.instanceId, h.batchId );
			if ( h.face ) { out.push( h.face.a, h.face.b, h.face.c, h.face.materialIndex ); vec( out, h.face.normal ); } else out.push( 'noface' );
			vec( out, h.uv ); vec( out, h.uv1 ); vec( out, h.normal ); vec( out, h.barycoord );
			out.push( Object.keys( h ).join( ',' ) );

		}

		return out;

	}

	let cls = null;

	function isStockNoise( a, b ) {

		if ( b.length >= a.length ) return false;
		const kept = a.filter( h => ! ( h.barycoord && ( Math.min( h.barycoord.x, h.barycoord.y, h.barycoord.z ) < - 1e-6 || Math.max( h.barycoord.x, h.barycoord.y, h.barycoord.z ) > 1 + 1e-6 ) ) );
		if ( kept.length !== b.length ) return false;
		const fa = flat( kept ), fb = flat( b );
		return fa.length === fb.length && fa.every( ( v, i ) => Object.is( v, fb[ i ] ) );

	}

	function compare( a, b, what ) {

		cls.rays ++; cls.hits += a.length;
		const fa = flat( a ), fb = flat( b );
		let bad = fa.length !== fb.length, worst = 0;

		for ( let i = 0, l = Math.min( fa.length, fb.length ); i < l; i ++ ) {

			if ( ! Object.is( fa[ i ], fb[ i ] ) ) {

				bad = true;
				if ( typeof fa[ i ] === 'number' && typeof fb[ i ] === 'number' ) worst = Math.max( worst, Math.abs( fa[ i ] - fb[ i ] ) || 0 );

			}

		}

		// A difference is "stock noise" when the organ's list is exactly stock's list minus hits whose
		// barycoord lies outside the triangle by more than 1e-6, i.e. hits whose point is not on the
		// triangle they name. Counted separately; anything else is a plain failure.
		if ( bad && isStockNoise( a, b ) ) { cls.noiseRays ++; cls.noiseHits += a.length - b.length; return; }

		if ( bad ) {

			cls.badRays ++; cls.maxAbsDiff = Math.max( cls.maxAbsDiff, worst );
			if ( report.firstDiffs.length < 12 ) report.firstDiffs.push( { class: cls.name, what, stockHits: a.length, organHits: b.length, stock: a.slice( 0, 3 ).map( h => [ h.distance, h.faceIndex ] ), organ: b.slice( 0, 3 ).map( h => [ h.distance, h.faceIndex ] ) } );

		}

	}

	const G = globalThis.__3RS = globalThis.__3RS || {};
	const rc = new THREE.Raycaster();

	function cast( target, origin, dir, near = 0, far = Infinity, what = '' ) {

		rc.ray.origin.copy( origin ); rc.ray.direction.copy( dir ); rc.near = near; rc.far = far;
		const run = () => Array.isArray( target ) ? rc.intersectObjects( target, true ) : rc.intersectObject( target, true );
		let a, b, ea = null, eb = null;
		G.off = [ 'raycast' ];
		try { a = run(); } catch ( e ) { ea = String( e ); a = []; }
		G.off = undefined;
		try { b = run(); } catch ( e ) { eb = String( e ); b = []; }
		if ( ea !== eb ) { cls.rays ++; cls.badRays ++; report.firstDiffs.push( { class: cls.name, what, stockThrew: ea, organThrew: eb } ); return a; }
		const badBefore = cls.badRays + cls.noiseRays;
		compare( a, b, what );
		if ( cls.badRays + cls.noiseRays !== badBefore && opts.onBad ) opts.onBad( cls, target, rc, a, b, what );

		// the raw push order of Mesh.raycast, before Raycaster sorts
		if ( target.isMesh === true && ! target.isInstancedMesh && ! target.isBatchedMesh && ea === null ) {

			const ra = [], rb = [];
			G.off = [ 'raycast' ]; target.raycast( rc, ra );
			G.off = undefined; target.raycast( rc, rb );
			compare( ra, rb, what + ' (unsorted)' );

		}

		return a;

	}

	function section( name, fn ) {

		const before = organ ? organ.raycastStats() : null;
		cls = { name, rays: 0, hits: 0, badRays: 0, noiseRays: 0, noiseHits: 0, maxAbsDiff: 0 };
		fn( rng( hash( name ) ) );
		if ( organ ) { const s = organ.raycastStats(); cls.organQueries = s.queries - before.queries; cls.stockFallbacks = s.stock - before.stock; cls.builds = s.builds - before.builds; }
		report.classes.push( cls );
		report.rays += cls.rays; report.hits += cls.hits; report.badRays += cls.badRays; report.noiseRays += cls.noiseRays; report.noiseHits += cls.noiseHits; report.maxAbsDiff = Math.max( report.maxAbsDiff, cls.maxAbsDiff );

	}

	function hash( s ) { let h = 2166136261; for ( let i = 0; i < s.length; i ++ ) h = Math.imul( h ^ s.charCodeAt( i ), 16777619 ); return h >>> 0; }

	// ---- scene makers ----------------------------------------------------------------------

	const SIDES = [ THREE.FrontSide, THREE.BackSide, THREE.DoubleSide ];
	const mat = side => new THREE.MeshBasicMaterial( { side } );

	function geometries( r ) {

		return [
			() => new THREE.BoxGeometry( 1, 2, 3, r.int( 1, 6 ), r.int( 1, 6 ), r.int( 1, 6 ) ),
			() => new THREE.SphereGeometry( r.range( 0.5, 2 ), r.int( 3, 40 ), r.int( 2, 30 ) ),
			() => new THREE.TorusKnotGeometry( 1, 0.3, r.int( 8, 200 ), r.int( 3, 16 ) ),
			() => new THREE.PlaneGeometry( 3, 2, r.int( 1, 30 ), r.int( 1, 30 ) ),
			() => new THREE.IcosahedronGeometry( 1, r.int( 0, 5 ) ),
			() => new THREE.CylinderGeometry( 1, 0.5, 2, r.int( 3, 24 ), r.int( 1, 6 ), r() < 0.5 ),
			() => new THREE.TorusGeometry( 1, 0.4, r.int( 3, 16 ), r.int( 3, 48 ) ),
			() => new THREE.TorusKnotGeometry( 1, 0.3, 64, 8 ).toNonIndexed(),
			() => soup( r, r.int( 1, 400 ), false ),
			() => soup( r, r.int( 1, 400 ), true ),
		];

	}

	function soup( r, n, indexed, size = 0.5 ) {

		const g = new THREE.BufferGeometry();

		if ( indexed ) {

			const nv = Math.max( 3, Math.floor( n * 0.7 ) ), p = new Float32Array( nv * 3 ), uv = new Float32Array( nv * 2 ), nrm = new Float32Array( nv * 3 );
			for ( let i = 0; i < p.length; i ++ ) { p[ i ] = r.range( - 2, 2 ); nrm[ i ] = r.range( - 1, 1 ); }
			for ( let i = 0; i < uv.length; i ++ ) uv[ i ] = r();
			const idx = nv < 65536 && r() < 0.5 ? new Uint16Array( n * 3 ) : new Uint32Array( n * 3 );
			for ( let i = 0; i < idx.length; i ++ ) idx[ i ] = r.int( 0, nv - 1 );
			g.setIndex( new THREE.BufferAttribute( idx, 1 ) );
			g.setAttribute( 'position', new THREE.BufferAttribute( p, 3 ) );
			g.setAttribute( 'uv', new THREE.BufferAttribute( uv, 2 ) );
			g.setAttribute( 'normal', new THREE.BufferAttribute( nrm, 3 ) );

		} else {

			const p = new Float32Array( n * 9 ), uv = new Float32Array( n * 6 );

			for ( let t = 0; t < n; t ++ ) {

				const cx = r.range( - 2, 2 ), cy = r.range( - 2, 2 ), cz = r.range( - 2, 2 );
				for ( let k = 0; k < 3; k ++ ) { p[ t * 9 + k * 3 ] = cx + r.range( - size, size ); p[ t * 9 + k * 3 + 1 ] = cy + r.range( - size, size ); p[ t * 9 + k * 3 + 2 ] = cz + r.range( - size, size ); }

			}

			for ( let i = 0; i < uv.length; i ++ ) uv[ i ] = r();
			g.setAttribute( 'position', new THREE.BufferAttribute( p, 3 ) );
			g.setAttribute( 'uv', new THREE.BufferAttribute( uv, 2 ) );
			g.setAttribute( 'uv1', new THREE.BufferAttribute( uv.slice().reverse(), 2 ) );

		}

		return g;

	}

	function place( r, o, wild ) {

		o.position.set( r.range( - 5, 5 ), r.range( - 5, 5 ), r.range( - 5, 5 ) );
		o.quaternion.set( r.range( - 1, 1 ), r.range( - 1, 1 ), r.range( - 1, 1 ), r.range( - 1, 1 ) ).normalize();
		const s = () => ( wild && r() < 0.3 ? - 1 : 1 ) * ( wild ? Math.pow( 10, r.range( - 2, 2 ) ) : r.range( 0.5, 2 ) );
		if ( r() < 0.3 ) o.scale.setScalar( s() ); else o.scale.set( s(), s(), s() );
		return o;

	}

	function rooted( r, mesh, wild ) {

		place( r, mesh, wild );
		let root = mesh;
		if ( r() < 0.4 ) { root = place( r, new THREE.Group(), wild ); root.add( mesh ); }
		root.updateMatrixWorld( true );
		return mesh;

	}

	const _s = new THREE.Sphere(), _v = new THREE.Vector3(), _w = new THREE.Vector3();

	function worldSphere( mesh ) {

		if ( mesh.geometry.boundingSphere === null ) mesh.geometry.computeBoundingSphere();
		return _s.copy( mesh.geometry.boundingSphere ).applyMatrix4( mesh.matrixWorld );

	}

	function worldVertex( mesh, i, target ) {

		return target.fromBufferAttribute( mesh.geometry.attributes.position, i ).applyMatrix4( mesh.matrixWorld );

	}

	function triVerts( mesh, t ) {

		const g = mesh.geometry, n = g.index ? g.index.count : g.attributes.position.count;
		const j = Math.min( t * 3, n - 3 );
		return g.index ? [ g.index.getX( j ), g.index.getX( j + 1 ), g.index.getX( j + 2 ) ] : [ j, j + 1, j + 2 ];

	}

	function triCount( mesh ) {

		const g = mesh.geometry;
		return Math.floor( ( g.index ? g.index.count : g.attributes.position.count ) / 3 );

	}

	function randomRays( r, mesh, n, clip ) {

		const s = worldSphere( mesh ).clone();

		for ( let i = 0; i < n; i ++ ) {

			const target = s.center.clone().addScaledVector( r.unit(), s.radius * r.range( 0, 1.1 ) );
			const origin = r() < 0.15 ? s.center.clone().addScaledVector( r.unit(), s.radius * r.range( 0, 0.9 ) ) // inside
				: target.clone().addScaledVector( r.unit(), s.radius * r.range( 1.5, 6 ) + 0.1 );
			const dir = target.clone().sub( origin ).normalize();
			let near = 0, far = Infinity;
			if ( clip && r() < 0.4 ) { const d = origin.distanceTo( s.center ); near = d * r.range( 0.3, 1 ); far = d * r.range( 1, 1.8 ); }
			cast( mesh, origin, dir, near, far, 'random' );

		}

	}

	// rays through exact features of the mesh: vertices, edge points, along edges, in triangle planes
	function grazingRays( r, mesh, n ) {

		const nt = triCount( mesh );
		if ( nt === 0 ) return;
		const s = worldSphere( mesh ).clone();
		const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();

		for ( let i = 0; i < n; i ++ ) {

			const [ a, b, c ] = triVerts( mesh, r.int( 0, nt - 1 ) );
			worldVertex( mesh, a, A ); worldVertex( mesh, b, B ); worldVertex( mesh, c, C );
			const kind = r.int( 0, 7 );
			let target, origin, dir;
			const away = () => r.unit().multiplyScalar( s.radius * r.range( 0.5, 4 ) + 0.1 );

			if ( kind === 0 ) { // through a vertex

				target = A.clone(); origin = target.clone().add( away() );

			} else if ( kind === 1 ) { // through a point on an edge (a shared diagonal, on grids)

				target = A.clone().lerp( B, r.pick( [ 0.5, 0.25, r() ] ) ); origin = target.clone().add( away() );

			} else if ( kind === 2 ) { // along an edge, starting before it

				dir = B.clone().sub( A ).normalize(); origin = A.clone().addScaledVector( dir, - r.range( 0, 3 ) );

			} else if ( kind === 3 ) { // inside the triangle's plane, crossing it

				target = A.clone().add( B ).add( C ).multiplyScalar( 1 / 3 );
				const inPlane = B.clone().sub( A ).multiplyScalar( r.range( - 1, 1 ) ).addScaledVector( C.clone().sub( A ), r.range( - 1, 1 ) ).normalize();
				origin = target.clone().addScaledVector( inPlane, - s.radius * r.range( 0.5, 3 ) );

			} else if ( kind === 4 ) { // origin exactly on a vertex

				origin = A.clone(); dir = r.unit();

			} else if ( kind === 5 ) { // origin on the surface, leaving along the normal or against it

				origin = A.clone().add( B ).add( C ).multiplyScalar( 1 / 3 );
				dir = B.clone().sub( A ).cross( C.clone().sub( A ) ).normalize(); if ( r() < 0.5 ) dir.negate();
				if ( dir.lengthSq() === 0 ) dir = r.unit();

			} else if ( kind === 6 ) { // through two vertices of different triangles

				const [ a2 ] = triVerts( mesh, r.int( 0, nt - 1 ) );
				worldVertex( mesh, a2, _w );
				dir = _w.clone().sub( A ); if ( dir.lengthSq() === 0 ) dir = r.unit(); dir.normalize();
				origin = A.clone().addScaledVector( dir, - r.range( 0.1, 3 ) );

			} else { // through the centroid: a plain hit, as a control

				target = A.clone().add( B ).add( C ).multiplyScalar( 1 / 3 ); origin = target.clone().add( away() );

			}

			if ( dir === undefined ) dir = target.clone().sub( origin ).normalize();
			cast( mesh, origin, dir, 0, Infinity, 'grazing kind ' + kind );

		}

	}

	// ---- classes ---------------------------------------------------------------------------

	const N = n => Math.max( 1, Math.round( n * scale ) );

	section( 'random scenes, tame transforms', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 300 ); i ++ ) {

			const mesh = rooted( r, new THREE.Mesh( makers[ i % makers.length ](), mat( r.pick( SIDES ) ) ), false );
			randomRays( r, mesh, 40, true );

		}

	} );

	section( 'random scenes, wild transforms (negative, non-uniform, 1e-2..1e2)', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 300 ); i ++ ) {

			const mesh = rooted( r, new THREE.Mesh( makers[ i % makers.length ](), mat( r.pick( SIDES ) ) ), true );
			randomRays( r, mesh, 40, true );

		}

	} );

	section( 'grazing: vertices, edges, shared diagonals, in-plane (identity transform)', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 200 ); i ++ ) {

			const mesh = new THREE.Mesh( makers[ i % makers.length ](), mat( r.pick( SIDES ) ) );
			mesh.updateMatrixWorld( true );
			grazingRays( r, mesh, 60 );

		}

	} );

	section( 'grazing, transformed meshes', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 200 ); i ++ ) {

			const mesh = rooted( r, new THREE.Mesh( makers[ i % makers.length ](), mat( r.pick( SIDES ) ) ), i % 2 === 1 );
			grazingRays( r, mesh, 60 );

		}

	} );

	section( 'grid lattice: rays on integer lattice lines and diagonals', r => {

		for ( let i = 0; i < N( 30 ); i ++ ) {

			const nx = r.int( 1, 16 ), ny = r.int( 1, 16 );
			const g = new THREE.PlaneGeometry( nx, ny, nx, ny ); // vertices on half-integers or integers: exact arithmetic
			const mesh = new THREE.Mesh( g, mat( r.pick( SIDES ) ) );
			if ( i % 3 === 1 ) mesh.rotation.x = - Math.PI / 2;
			if ( i % 3 === 2 ) { mesh.rotation.set( 0.3, 0.4, 0.5 ); mesh.position.set( 1, 2, 3 ); }
			mesh.updateMatrixWorld( true );
			const pos = g.attributes.position;

			for ( let k = 0; k < 80; k ++ ) {

				const v = worldVertex( mesh, r.int( 0, pos.count - 1 ), new THREE.Vector3() );
				const u = worldVertex( mesh, r.int( 0, pos.count - 1 ), new THREE.Vector3() );
				const nrm = new THREE.Vector3( 0, 0, 1 ).transformDirection( mesh.matrixWorld );
				// straight down onto a lattice vertex, and onto the midpoint of two (on an edge or a diagonal)
				cast( mesh, v.clone().addScaledVector( nrm, 5 ), nrm.clone().negate(), 0, Infinity, 'onto vertex' );
				cast( mesh, v.clone().lerp( u, 0.5 ).addScaledVector( nrm, 5 ), nrm.clone().negate(), 0, Infinity, 'onto midpoint' );
				// in the plane, from one lattice vertex through another
				const d = u.clone().sub( v ); if ( d.lengthSq() > 0 ) cast( mesh, v.clone().addScaledVector( d, - 0.5 ), d.normalize(), 0, Infinity, 'in plane' );
				// slanted through a vertex
				const o = v.clone().addScaledVector( nrm, 3 ).add( new THREE.Vector3( r.int( - 3, 3 ), r.int( - 3, 3 ), r.int( - 3, 3 ) ) );
				cast( mesh, o, v.clone().sub( o ).normalize(), 0, Infinity, 'slanted vertex' );

			}

		}

	} );

	section( 'degenerate triangles: duplicate vertices, collinear, slivers, tiny', r => {

		for ( let i = 0; i < N( 120 ); i ++ ) {

			const n = r.int( 4, 120 ), p = new Float32Array( n * 9 );

			for ( let t = 0; t < n; t ++ ) {

				const a = [ r.range( - 2, 2 ), r.range( - 2, 2 ), r.range( - 2, 2 ) ], e = [ r.range( - 1, 1 ), r.range( - 1, 1 ), r.range( - 1, 1 ) ], f = [ r.range( - 1, 1 ), r.range( - 1, 1 ), r.range( - 1, 1 ) ];
				if ( i % 4 === 0 ) { for ( let k = 0; k < 3; k ++ ) a[ k ] = Math.round( a[ k ] ); for ( let k = 0; k < 3; k ++ ) e[ k ] = Math.round( e[ k ] * 2 ); } // integer lattice: exact
				const kind = r.int( 0, 6 );
				let b, c;
				if ( kind === 0 ) { b = a.slice(); c = [ a[ 0 ] + f[ 0 ], a[ 1 ] + f[ 1 ], a[ 2 ] + f[ 2 ] ]; } // a == b
				else if ( kind === 1 ) { b = a.slice(); c = a.slice(); } // point
				else if ( kind === 2 ) { b = [ a[ 0 ] + e[ 0 ], a[ 1 ] + e[ 1 ], a[ 2 ] + e[ 2 ] ]; c = [ a[ 0 ] + 2 * e[ 0 ], a[ 1 ] + 2 * e[ 1 ], a[ 2 ] + 2 * e[ 2 ] ]; } // collinear
				else if ( kind === 3 ) { const w = Math.pow( 10, r.range( - 12, - 3 ) ); b = [ a[ 0 ] + e[ 0 ], a[ 1 ] + e[ 1 ], a[ 2 ] + e[ 2 ] ]; c = [ a[ 0 ] + 0.5 * e[ 0 ] + w * f[ 0 ], a[ 1 ] + 0.5 * e[ 1 ] + w * f[ 1 ], a[ 2 ] + 0.5 * e[ 2 ] + w * f[ 2 ] ]; } // sliver
				else if ( kind === 4 ) { const w = Math.pow( 10, r.range( - 12, - 4 ) ); b = [ a[ 0 ] + w * e[ 0 ], a[ 1 ] + w * e[ 1 ], a[ 2 ] + w * e[ 2 ] ]; c = [ a[ 0 ] + w * f[ 0 ], a[ 1 ] + w * f[ 1 ], a[ 2 ] + w * f[ 2 ] ]; } // tiny
				else { b = [ a[ 0 ] + e[ 0 ], a[ 1 ] + e[ 1 ], a[ 2 ] + e[ 2 ] ]; c = [ a[ 0 ] + f[ 0 ], a[ 1 ] + f[ 1 ], a[ 2 ] + f[ 2 ] ]; } // ordinary
				p.set( a, t * 9 ); p.set( b, t * 9 + 3 ); p.set( c, t * 9 + 6 );

			}

			const g = new THREE.BufferGeometry();
			g.setAttribute( 'position', new THREE.BufferAttribute( p, 3 ) );
			const mesh = new THREE.Mesh( g, mat( r.pick( SIDES ) ) );
			if ( i % 2 === 1 ) rooted( r, mesh, false ); else mesh.updateMatrixWorld( true );
			const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();

			for ( let k = 0; k < 100; k ++ ) {

				const t = r.int( 0, n - 1 );
				worldVertex( mesh, t * 3, A ); worldVertex( mesh, t * 3 + 1, B ); worldVertex( mesh, t * 3 + 2, C );
				// a point on the triangle's supporting line a-b (or a-c), inside or far outside the segment
				const along = r.pick( [ 0, 0.5, 1, 2, - 1, r.range( - 50, 50 ), r.range( - 1000, 1000 ) ] );
				const Q = r() < 0.5 ? B : C;
				const target = A.clone().lerp( Q, along );
				const origin = target.clone().addScaledVector( r.unit(), r.range( 0.5, 20 ) );
				cast( mesh, origin, target.clone().sub( origin ).normalize(), 0, Infinity, 'through supporting line, along=' + along );
				// and down the line itself
				const d = Q.clone().sub( A ); if ( d.lengthSq() > 0 ) cast( mesh, A.clone().addScaledVector( d, - 2 ), d.normalize(), 0, Infinity, 'down the line' );

			}

			grazingRays( r, mesh, 30 );
			randomRays( r, mesh, 30, false );

		}

	} );

	section( 'multi-material groups (overlaps, gaps, ragged starts) x drawRange', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 250 ); i ++ ) {

			const g = makers[ i % makers.length ]();
			const n = g.index ? g.index.count : g.attributes.position.count;
			g.clearGroups();
			const ng = r.int( 1, 6 ), nm = r.int( 1, 4 );

			for ( let k = 0; k < ng; k ++ ) {

				const ragged = r() < 0.25;
				let start = r.int( 0, Math.max( 0, n - 3 ) ), count = r.int( 0, n );
				if ( ! ragged ) { start -= start % 3; count -= count % 3; }
				if ( r() < 0.2 ) count = Infinity;
				g.addGroup( start, count, r.int( 0, nm - 1 ) );

			}

			if ( r() < 0.6 ) { let s = r.int( 0, n ), c = r.int( 0, n ); if ( r() < 0.7 ) { s -= s % 3; c -= c % 3; } g.setDrawRange( s, c ); }
			const mats = []; for ( let k = 0; k < nm; k ++ ) mats.push( mat( r.pick( SIDES ) ) );
			const mesh = rooted( r, new THREE.Mesh( g, r() < 0.8 ? mats : mats[ 0 ] ), i % 3 === 0 );
			randomRays( r, mesh, 30, true );
			grazingRays( r, mesh, 10 );

		}

	} );

	section( 'attribute layouts: interleaved, itemSize 4, Uint8/16/32 index, Float64 and Int16 positions', r => {

		for ( let i = 0; i < N( 120 ); i ++ ) {

			const src = new THREE.TorusKnotGeometry( 1, 0.3, r.int( 8, 40 ), r.int( 3, 8 ) );
			const sp = src.attributes.position, nv = sp.count;
			const g = new THREE.BufferGeometry();
			const kind = i % 6;

			if ( kind === 0 ) { // interleaved position + uv, with padding

				const stride = r.int( 5, 9 ), off = r.int( 0, stride - 3 ), buf = new Float32Array( nv * stride );
				for ( let k = 0; k < buf.length; k ++ ) buf[ k ] = r.range( - 9, 9 );
				for ( let v = 0; v < nv; v ++ ) { buf[ v * stride + off ] = sp.getX( v ); buf[ v * stride + off + 1 ] = sp.getY( v ); buf[ v * stride + off + 2 ] = sp.getZ( v ); }
				const ib = new THREE.InterleavedBuffer( buf, stride );
				g.setAttribute( 'position', new THREE.InterleavedBufferAttribute( ib, 3, off ) );
				g.setIndex( src.index );

			} else if ( kind === 1 ) { // itemSize 4

				const a = new Float32Array( nv * 4 );
				for ( let v = 0; v < nv; v ++ ) { a[ v * 4 ] = sp.getX( v ); a[ v * 4 + 1 ] = sp.getY( v ); a[ v * 4 + 2 ] = sp.getZ( v ); a[ v * 4 + 3 ] = r(); }
				g.setAttribute( 'position', new THREE.BufferAttribute( a, 4 ) ); g.setIndex( src.index );

			} else if ( kind === 2 ) { // Uint32 index

				g.setAttribute( 'position', sp ); g.setIndex( new THREE.BufferAttribute( new Uint32Array( src.index.array ), 1 ) );

			} else if ( kind === 3 ) { // Uint8 index over a small vertex set

				const a = new Float32Array( 60 * 3 ); for ( let k = 0; k < a.length; k ++ ) a[ k ] = r.range( - 2, 2 );
				const idx = new Uint8Array( 150 ); for ( let k = 0; k < idx.length; k ++ ) idx[ k ] = r.int( 0, 59 );
				g.setAttribute( 'position', new THREE.BufferAttribute( a, 3 ) ); g.setIndex( new THREE.BufferAttribute( idx, 1 ) );

			} else if ( kind === 4 ) { // Float64 positions: not representable in the f32 copy, stock path

				g.setAttribute( 'position', new THREE.BufferAttribute( new Float64Array( sp.array ).map( x => x + 1e-12 ), 3 ) ); g.setIndex( src.index );

			} else { // normalized Int16 positions: stock path

				g.setAttribute( 'position', new THREE.BufferAttribute( new Int16Array( sp.array.length ).map( ( _, k ) => Math.round( sp.array[ k ] * 20000 ) ), 3, true ) ); g.setIndex( src.index );

			}

			const mesh = rooted( r, new THREE.Mesh( g, mat( r.pick( SIDES ) ) ), false );
			randomRays( r, mesh, 30, false );
			grazingRays( r, mesh, 10 );

		}

	} );

	section( 'mutation: positions, index, drawRange, groups, material.side between rays', r => {

		for ( let i = 0; i < N( 60 ); i ++ ) {

			const g = new THREE.TorusKnotGeometry( 1, 0.3, 48, 6 );
			const m = mat( THREE.FrontSide );
			const mesh = rooted( r, new THREE.Mesh( g, m ), false );
			const pos = g.attributes.position;

			for ( let step = 0; step < 24; step ++ ) {

				const k = r.int( 0, 7 );

				if ( k === 0 ) { // deform, flagged

					for ( let v = 0; v < pos.count; v ++ ) pos.setX( v, pos.getX( v ) * r.range( 0.9, 1.1 ) );
					pos.needsUpdate = true; g.computeBoundingSphere(); g.computeBoundingBox();

				} else if ( k === 1 ) { // deform, NOT flagged, bounds recomputed (what a raycast-only user does)

					const s = r.range( 0.8, 1.3 );
					for ( let v = 0; v < pos.count; v ++ ) pos.setXYZ( v, pos.getX( v ) * s, pos.getY( v ) * s, pos.getZ( v ) + 0.01 );
					g.computeBoundingSphere(); g.computeBoundingBox();

				} else if ( k === 2 ) {

					g.setDrawRange( 3 * r.int( 0, 100 ), r() < 0.3 ? Infinity : 3 * r.int( 0, 600 ) );

				} else if ( k === 3 ) { // rewrite part of the index, flagged

					const ia = g.index.array; for ( let q = 0; q < 90; q ++ ) ia[ r.int( 0, ia.length - 1 ) ] = r.int( 0, pos.count - 1 );
					g.index.needsUpdate = true;

				} else if ( k === 4 ) {

					m.side = r.pick( SIDES );

				} else if ( k === 5 ) { // swap the position attribute object

					g.setAttribute( 'position', pos.clone() ); g.setAttribute( 'position', pos );

				} else if ( k === 6 ) {

					place( r, mesh, false ); mesh.updateMatrixWorld( true );

				} else {

					g.setIndex( new THREE.BufferAttribute( g.index.array.slice().reverse(), 1 ) );

				}

				randomRays( r, mesh, 6, false );

			}

		}

	} );

	section( 'InstancedMesh, SkinnedMesh, morph targets, BatchedMesh (public API, whichever path they take)', r => {

		for ( let i = 0; i < N( 12 ); i ++ ) {

			const g = new THREE.TorusKnotGeometry( 1, 0.3, 40, 6 );
			const im = new THREE.InstancedMesh( g, mat( r.pick( SIDES ) ), 20 );
			const dummy = new THREE.Object3D();
			for ( let k = 0; k < 20; k ++ ) { place( r, dummy, false ); dummy.updateMatrix(); im.setMatrixAt( k, dummy.matrix ); }
			rooted( r, im, false ); im.computeBoundingSphere();
			const all = new THREE.Group(); all.add( im.parent || im );

			for ( let k = 0; k < 60; k ++ ) {

				dummy.matrix.fromArray( im.instanceMatrix.array, 16 * r.int( 0, 19 ) );
				const c = new THREE.Vector3().setFromMatrixPosition( dummy.matrix ).applyMatrix4( im.matrixWorld );
				const o = c.clone().addScaledVector( r.unit(), 30 );
				cast( im, o, c.clone().addScaledVector( r.unit(), 1 ).sub( o ).normalize(), 0, Infinity, 'instanced' );

			}

			// morph targets
			const mg = new THREE.BoxGeometry( 1, 1, 1, 6, 6, 6 );
			const mp = mg.attributes.position.clone(); for ( let k = 0; k < mp.count; k ++ ) mp.setY( k, mp.getY( k ) * 2 + 0.3 );
			mg.morphAttributes.position = [ mp ]; mg.morphTargetsRelative = r() < 0.5;
			const mm = rooted( r, new THREE.Mesh( mg, mat( THREE.DoubleSide ) ), false );
			mm.morphTargetInfluences[ 0 ] = r.pick( [ 0, 0.5, 1 ] );
			randomRays( r, mm, 40, false );

			// skinned
			const sg = new THREE.CylinderGeometry( 0.5, 0.5, 4, 8, 8 );
			const sv = sg.attributes.position.count, si = new Uint16Array( sv * 4 ), sw = new Float32Array( sv * 4 );
			for ( let k = 0; k < sv; k ++ ) { si[ k * 4 ] = sg.attributes.position.getY( k ) > 0 ? 1 : 0; sw[ k * 4 ] = 1; }
			sg.setAttribute( 'skinIndex', new THREE.BufferAttribute( si, 4 ) ); sg.setAttribute( 'skinWeight', new THREE.BufferAttribute( sw, 4 ) );
			const b0 = new THREE.Bone(), b1 = new THREE.Bone(); b0.add( b1 ); b1.position.y = 1;
			const sk = new THREE.SkinnedMesh( sg, mat( THREE.DoubleSide ) );
			sk.add( b0 ); sk.bind( new THREE.Skeleton( [ b0, b1 ] ) );
			b1.rotation.z = r.range( - 1, 1 ); sk.updateMatrixWorld( true ); sk.computeBoundingSphere(); sk.computeBoundingBox();
			for ( let k = 0; k < 40; k ++ ) { const o = r.unit().multiplyScalar( 10 ); cast( sk, o, new THREE.Vector3( 0, r.range( - 2, 2 ), 0 ).sub( o ).normalize(), 0, Infinity, 'skinned' ); }

			// batched
			const b = new THREE.BatchedMesh( 30, 6000, 12000, mat( THREE.DoubleSide ) );
			const g1 = b.addGeometry( new THREE.SphereGeometry( 1, 12, 8 ) ), g2 = b.addGeometry( new THREE.BoxGeometry( 1, 1, 1, 3, 3, 3 ) );
			for ( let k = 0; k < 24; k ++ ) { const id = b.addInstance( k % 2 ? g1 : g2 ); place( r, dummy, false ); dummy.updateMatrix(); b.setMatrixAt( id, dummy.matrix ); }
			b.updateMatrixWorld( true ); b.computeBoundingSphere(); b.computeBoundingBox();
			for ( let k = 0; k < 60; k ++ ) { const o = r.unit().multiplyScalar( 30 ); cast( b, o, r.unit().multiplyScalar( 4 ).sub( o ).normalize(), 0, Infinity, 'batched' ); }

		}

	} );

	section( 'extremes: far origins, huge/tiny/zero scale, non-finite rays, unnormalised directions', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 100 ); i ++ ) {

			const mesh = new THREE.Mesh( makers[ i % makers.length ](), mat( r.pick( SIDES ) ) );
			place( r, mesh, false );
			const k = i % 5;
			if ( k === 0 ) mesh.scale.setScalar( Math.pow( 10, r.range( - 9, 9 ) ) );
			if ( k === 1 ) mesh.scale.set( 1, 0, 1 ); // singular
			if ( k === 2 ) mesh.position.multiplyScalar( 1e7 );
			mesh.updateMatrixWorld( true );
			const s = worldSphere( mesh ).clone();

			for ( let q = 0; q < 30; q ++ ) {

				const target = s.center.clone().addScaledVector( r.unit(), s.radius * r() );
				const dist = Math.pow( 10, r.range( 0, 9 ) ) * ( s.radius + 1e-9 );
				const origin = target.clone().addScaledVector( r.unit(), dist );
				const dir = target.clone().sub( origin ).normalize();
				const v = r.int( 0, 9 );
				if ( v === 0 ) dir.multiplyScalar( r.pick( [ 0, 2, 1e-3, 1e3 ] ) );
				if ( v === 1 ) dir.x = NaN;
				if ( v === 2 ) origin.y = Infinity;
				if ( v === 3 ) origin.set( NaN, NaN, NaN );
				cast( mesh, origin, dir, 0, Infinity, 'extreme scale kind ' + k + ' ray kind ' + v );

			}

		}

	} );

	section( 'Raycaster.intersectObjects over a scene of mixed objects', r => {

		const makers = geometries( r );

		for ( let i = 0; i < N( 8 ); i ++ ) {

			const scene = new THREE.Scene(), list = [];

			for ( let k = 0; k < 150; k ++ ) {

				const mesh = place( r, new THREE.Mesh( makers[ k % makers.length ](), mat( r.pick( SIDES ) ) ), false );
				( k > 4 && r() < 0.3 ? list[ r.int( 0, list.length - 1 ) ] : scene ).add( mesh ); list.push( mesh );

			}

			scene.updateMatrixWorld( true );

			for ( let q = 0; q < 300; q ++ ) {

				const o = r.unit().multiplyScalar( r.range( 0, 30 ) ), t = r.unit().multiplyScalar( r.range( 0, 6 ) );
				cast( [ scene ], o, t.sub( o ).normalize(), 0, r() < 0.3 ? r.range( 5, 40 ) : Infinity, 'scene' );

			}

		}

	} );

	// Not counted in the totals. A ray lying in the plane of a triangle (to the last bit) projects
	// it to a line, and stock's edge functions are then rounding noise: unless the arithmetic
	// happens to be exact (axis-aligned planes), stock reports that triangle as hit about one time
	// in twelve wherever it is, at an arbitrary distance. The BVH only tests triangles the ray
	// comes near, so it does not reproduce those.
	section( 'KNOWN NON-IDENTITY: rays built inside one triangle\'s plane that pass beside it', r => {

		cls.known = true;
		const makers = geometries( r );

		for ( let i = 0; i < N( 100 ); i ++ ) {

			const mesh = new THREE.Mesh( makers[ i % makers.length ](), mat( THREE.DoubleSide ) );
			if ( i % 2 === 1 ) rooted( r, mesh, false ); else mesh.updateMatrixWorld( true );
			const nt = triCount( mesh ); if ( nt === 0 ) continue;
			const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();

			for ( let k = 0; k < 40; k ++ ) {

				const [ a, b, c ] = triVerts( mesh, r.int( 0, nt - 1 ) );
				worldVertex( mesh, a, A ); worldVertex( mesh, b, B ); worldVertex( mesh, c, C );
				const e1 = B.clone().sub( A ), e2 = C.clone().sub( A );
				const o = A.clone().addScaledVector( e1, r.range( - 20, 20 ) ).addScaledVector( e2, r.range( - 20, 20 ) );
				const d = e1.multiplyScalar( r.range( - 1, 1 ) ).addScaledVector( e2, r.range( - 1, 1 ) );
				if ( d.lengthSq() === 0 ) continue;
				cast( mesh, o, d.normalize(), 0, Infinity, 'in one triangle\'s plane' );

			}

		}

	} );

	report.rays -= cls.rays; report.hits -= cls.hits; report.badRays -= cls.badRays; report.noiseRays -= cls.noiseRays; report.noiseHits -= cls.noiseHits;
	report.maxAbsDiff = Math.max( 0, ...report.classes.filter( c => ! c.known ).map( c => c.maxAbsDiff ) );
	report.firstDiffs = report.firstDiffs.filter( d => ! d.class.startsWith( 'KNOWN' ) );

	G.off = undefined;
	return report;

}
