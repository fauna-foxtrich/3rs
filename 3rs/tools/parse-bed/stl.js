import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { rng, numberStyle, TextSink, encode, mutateText } from './rng.js';

const loader = new STLLoader();

// ---- generators -----------------------------------------------------------------------------------

// opts: colors (header COLOR=), weird (rate of NaN/Inf/denormal bit patterns), solidHeader, extra (trailing bytes)
function binary( seed, triangles, opts = {} ) {

	const r = rng( seed );
	const extra = opts.extra || 0;
	const buffer = new ArrayBuffer( 84 + triangles * 50 + extra );
	const u8 = new Uint8Array( buffer ), view = new DataView( buffer );

	if ( opts.header !== 'zero' ) for ( let i = 0; i < 80; i ++ ) u8[ i ] = 32 + r.int( 90 );
	if ( opts.solidHeader ) u8.set( [ 115, 111, 108, 105, 100, 32 ], opts.solidHeader - 1 );

	for ( let k = 0; k < ( opts.colors || 0 ); k ++ ) {

		const at = k === 0 && opts.colorAt !== undefined ? opts.colorAt : r.int( 71 );
		u8.set( [ 0x43, 0x4F, 0x4C, 0x4F, 0x52, 0x3D, r.int( 256 ), r.int( 256 ), r.int( 256 ), r.int( 256 ) ], at );

	}

	view.setUint32( 80, opts.faces !== undefined ? opts.faces : triangles, true );
	const weird = opts.weird || 0;

	for ( let f = 0; f < triangles; f ++ ) {

		const at = 84 + f * 50;

		for ( let k = 0; k < 12; k ++ ) {

			if ( weird > 0 && r() < weird ) {

				// any bit pattern: quiet NaNs with payloads, infinities, denormals, -0.
				// Signalling NaNs are left out: stock's own output for them depends on the JIT tier
				// (unoptimised code quiets them through the double round trip, TurboFan copies the bits).
				const hi = r.pick( [ 0x7F80, 0xFF80, 0x7FC0, 0x7FE0, 0xFFF5, 0x0000, 0x8000, 0x7F7F, r.int( 65536 ) ] );
				let bits = ( ( hi << 16 ) | ( ( hi & 0x7FFF ) === 0x7F80 && r() < 0.5 ? 0 : r.int( 65536 ) ) ) >>> 0;
				if ( ( bits & 0x7F800000 ) === 0x7F800000 && ( bits & 0x007FFFFF ) !== 0 ) bits = ( bits | 0x00400000 ) >>> 0;
				view.setUint32( at + k * 4, bits, true );

			} else {

				view.setFloat32( at + k * 4, r.coord(), true );

			}

		}

		view.setUint16( at + 48, r.int( 65536 ), true );

	}

	for ( let i = 0; i < extra; i ++ ) u8[ 84 + triangles * 50 + i ] = r.int( 256 );
	return buffer;

}

const NAMES = [ '', 'part', 'left wing', 'a solid thing', ' padded ', 'Ünï', 'x\ty', 'solid', 'facet', 'exported by 3rs 1.0', 'n4m3_w1th-chars!' ];

// opts: solids, style (number style, -1 mixed), eol, indent, names (false: none), compact
function asciiText( seed, triangles, opts = {} ) {

	const r = rng( seed );
	const solids = Math.max( 1, opts.solids || 1 );
	const fmt = numberStyle( r, opts.style === undefined ? - 1 : opts.style );
	const eol = opts.eol || '\n';
	const ind = opts.indent === undefined ? '  ' : opts.indent;
	const sink = opts.sink || { s: [], push( x ) { this.s.push( x ); } };
	const per = Math.ceil( triangles / solids );
	let made = 0;

	for ( let s = 0; s < solids; s ++ ) {

		const name = opts.names === false ? '' : ( opts.asciiNames ? NAMES.filter( n => /^[\x00-\x7f]*$/.test( n ) ) : NAMES )[ r.int( NAMES.length ) ] || '';
		sink.push( 'solid' + ( name !== '' || r() < 0.5 ? ' ' + name : '' ) + eol );

		for ( let f = 0; f < per && made < triangles; f ++, made ++ ) {

			sink.push( `${ind}facet normal ${fmt( r() - 0.5 )} ${fmt( r() - 0.5 )} ${fmt( r() - 0.5 )}${eol}${ind}${ind}outer loop${eol}` +
				`${ind}${ind}${ind}vertex ${fmt( r.coord() )} ${fmt( r.coord() )} ${fmt( r.coord() )}${eol}` +
				`${ind}${ind}${ind}vertex ${fmt( r.coord() )} ${fmt( r.coord() )} ${fmt( r.coord() )}${eol}` +
				`${ind}${ind}${ind}vertex ${fmt( r.coord() )} ${fmt( r.coord() )} ${fmt( r.coord() )}${eol}` +
				`${ind}${ind}endloop${eol}${ind}endfacet${eol}` );

		}

		sink.push( 'endsolid' + ( r() < 0.7 ? ' ' + name : '' ) + eol );

	}

	return opts.sink ? null : sink.s.join( '' );

}

