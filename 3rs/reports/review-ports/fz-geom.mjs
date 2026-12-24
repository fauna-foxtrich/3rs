import { registerHooks } from 'node:module';
registerHooks( { resolve( s, c, n ) { if ( s === 'three' ) { const r = c.parentURL.match( /^(.*?)\/examples\// )[ 1 ]; return { url: r + '/src/Three.js', shortCircuit: true }; } return n( s, c ); } } );
const { A, B, N, rnd, pick, rep, bad } = await import( './lib.mjs' );
const UA = await import( '/home/giblfiz/hearth/3rs-three-r187/examples/jsm/utils/BufferGeometryUtils.js' ), UB = await import( '/home/giblfiz/hearth/3rs-wt/rev2/examples/jsm/utils/BufferGeometryUtils.js' );
const U = t => t === A ? UA : UB;
const at = a => a && [ a.constructor.name, ( a.data || a ).array, a.count, a.itemSize, a.normalized ];
const geo = g => g && ( { t: g.type, i: at( g.index ), a: Object.entries( g.attributes ).map( ( [ k, a ] ) => [ k, at( a ) ] ), g: g.groups, m: Object.entries( g.morphAttributes ).map( ( [ k, l ] ) => [ k, l.map( at ) ] ), bb: g.boundingBox && [ g.boundingBox.min.toArray(), g.boundingBox.max.toArray() ], bs: g.boundingSphere && [ g.boundingSphere.center.toArray(), g.boundingSphere.radius ] } );
for ( let it = 0; it < N; it ++ ) {
	const nv = pick( [ 0, 1, 3, 30, 63, 64, 66, 96, 300, 1200 ] ), dirt = rnd() < .15, big = pick( [ 1, 1, 1e-20, 1e20, 1e36 ] );
	const f = n => Array.from( { length: n }, () => dirt && rnd() < .01 ? pick( [ NaN, Infinity, - Infinity ] ) : pick( [ 0, - 0, 1, rnd() * big, - rnd() * big, Math.round( rnd() * 3 ) ] ) );
	const pt = pick( [ 'f', 'f', 'f', 'i16', 'inter', 'f4', 'f2' ] ), p = f( nv * 4 ), n = f( nv * 3 ), uv = f( nv * 2 ), mo = [ f( nv * 3 ), f( nv * 3 ) ];
	const ni = pick( [ 0, 3, 30, 192, 191, 600 ] ), idx = Array.from( { length: ni }, () => Math.floor( rnd() * ( nv + ( rnd() < .002 ? 2 : 0 ) ) ) ), useI = rnd() < .6, it2 = pick( [ 'Uint16BufferAttribute', 'Uint32BufferAttribute', 'Uint8BufferAttribute' ] ), hasN = rnd() < .5, hasM = rnd() < .3, rel = rnd() < .5, gr = rnd() < .3, mat = f( 16 ), e3 = [ rnd() * 6, rnd() * 6, rnd() * 6 ], half = rnd() < .5;
	const mk = t => {
		const g = new t.BufferGeometry();
		g.setAttribute( 'position', pt === 'f' ? new t.Float32BufferAttribute( p.slice( 0, nv * 3 ), 3 ) : pt === 'i16' ? new t.BufferAttribute( new Int16Array( p.slice( 0, nv * 3 ).map( x => x * 3000 ) ), 3, true ) : pt === 'inter' ? new t.InterleavedBufferAttribute( new t.InterleavedBuffer( new Float32Array( p ), 4 ), 3, 1 ) : new t.Float32BufferAttribute( p.slice( 0, nv * + pt[ 1 ] ), + pt[ 1 ] ) );
		if ( hasN ) g.setAttribute( 'normal', new t.Float32BufferAttribute( n, 3 ) ); g.setAttribute( 'uv', new t.Float32BufferAttribute( uv, 2 ) );
		if ( useI ) g.setIndex( new t[ it2 ]( idx, 1 ) );
		if ( hasM ) { g.morphAttributes.position = mo.map( x => new t.Float32BufferAttribute( x, 3 ) ); g.morphTargetsRelative = rel; }
		if ( gr ) { g.addGroup( 0, 30, 0 ); g.addGroup( 30, 60, 1 ); }
		return g;
	};
	const info = { it, nv, pt, ni: useI && ni, it2, hasN, hasM, rel, gr, dirt, big };
	const op = ( name, fn ) => rep( name, info, t => { const g = mk( t ), r = fn( g, t ); return [ geo( g ), r && r.isBufferGeometry ? geo( r ) : null ]; } );
	op( 'box', g => g.computeBoundingBox() ); op( 'sphere', g => g.computeBoundingSphere() ); op( 'normals', g => g.computeVertexNormals() ); op( 'normalize', g => { if ( hasN ) g.normalizeNormals(); } );
	op( 'tangents', g => g.computeTangents() ); op( 'nonidx', g => g.toNonIndexed() );
	op( 'apply', ( g, t ) => { const m = new t.Matrix4(); if ( half ) m.fromArray( mat ); else m.makeRotationFromEuler( new t.Euler( ...e3 ) ).setPosition( 1, 2, 3 ); g.applyMatrix4( m ); g.attributes.uv.applyMatrix3( new t.Matrix3().setFromMatrix4( m ) ); } );
	op( 'center', g => g.center() );
	op( 'merge', ( g, t ) => U( t ).mergeGeometries( [ g, mk( t ) ], gr ) ); op( 'mergeV', ( g, t ) => U( t ).mergeVertices( g, 1e-3 ) );
	op( 'strip', ( g, t ) => U( t ).toTrianglesDrawMode( g, half ? t.TriangleStripDrawMode : t.TriangleFanDrawMode ) );
	op( 'crease', ( g, t ) => U( t ).toCreasedNormals( g, .5 ) );
}
const { coverage } = await import( '/home/giblfiz/hearth/3rs-wt/rev2/src/wasm/geom.js' );
console.log( 'done', bad, coverage );
