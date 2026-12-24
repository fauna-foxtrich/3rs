// Organ `geom`: computeVertexNormals and normalizeNormals with a function patched that stock's loops call (on Vector3, Math,
// BufferAttribute or BufferGeometry), on indexed and plain geometries around and above the organ's smallest sizes. The patched
// function must be honoured as in stock, called as often, and the kernel must take over again once it is put back.
import { coverage } from '../../../src/wasm/geom.js';

export const name = 'geom-patched';

export async function run( { THREE: T, record, rng, side, int } ) {

	const V = T.Vector3.prototype, A = T.BufferAttribute.prototype, G = T.BufferGeometry.prototype;

	const geometry = ( n, indexed, wide ) => {

		const g = new T.BufferGeometry();
		g.setAttribute( 'position', new T.BufferAttribute( Float32Array.from( { length: n * 3 }, () => ( rng() - 0.5 ) * 4 ), 3 ) );
		g.setAttribute( 'normal', new T.BufferAttribute( Float32Array.from( { length: n * 3 }, () => ( rng() - 0.5 ) * 4 ), 3 ) );
		if ( indexed ) g.setIndex( new T.BufferAttribute( ( wide ? Uint32Array : Uint16Array ).from( { length: n * 6 }, () => int( n ) ), 1 ) );
		return g;

	};

	const both = ( label, sure ) => {

		for ( const n of [ 9, 12, 99, 300 ] ) for ( const kind of [ 0, 1, 2 ] ) {

			for ( const method of [ 'normalizeNormals', 'computeVertexNormals' ] ) {

				const g = geometry( n, kind > 0, kind > 1 ), h = coverage.handled;
				g[ method ]();
				record( `${label} | ${method} ${n} ${kind}`, g.attributes.normal.array );
				if ( sure && n === 300 && side === 'B' && coverage.handled === h ) throw new Error( label + ': the kernel did not run' );

			}

		}

	};

	const patched = ( label, object, key, value ) => {

		const own = object[ key ];
		let calls = 0;
		const f = value( own );
		object[ key ] = function ( ...a ) { calls ++; return f.apply( this, a ); };
		try { both( label, false ); } finally { object[ key ] = own; }
		record( label + ' calls', calls );
		both( label + ', put back', true );

	};

	both( 'plain', true );
	const nudge = own => function ( ...a ) { const r = own.apply( this, a ); this.x += 0.125; return r; };
	for ( const key of [ 'fromBufferAttribute', 'subVectors', 'cross', 'crossVectors', 'add', 'normalize', 'divideScalar', 'multiplyScalar' ] ) patched( 'Vector3.' + key, V, key, nudge );
	patched( 'Vector3.length', V, 'length', own => function () { return own.call( this ) * 1.25; } );
	patched( 'Math.sqrt', Math, 'sqrt', own => x => own( x ) * 0.5 );
	for ( const key of [ 'getX', 'getY', 'getZ' ] ) patched( 'BufferAttribute.' + key, A, key, own => function ( i ) { const x = own.call( this, i ); return this.itemSize === 1 ? x : x * 2; } );
	patched( 'BufferAttribute.setXYZ', A, 'setXYZ', own => function ( i, x, y, z ) { return own.call( this, i, y, x, z ); } );
	patched( 'BufferGeometry.normalizeNormals', G, 'normalizeNormals', own => function () { own.call( this ); this.attributes.normal.array[ 0 ] = 7; } );

}