function asciiBuffer( seed, triangles, opts = {} ) {

	const sink = new TextSink();
	asciiText( seed, triangles, { ...opts, sink } );
	return sink.buffer();

}

const DICTIONARY = [ 'solid', 'endsolid', 'facet', 'endfacet', 'normal', 'vertex', 'outer loop', 'endloop', ' ', '  ', '\n', '\r\n', '\t', '\v', '\f',
	'1e', '+', '-', '.', 'e5', '1.5e+3', '-.5', '5.', 'x', 'NaN', 'Infinity', '-Infinity', '0x10', '1e400', '1e-400', '.e1', '+.', '00012', 'E', 'solid ', 'solid\n', 'é', ' ', ' ', '\0' ];

// ---- sets --------------------------------------------------------------------------------------------

const sizes = [ 1000, 3000, 10000, 30000, 100000, 300000, 1000000, 2000000, 5000000 ];

export const stl = {

	parse: data => loader.parse( data ),

	files: [ 'ascii/pr2_head_pan.stl', 'ascii/pr2_head_tilt.stl', 'ascii/slotted_disk.stl', 'binary/colored.stl', 'binary/pr2_head_pan.stl', 'binary/pr2_head_tilt.stl' ].map( f => '/examples/models/stl/' + f ),

	sets: {

		// binary, 1k..5M triangles, half with per-face colours
		binarySizes: ( seed, i ) => ( { name: sizes[ i % sizes.length ] + ' tris', data: binary( seed, sizes[ i % sizes.length ], { colors: i % 2 } ) } ),

		// ASCII, 1k..1M triangles, 1..9 solids, mixed number formats and line ends
		asciiSizes: ( seed, i ) => {

			const n = sizes[ i % 7 ];
			return { name: n + ' tris', data: asciiBuffer( seed, n, { solids: 1 + ( i * 3 ) % 9, eol: i % 3 === 1 ? '\r\n' : '\n', asciiNames: true } ) };

		},

		// small binary files with odd content: NaN payloads, colour headers in every position, "solid" headers, trailing bytes
		binaryOdd: ( seed ) => {

			const r = rng( seed ^ 0x51ab );
			const opts = { weird: r.pick( [ 0, 0.05, 0.5, 1 ] ), colors: r.int( 4 ), colorAt: r.int( 71 ), header: r.pick( [ 'zero', 'text' ] ) };
			if ( r() < 0.3 ) opts.solidHeader = 1 + r.int( 7 );
			if ( r() < 0.3 ) opts.extra = r.int( 60 );
			return { data: binary( seed, r.int( 40 ), opts ) };

		},

		// truncated or count-mismatched binary files (stock throws on most)
		binaryBroken: ( seed ) => {

			const r = rng( seed ^ 0x77 );
			const n = r.int( 30 );
			let data = binary( seed, n, { colors: r.int( 2 ), faces: r() < 0.5 ? n + r.int( 5 ) - 2 : r.pick( [ 0, 1, n * 2, 0xFFFFFFFF, 0x7FFFFFFF, 1 << 24 ] ), header: 'zero' } );
			if ( r() < 0.6 ) data = data.slice( 0, r.int( data.byteLength + 1 ) );
			return { data };

		},

		// small ASCII files in every style
		asciiStyles: ( seed ) => {

			const r = rng( seed ^ 0x1234 );
			return { data: encode( asciiText( seed, r.int( 12 ), { solids: 1 + r.int( 4 ), style: r.int( 9 ) - 1, eol: r.pick( [ '\n', '\r\n', '\r', '\n\n', ' ' ] ), indent: r.pick( [ '', ' ', '  ', '\t' ] ) } ) ) };

		},

		// mutated ASCII: deletions, insertions, truncation, junk numbers, non-ASCII bytes
		asciiFuzz: ( seed ) => {

			const r = rng( seed ^ 0xbeef );
			const base = asciiText( seed, 1 + r.int( 5 ), { solids: 1 + r.int( 3 ), style: r.int( 9 ) - 1, indent: r.pick( [ '', ' ' ] ) } );
			return { data: encode( mutateText( r, base, DICTIONARY ) ) };

		},

		// the same, as a string argument (stock path by design; checks the routing leaves it alone)
		asciiString: ( seed ) => ( { data: asciiText( seed, 3, { solids: 2 } ) } )

	},

	bench: {

		binary: triangles => ( { data: binary( 7, triangles, {} ) } ),
		binaryColor: triangles => ( { data: binary( 7, triangles, { colors: 1 } ) } ),
		ascii: triangles => ( { data: asciiBuffer( 7, triangles, { style: 1, asciiNames: true, indent: ' ' } ) } )

	}

};
