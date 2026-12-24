import { A, B, N, rnd, pick, rep, bad } from './lib.mjs';
const nonempty = {}; const v3 = v => v ? v.toArray() : v;
const hits = h => h.map( x => ( { d: x.distance, p: v3( x.point ), i: x.index, fi: x.faceIndex, f: x.face && [ x.face.a, x.face.b, x.face.c, v3( x.face.normal ), x.face.materialIndex ], uv: v3( x.uv ), uv1: v3( x.uv1 ), n: v3( x.normal ), b: v3( x.barycoord ), dr: x.distanceToRay, ii: x.instanceId, bi: x.batchId, k: Object.keys( x ).join() } ) );
for ( let it = 0; it < N; it ++ ) {
	const kind = pick( [ 'Line', 'LineSegments', 'LineLoop', 'Points', 'Mesh', 'Mesh', 'SkinnedMesh', 'SkinnedMesh', 'InstancedMesh' ] );
	const nv = pick( [ 0, 3, 12, 31, 33, 47, 49, 72, 73, 200 ] ), layout = pick( [ 'f32', 'f32', 'i16n', 'i16', 'inter', 'inter16', 'four', 'f16', 'two' ] ), dirt = rnd() < .1;
	const p = Array.from( { length: nv * 4 }, () => dirt && rnd() < .02 ? pick( [ NaN, Infinity ] ) : pick( [ 0, 1, 2, 3, - 1, rnd() * 4 - 2, rnd() * 4 - 2 ] ) );
	const ni = pick( [ 0, 30, 72, 75, 200, 199 ] ), idx = rnd() < .6 ? Array.from( { length: ni }, () => Math.floor( rnd() * nv + ( rnd() < .001 ? 3 : 0 ) ) ) : null, IT = pick( [ 'Uint16BufferAttribute', 'Uint32BufferAttribute', 'Uint8BufferAttribute' ] );
	const dr = pick( [ null, null, [ 0, 60 ], [ 3, 72 ], [ 1, 50 ], [ - 4, 80 ], [ 6, Infinity ], [ 90, 10 ], [ 2.5, 40 ] ] );
	const multi = rnd() < .3, groups = [ [ 0, 60, 0 ], [ pick( [ 60, 30, 61 ] ), pick( [ 12, 500, Infinity, 13 ] ), 1 ] ], side = [ pick( [ 0, 1, 2 ] ), pick( [ 0, 1, 2 ] ) ];
	const morph = rnd() < .4 ? pick( [ 1, 2 ] ) : 0, rel = rnd() < .5, inf = [ pick( [ 0, .5, 1, undefined ] ), pick( [ 0, .3, - 1 ] ) ], shortMorph = rnd() < .05;
	const nb = pick( [ 0, 1, 4 ] ), si = Array.from( { length: nv * 4 }, () => Math.floor( rnd() * Math.max( nb, 1 ) + ( rnd() < .0005 ? 1 : 0 ) ) ), sw = Array.from( { length: nv * 4 }, () => pick( [ 0, .25, .5, 1, rnd() ] ) );
	const o = [ rnd() * 4 - 2, rnd() * 4 - 2, pick( [ 5, 0, rnd() ] ) ], d = pick( [ [ 0, 0, - 1 ], [ 1, 0, 0 ], [ 0, - 1, 0 ], [ rnd() - .5, rnd() - .5, rnd() - .5 ], [ 0, 0, 0 ], [ 1, 1, 0 ] ] ), th = pick( [ 0, .1, 1, 5, NaN ] ), near = pick( [ 0, 0, 1 ] ), far = pick( [ Infinity, 3 ] ), sc = pick( [ 1, 1, 2, - 1, 0 ] ), bbox = rnd() < .5, uvs = rnd() < .5;
	rep( kind, { it, kind, nv, layout, ni: idx && ni, IT, dr, multi, groups, side, morph, rel, inf, nb, o, d, th, near, far, sc, dirt, bbox }, t => {
		const attr = ( q, l ) => {
			const w = [ 0, 1, 2 ], tri = []; for ( let i = 0; i < q.length / 4; i ++ ) for ( const k of w ) tri.push( q[ i * 4 + k ] );
			switch ( l ) {
				case 'f32': return new t.Float32BufferAttribute( tri, 3 );
				case 'i16n': return new t.BufferAttribute( new Int16Array( tri.map( x => x * 10000 ) ), 3, true );
				case 'i16': return new t.Int16BufferAttribute( tri, 3 );
				case 'inter': return new t.InterleavedBufferAttribute( new t.InterleavedBuffer( new Float32Array( q ), 4 ), 3, 1 );
				case 'inter16': return new t.InterleavedBufferAttribute( new t.InterleavedBuffer( new Int16Array( q.map( x => x * 9000 ) ), 4 ), 3, 0, true );
				case 'four': return new t.Float32BufferAttribute( q, 4 );
				case 'two': return new t.Float32BufferAttribute( q, 2 );
				case 'f16': { const a = new t.Float16BufferAttribute( new Uint16Array( tri.length ), 3 ); for ( let i = 0; i < a.count; i ++ ) a.setXYZ( i, tri[ i * 3 ], tri[ i * 3 + 1 ], tri[ i * 3 + 2 ] ); return a; }
			}
		};
		const g = new t.BufferGeometry(); g.setAttribute( 'position', attr( p, layout ) );
		if ( uvs ) { g.setAttribute( 'uv', new t.Float32BufferAttribute( p.slice( 0, nv * 2 ), 2 ) ); g.setAttribute( 'normal', new t.Float32BufferAttribute( p.slice( 0, nv * 3 ), 3 ) ); g.setAttribute( 'uv1', new t.BufferAttribute( new Uint8Array( p.slice( 0, nv * 2 ).map( x => x * 50 ) ), 2, true ) ); }
		if ( idx ) g.setIndex( new t[ IT ]( idx, 1 ) );
		if ( dr ) g.setDrawRange( ...dr );
		if ( multi ) groups.forEach( x => g.addGroup( ...x ) );
		if ( morph && kind !== 'InstancedMesh' ) { g.morphAttributes.position = []; for ( let i = 0; i < morph; i ++ ) g.morphAttributes.position.push( attr( p.slice( shortMorph ? 8 : 0 ).map( ( x, j ) => x * ( j % 3 ) ), pick( [ 'f32', 'f32' ] ) ) ); g.morphTargetsRelative = rel; }
		const pts = kind === 'Points', ln = kind.startsWith( 'Line' );
		const M = i => pts ? new t.PointsMaterial() : ln ? new t.LineBasicMaterial() : new t.MeshBasicMaterial( { side: side[ i ] } );
		const mat = multi ? [ M( 0 ), M( 1 ) ] : M( 0 );
		let ob;
		if ( kind === 'InstancedMesh' ) { ob = new t.InstancedMesh( g, mat, 3 ); for ( let i = 0; i < 3; i ++ ) ob.setMatrixAt( i, new t.Matrix4().makeTranslation( i * .3, 0, i ) ); } else ob = new t[ kind ]( g, mat );
		if ( morph && ob.morphTargetInfluences ) inf.forEach( ( x, i ) => { if ( i < morph ) ob.morphTargetInfluences[ i ] = x; } );
		ob.scale.setScalar( sc ); ob.position.set( .1, .2, .3 ); ob.rotation.z = .3;
		if ( kind === 'SkinnedMesh' ) {
			g.setAttribute( 'skinIndex', new t.Uint16BufferAttribute( si, 4 ) ); g.setAttribute( 'skinWeight', new t.Float32BufferAttribute( sw, 4 ) );
			if ( nb ) { const bs = Array.from( { length: nb }, ( _, i ) => { const b = new t.Bone(); b.position.x = i * .1; b.rotation.y = i * .2; return b; } ); bs.forEach( b => ob.add( b ) ); ob.updateMatrixWorld(); ob.bind( new t.Skeleton( bs ) ); bs[ nb - 1 ].position.y += .5; bs[ nb - 1 ].rotation.z = .4; }
		}
		ob.updateMatrixWorld( true );
		if ( bbox && ! dirt ) g.computeBoundingBox();
		const r = new t.Raycaster( new t.Vector3( ...o ), new t.Vector3( ...d ).normalize(), near, far ); r.params.Line.threshold = r.params.Points.threshold = th;
		const out = [ hits( r.intersectObject( ob, false ) ) ];
		if ( out[ 0 ].length ) nonempty[ kind ] = ( nonempty[ kind ] || 0 ) + 1; const raw = []; ob.raycast( r, raw ); out.push( hits( raw ) );
		if ( nv > 3 && layout === 'f32' ) { g.attributes.position.array[ 4 ] += .5; if ( idx && ni ) g.index.array[ 1 ] = 0; out.push( hits( r.intersectObject( ob, false ) ) ); }
		return out;
	} );
}
const { coverage } = await import( '/home/giblfiz/hearth/3rs-wt/rev2/src/wasm/pickrays.js' );
console.log( 'nonempty', nonempty ); console.log( 'done', bad, coverage );
