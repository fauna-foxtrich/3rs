// parse organ: every STL / PLY / OBJ under examples/models plus seeded synthetic files (well-formed, odd,
// truncated, fuzzed) through the stock loaders, organ off and on. Recorded per case: the result tree with every
// typed array as raw bytes (NaN payloads included), the class of a thrown error, console output.
// The generators and the snapshot are the bed's (3rs/tools/parse-bed); the bed runs the same sets at 4000 seeds
// and up to 5M triangles, this is its quick form.
import { formats } from '../../tools/parse-bed/formats.js';
import { L } from '../../tools/parse-bed/loaders.js';
import { capture } from '../../tools/parse-bed/compare.js';

export const name = 'parse-files';

const top = new URL( '../../../', import.meta.url ).href;
const PER_SET = 40; // seeded cases per fuzz set and seed
const SIZES = 4; // of each "sizes" set: 1k .. 30k triangles

let stats = null;
const files = {};

// examples/jsm imports the bare specifier 'three'; the gate's page has no import map, so point it at this tree
async function addon( path ) {

	const src = await ( await fetch( top + path ) ).text();
	const code = src.replace( /from 'three';/, `from '${top}src/Three.js';` ).replace( /from '\.\.\/wasm\/parse\.js';/, `from '${top}examples/jsm/wasm/parse.js';` );
	const url = URL.createObjectURL( new Blob( [ code ], { type: 'text/javascript' } ) );
	try { return await import( url ); } finally { URL.revokeObjectURL( url ); }

}

async function prepare( THREE ) {

	if ( stats !== null ) return;

	L.STLLoader = ( await addon( 'examples/jsm/loaders/STLLoader.js' ) ).STLLoader;
	L.PLYLoader = ( await addon( 'examples/jsm/loaders/PLYLoader.js' ) ).PLYLoader;
	L.OBJLoader = ( await addon( 'examples/jsm/loaders/OBJLoader.js' ) ).OBJLoader;
	L.MeshBasicMaterial = THREE.MeshBasicMaterial;

	for ( const f in formats ) {

		files[ f ] = [];

		for ( const url of formats[ f ].files ) {

			const response = await fetch( top + url.replace( /^\//, '' ) );
			if ( ! response.ok ) throw new Error( 'parse-files: cannot fetch ' + url );
			files[ f ].push( { name: url, data: formats[ f ].text ? await response.text() : await response.arrayBuffer() } );

		}

	}

	stats = ( await import( top + 'examples/jsm/wasm/parse.js' ) ).parseStats;

}

// Firefox gives a NaN read from a file the bits of its own NaN; the kernel copies the file's, as Chrome does. No program can tell but through the bytes.
const KEEPS_NAN = ( () => { const v = new DataView( new ArrayBuffer( 4 ) ), f = new Float32Array( 1 ); v.setUint32( 0, 0x7fc12345 ); f[ 0 ] = v.getFloat32( 0 ); return new Uint32Array( f.buffer )[ 0 ] === 0x7fc12345; } )();

function put( record, label, v ) {

	if ( ArrayBuffer.isView( v ) ) {

		record( label, v.constructor.name + ' ' + v.length );
		record( label, new Uint8Array( KEEPS_NAN || ! /^Float/.test( v.constructor.name ) ? v.buffer : v.map( x => x ).buffer, KEEPS_NAN || ! /^Float/.test( v.constructor.name ) ? v.byteOffset : 0, v.byteLength ) );

	} else if ( typeof v === 'number' ) {

		record( label, v );

	} else if ( v === null || typeof v !== 'object' ) {

		record( label, typeof v + ':' + String( v ) );

	} else if ( Array.isArray( v ) ) {

		record( label, 'array ' + v.length );
		for ( let i = 0; i < v.length; i ++ ) put( record, label + '.' + i, v[ i ] );

	} else {

		const keys = Object.keys( v );
		record( label, 'keys ' + keys.join( ',' ) );
		for ( const k of keys ) put( record, label + '.' + k, v[ k ] );

	}

}

export async function run( { THREE, record, seed, side } ) {

	await prepare( THREE );
	const before = stats.files;
	const base = ( seed >>> 0 ) % 1000000;

	for ( const f in formats ) {

		const fmt = formats[ f ];
		const one = ( label, c ) => put( record, label, capture( c.parse || fmt.parse, c.data ) );

		for ( const c of files[ f ] ) one( c.name, c );

		for ( const set in fmt.sets ) {

			const count = /sizes/i.test( set ) ? SIZES : PER_SET;
			for ( let i = 0; i < count; i ++ ) one( `${f} ${set}#${base + i}`, fmt.sets[ set ]( base + i, i ) );

		}

	}

	// a run in which the kernel never parsed anything would compare stock with stock
	if ( side === 'B' && stats.files === before ) throw new Error( 'parse-files: the kernel path was never taken' );

}
