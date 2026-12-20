// Seeded PRNG for the oracle. Never Math.random.
// mulberry32 over a 32-bit state; every op gets its own stream seeded from
// FNV-1a(op name) ^ MASTER_SEED, so adding or removing an op never shifts
// the inputs of any other op.

export const MASTER_SEED = 0x3125_0001;

export function hashSeed( str ) {

	let h = 0x811c9dc5;
	for ( let i = 0; i < str.length; i ++ ) {

		h ^= str.charCodeAt( i );
		h = Math.imul( h, 0x01000193 );

	}

	return ( h ^ MASTER_SEED ) >>> 0;

}

export class Rng {

	constructor( seed ) {

		this.s = ( typeof seed === 'string' ? hashSeed( seed ) : seed ) >>> 0;

	}

	next() { // uniform in [0,1)

		let t = ( this.s += 0x6D2B79F5 ) >>> 0;
		this.s = t;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	}

	f( lo, hi ) { return lo + ( hi - lo ) * this.next(); }
	int( lo, hi ) { return lo + Math.floor( this.next() * ( hi - lo + 1 ) ); } // inclusive
	bool( p = 0.5 ) { return this.next() < p; }
	pick( arr ) { return arr[ Math.floor( this.next() * arr.length ) ]; }
	vec( n, lo, hi ) { const a = []; for ( let i = 0; i < n; i ++ ) a.push( this.f( lo, hi ) ); return a; }

	unit( n ) { // uniform-ish unit n-vector by rejection from the cube

		for ( ;; ) {

			const a = this.vec( n, - 1, 1 );
			const l2 = a.reduce( ( s, x ) => s + x * x, 0 );
			if ( l2 > 1e-4 && l2 <= 1 ) { const l = Math.sqrt( l2 ); return a.map( x => x / l ); }

		}

	}

	f32vec( n, lo, hi ) { return this.vec( n, lo, hi ).map( Math.fround ); }

}
