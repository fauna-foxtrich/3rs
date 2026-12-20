// seeded helpers shared by the generators

export function rng( seed ) {

	let s = seed >>> 0;
	const next = () => { // mulberry32

		s = ( s + 0x6D2B79F5 ) >>> 0;
		let t = s;
		t = Math.imul( t ^ ( t >>> 15 ), t | 1 );
		t ^= t + Math.imul( t ^ ( t >>> 7 ), t | 61 );
		return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296;

	};

	next.int = n => Math.floor( next() * n );
	next.pick = a => a[ Math.floor( next() * a.length ) ];
	next.coord = () => Math.fround( ( next() - 0.5 ) * 200 );
	return next;

}

const NUMBER_STYLES = [
	x => String( x ),
	x => x.toExponential( 6 ),
	x => x.toFixed( 6 ),
	x => x.toPrecision( 9 ),
	x => x.toFixed( 3 ),
	x => String( Math.round( x ) ),
	x => x.toExponential( 16 ).replace( 'e', 'E' ),
	x => ( x >= 0 ? '+' : '' ) + x.toFixed( 4 )
];

export function numberStyle( r, style ) {

	if ( style >= 0 ) return NUMBER_STYLES[ style ];
	return x => NUMBER_STYLES[ r.int( NUMBER_STYLES.length ) ]( x );

}

// builds a big ASCII file without ever holding it as one string
export class TextSink {

	constructor() {

		this.parts = [];
		this.bytes = 0;
		this.pending = [];
		this.pendingLength = 0;
		this.encoder = new TextEncoder();

	}

	push( s ) {

		this.pending.push( s );
		this.pendingLength += s.length;
		if ( this.pendingLength > 1 << 20 ) this.flush();

	}

	flush() {

		if ( this.pending.length === 0 ) return;
		const u8 = this.encoder.encode( this.pending.join( '' ) );
		this.parts.push( u8 );
		this.bytes += u8.length;
		this.pending = [];
		this.pendingLength = 0;

	}

	buffer() {

		this.flush();
		const out = new Uint8Array( this.bytes );
		let at = 0;
		for ( const p of this.parts ) { out.set( p, at ); at += p.length; }
		this.parts = [];
		return out.buffer;

	}

}

export const encode = s => new TextEncoder().encode( s ).buffer;

// random edits of a text, biased toward the tokens a format cares about
export function mutateText( r, text, dictionary ) {

	let s = text;

	for ( let k = 0, n = 1 + r.int( 4 ); k < n; k ++ ) {

		const a = r.int( s.length + 1 ), b = Math.min( s.length, a + r.int( 40 ) );

		switch ( r.int( 6 ) ) {

			case 0: s = s.slice( 0, a ) + s.slice( b ); break; // delete a span
			case 1: s = s.slice( 0, a ) + r.pick( dictionary ) + s.slice( a ); break; // insert a token
			case 2: s = s.slice( 0, a ) + r.pick( dictionary ) + s.slice( b ); break; // replace a span
			case 3: s = s.slice( 0, b ) + s.slice( a, b ) + s.slice( b ); break; // duplicate a span
			case 4: s = s.slice( 0, a ); break; // truncate
			default: s = s.slice( 0, a ) + String.fromCharCode( r.int( 128 ) ) + s.slice( a + 1 ); // one random ASCII byte

		}

	}

	return s;

}
