import { PLYLoader } from 'three/addons/loaders/PLYLoader.js';
import { rng, numberStyle, TextSink, encode, mutateText } from './rng.js';

const loader = new PLYLoader();

const SIZE = { char: 1, int8: 1, uchar: 1, uint8: 1, short: 2, int16: 2, ushort: 2, uint16: 2, int: 4, int32: 4, uint: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
const SETTER = { char: 'setInt8', int8: 'setInt8', uchar: 'setUint8', uint8: 'setUint8', short: 'setInt16', int16: 'setInt16', ushort: 'setUint16', uint16: 'setUint16', int: 'setInt32', int32: 'setInt32', uint: 'setUint32', uint32: 'setUint32', float: 'setFloat32', float32: 'setFloat32', double: 'setFloat64', float64: 'setFloat64' };
const isFloat = t => /float|double/.test( t );
const INTS = [ 'char', 'uchar', 'short', 'ushort', 'int', 'uint', 'int8', 'uint8', 'int16', 'uint16', 'int32', 'uint32' ];
const FLOATS = [ 'float', 'double', 'float32', 'float64' ];

// spec: { format, eol, headerExtra: [lines], elements: [ { name, count, declared, props: [ { name, type, list, countType } ], row( i ) -> values (arrays for lists) } ] }
// Writes into a growable byte buffer; ASCII numbers are formatted by fmt.
function write( spec, fmt ) {

	const eol = spec.eol || '\n';
	const lines = [ 'ply', `format ${spec.format} 1.0`, ...( spec.headerExtra || [] ) ];

	for ( const e of spec.elements ) {

		lines.push( `element ${e.name} ${e.declared !== undefined ? e.declared : e.count}` );
		for ( const p of e.props ) lines.push( p.list ? `property list ${p.countType} ${p.type} ${p.name}` : `property ${p.type} ${p.name}` );

	}

	lines.push( 'end_header' );
	const header = lines.join( eol ) + eol;

	if ( spec.format === 'ascii' ) {

		const sink = new TextSink();
		sink.push( header );

		for ( const e of spec.elements ) {

			for ( let i = 0; i < e.count; i ++ ) {

				const row = e.row( i );
				const out = [];

				for ( let k = 0; k < e.props.length; k ++ ) {

					const p = e.props[ k ], v = row[ k ];
					const f = isFloat( p.type ) ? fmt : String;
					if ( p.list ) { out.push( String( v.length ) ); for ( const x of v ) out.push( typeof x === 'string' ? x : f( x ) ); } else out.push( typeof v === 'string' ? v : f( v ) );

				}

				sink.push( out.join( ' ' ) + eol );

			}

		}

		return sink.buffer();

	}

	const little = spec.format === 'binary_little_endian';
	let cap = 1 << 16, u8 = new Uint8Array( cap ), view = new DataView( u8.buffer ), at = 0;
	const need = n => {

		if ( at + n <= cap ) return;
		while ( at + n > cap ) cap *= 2;
		const bigger = new Uint8Array( cap );
		bigger.set( u8.subarray( 0, at ) );
		u8 = bigger; view = new DataView( u8.buffer );

	};

	need( header.length );
	for ( let i = 0; i < header.length; i ++ ) u8[ at ++ ] = header.charCodeAt( i );

	const put = ( type, v ) => { need( 8 ); view[ SETTER[ type ] ]( at, v, little ); at += SIZE[ type ]; };

	for ( const e of spec.elements ) {

		for ( let i = 0; i < e.count; i ++ ) {

			const row = e.row( i );

			for ( let k = 0; k < e.props.length; k ++ ) {

				const p = e.props[ k ], v = row[ k ];
				if ( p.list ) { put( p.countType, v.length ); for ( const x of v ) put( p.type, x ); } else put( p.type, v );

			}

		}

	}

	return u8.buffer.slice( 0, at );

}

const intValue = ( r, type ) => {

	const bits = SIZE[ type ] * 8, signed = ! /^u/.test( type );
	const v = r.int( 2 ** Math.min( bits, 31 ) ) * ( bits === 32 && r() < 0.5 ? 2 : 1 );
	return signed ? v - 2 ** ( bits - 1 ) : v;

};

// a random but coherent file description
function randomSpec( seed, o = {} ) {

	const r = rng( seed );
	const format = o.format || r.pick( [ 'ascii', 'binary_little_endian', 'binary_big_endian' ] );
	const nv = o.vertices !== undefined ? o.vertices : r.int( 40 );
	const nf = o.faces !== undefined ? o.faces : r.int( 40 );
	const posType = r() < 0.7 ? 'float' : r.pick( [ ...FLOATS, ...INTS ] );
	const vprops = [];
	const gens = [];
	const add = ( name, type, gen ) => { vprops.push( { name, type } ); gens.push( gen ); };
	const num = type => isFloat( type ) ? () => r.coord() : () => intValue( r, type );

	const posNames = r.pick( [ [ 'x', 'y', 'z' ], [ 'x', 'y', 'z' ], [ 'px', 'py', 'pz' ], [ 'posx', 'posy', 'posz' ] ] );
	const havePos = r() < 0.95 ? 3 : r.int( 3 );
	for ( let i = 0; i < havePos; i ++ ) add( posNames[ i ], r() < 0.9 ? posType : r.pick( [ ...FLOATS, ...INTS ] ), num( posType ) );

	if ( r() < 0.5 ) {

		const names = r.pick( [ [ 'nx', 'ny', 'nz' ], [ 'normalx', 'normaly', 'normalz' ] ] );
		const t = r() < 0.8 ? 'float' : r.pick( [ ...FLOATS, ...INTS ] );
		for ( let i = 0; i < ( r() < 0.9 ? 3 : 2 ); i ++ ) add( names[ i ], t, num( t ) );

	}

	if ( r() < 0.4 ) {

		const names = r.pick( [ [ 's', 't' ], [ 'u', 'v' ], [ 'texture_u', 'texture_v' ], [ 'tx', 'ty' ] ] );
		const t = r() < 0.8 ? 'float' : r.pick( [ ...FLOATS, ...INTS ] );
		for ( const n of names ) add( n, t, () => isFloat( t ) ? r() : intValue( r, t ) );

	}

	const colour = ( addTo, genTo, chance ) => {

		if ( r() >= chance ) return;
		const names = r.pick( [ [ 'red', 'green', 'blue' ], [ 'red', 'green', 'blue' ], [ 'diffuse_red', 'diffuse_green', 'diffuse_blue' ], [ 'r', 'g', 'b' ], [ 'diffuse_r', 'diffuse_g', 'diffuse_b' ] ] );
		const t = r() < 0.6 ? 'uchar' : r.pick( [ 'uint8', 'ushort', 'uint16', 'char', 'short', 'float', 'double', 'int', 'uint', 'int8', 'int16' ] );
		const mixed = r() < 0.07;

		for ( let i = 0; i < ( r() < 0.93 ? 3 : 2 ); i ++ ) {

			const ti = mixed && i === 1 ? r.pick( [ 'float', 'ushort', 'uchar' ] ) : t;
			addTo.push( { name: names[ i ], type: ti } );
			genTo.push( isFloat( ti ) ? () => r() : ( o.wildColours && format === 'ascii' && r() < 0.02 ? () => r.pick( [ 300, - 5, 'x', 70000, '12.7', '0x10' ] ) : () => intValue( r, ti ) ) );

		}

		if ( r() < 0.3 ) { addTo.push( { name: 'alpha', type: 'uchar' } ); genTo.push( () => r.int( 256 ) ); }

	};

	colour( vprops, gens, 0.5 );

	const custom = {};

	if ( r() < 0.4 ) {

		for ( const [ attr, names ] of r.pick( [ [ [ 'quality', [ 'quality' ] ] ], [ [ 'aux', [ 'intensity', 'confidence' ] ] ], [ [ 'aux', [ 'intensity', 'confidence' ] ], [ 'label', [ 'label' ] ] ], [ [ 'missing', [ 'nope', 'quality' ] ] ] ] ) ) {

			custom[ attr ] = names;
			const t = r.pick( [ 'float', 'float', 'uchar', 'int', 'double', 'ushort' ] );
			for ( const n of names ) if ( n !== 'nope' ) add( n, r() < 0.8 ? t : r.pick( [ 'float', 'int' ] ), num( t ) );

		}

	}

	if ( r() < 0.1 ) { vprops.push( { name: 'neighbours', type: r.pick( [ 'int', 'uchar', 'float' ] ), list: true, countType: 'uchar' } ); gens.push( () => Array.from( { length: r.int( 4 ) }, () => r.int( 100 ) ) ); }

	// shuffle property order
	if ( r() < 0.3 ) for ( let i = vprops.length - 1; i > 0; i -- ) { const j = r.int( i + 1 ); [ vprops[ i ], vprops[ j ] ] = [ vprops[ j ], vprops[ i ] ]; [ gens[ i ], gens[ j ] ] = [ gens[ j ], gens[ i ] ]; }

	const elements = [ { name: 'vertex', count: nv, props: vprops, row: () => gens.map( g => g() ) } ];

	// faces
	const fprops = [], fgens = [];
	const shape = o.shape || r.pick( [ 'tri', 'tri', 'quad', 'mix', 'mix', 'poly' ] );
	const big = r() < 0.15 ? 70000 : Math.max( nv, 1 );
	const itemType = r() < 0.7 ? r.pick( [ 'int', 'uint' ] ) : r.pick( [ 'short', 'ushort', 'uchar', 'int32', 'uint32', 'float' ] );
	let last = 3;
	const corners = () => shape === 'tri' ? 3 : shape === 'quad' ? 4 : shape === 'mix' ? 3 + r.int( 2 ) : r.int( 7 );
	fprops.push( { name: r() < 0.7 ? 'vertex_indices' : 'vertex_index', type: itemType, list: true, countType: r() < 0.7 ? 'uchar' : r.pick( [ 'int', 'ushort', 'uint', 'char', 'short' ] ) } );
	fgens.push( () => { last = corners(); return Array.from( { length: last }, () => r.int( big ) ); } );

	if ( r() < 0.25 ) {

		fprops.push( { name: 'texcoord', type: r() < 0.85 ? 'float' : r.pick( [ 'double', 'uchar', 'int' ] ), list: true, countType: 'uchar' } );
		fgens.push( () => Array.from( { length: r() < 0.9 ? last * 2 : r.int( 9 ) }, () => r() ) );

	}

	colour( fprops, fgens, 0.25 );
	if ( r() < 0.1 ) { fprops.push( { name: 'flags', type: 'uchar' } ); fgens.push( () => r.int( 256 ) ); }
	if ( r() < 0.15 ) { fprops.reverse(); fgens.reverse(); const g0 = fgens.slice(); const idx = fprops.findIndex( p => /vertex_ind/.test( p.name ) ); const tex = fprops.findIndex( p => p.name === 'texcoord' ); if ( tex >= 0 && tex < idx ) { fgens[ tex ] = () => Array.from( { length: r.int( 9 ) }, () => r() ); } void g0; }

	const face = { name: 'face', count: nf, props: fprops, row: () => fgens.map( g => g() ) };
	const edge = { name: r.pick( [ 'edge', 'material', 'camera' ] ), count: r.int( 5 ), props: [ { name: 'vertex1', type: 'int' }, { name: 'vertex2', type: r.pick( [ 'int', 'float', 'uchar' ] ) }, { name: 'tags', type: 'short', list: true, countType: 'uchar' } ], row: () => [ r.int( 9 ), r.int( 9 ), Array.from( { length: r.int( 4 ) }, () => r.int( 9 ) ) ] };

	const where = r.int( 8 );
	if ( where === 0 ) elements.unshift( edge );
	if ( where === 1 ) elements.push( edge );
	if ( r() < 0.9 ) elements.push( face );
	if ( where === 2 ) elements.push( edge );
	if ( r() < 0.03 ) elements.reverse();

	const headerExtra = [];
	if ( r() < 0.4 ) headerExtra.push( 'comment made by the 3rs bed' );
	if ( r() < 0.1 ) headerExtra.push( 'obj_info something 1 2' );
	if ( r() < 0.03 ) headerExtra.push( 'comment end_header is near' );
	if ( r() < 0.03 ) headerExtra.push( 'strange line' );

	return { spec: { format, eol: r() < 0.15 ? '\r\n' : '\n', headerExtra, elements }, custom, r };

}

function parserFor( custom, mapping ) {

	if ( Object.keys( custom ).length === 0 && ! mapping ) return undefined;
	const l = new PLYLoader();
	l.setCustomPropertyNameMapping( custom );
	if ( mapping ) l.setPropertyNameMapping( mapping );
	return data => l.parse( data );

}

function standard( format, triangles, colours ) {

	const r = rng( 11 );
	const nv = Math.max( 3, Math.floor( triangles / 2 ) );
	const vprops = [ 'x', 'y', 'z', 'nx', 'ny', 'nz' ].map( name => ( { name, type: 'float' } ) );
	if ( colours ) for ( const name of [ 'red', 'green', 'blue' ] ) vprops.push( { name, type: 'uchar' } );
	return write( { format, elements: [
		{ name: 'vertex', count: nv, props: vprops, row: () => colours ? [ r.coord(), r.coord(), r.coord(), r() - 0.5, r() - 0.5, r() - 0.5, r.int( 256 ), r.int( 256 ), r.int( 256 ) ] : [ r.coord(), r.coord(), r.coord(), r() - 0.5, r() - 0.5, r() - 0.5 ] },
		{ name: 'face', count: triangles, props: [ { name: 'vertex_indices', type: 'int', list: true, countType: 'uchar' } ], row: () => [ [ r.int( nv ), r.int( nv ), r.int( nv ) ] ] }
	] }, x => x.toPrecision( 7 ) );

}

const DICTIONARY = [ 'ply', 'format', 'ascii', 'binary_little_endian', 'element', 'vertex', 'face', 'property', 'list', 'uchar', 'int', 'float', 'double', 'x', 'y', 'z', 'red', 'vertex_indices', 'texcoord', 'end_header', 'comment',
	' ', '\n', '\r\n', '\t', '3', '4', '0', '-1', '65535', '70000', '1e3', '0x1F', '1.5', 'nan', 'NaN', 'Infinity', '-Infinity', '.', '-', '4294967296', '1e400', 'é', ' ', '\0', 'toString', '__proto__', 'uint64', 'descriptors', 'element vertex 2\n', 'property float x\n', 'property list uchar int vertex_indices\n', 'end_header\n' ];

const sizes = [ 1000, 3000, 10000, 30000, 100000, 300000, 1000000, 2000000, 5000000 ];

export const ply = {

	parse: data => loader.parse( data ),

	files: [ 'ascii/dolphins.ply', 'ascii/dolphins_colored.ply', 'binary/Lucy100k.ply', 'binary/dolphins_be.ply', 'binary/dolphins_le.ply' ].map( f => '/examples/models/ply/' + f ),

	sets: {

		// position + normal (+ uchar colour) triangle meshes, 1k..5M triangles, binary little and big endian
		binarySizes: ( seed, i ) => ( { name: sizes[ i % 9 ] + ' tris', data: standard( i % 2 ? 'binary_big_endian' : 'binary_little_endian', sizes[ i % 9 ], i % 3 === 0 ) } ),

		// the same as text, 1k..1M triangles
		asciiSizes: ( seed, i ) => ( { name: sizes[ i % 7 ] + ' tris', data: standard( 'ascii', sizes[ i % 7 ], i % 2 === 0 ) } ),

		// every combination the header can declare: types, optional attributes, quads and polygons,
		// per-face uvs and colours, custom attributes, extra elements, both byte orders and text
		random: ( seed ) => {

			const { spec, custom, r } = randomSpec( seed, { wildColours: true } );
			const mapping = r() < 0.1 ? { diffuse_red: 'red', quality: 'x', confidence: 'nz' } : null;
			return { name: spec.format, data: write( spec, numberStyle( r, - 1 ) ), parse: parserFor( custom, mapping ) };

		},

		// declared counts that disagree with the content, and files cut short
		broken: ( seed ) => {

			const { spec, custom, r } = randomSpec( seed );
			for ( const e of spec.elements ) if ( r() < 0.5 ) e.declared = r.pick( [ 0, e.count + 1, e.count * 2, Math.max( 0, e.count - 1 ), 4000000000, 1e12, - 3, 'x', '1e3', '0x10' ] );
			let data = write( spec, numberStyle( r, - 1 ) );
			if ( r() < 0.6 ) data = data.slice( 0, r.int( data.byteLength + 1 ) );
			return { name: spec.format, data, parse: parserFor( custom ) };

		},

		// ASCII files with random edits to header and body
		asciiFuzz: ( seed ) => {

			const { spec, custom, r } = randomSpec( seed, { format: 'ascii', vertices: rng( seed ).int( 6 ), faces: rng( seed + 1 ).int( 6 ) } );
			const text = new TextDecoder().decode( write( spec, numberStyle( r, - 1 ) ) );
			return { data: encode( mutateText( r, text, DICTIONARY ) ), parse: parserFor( custom ) };

		},

		// binary files with random edits to the header text
		binaryHeaderFuzz: ( seed ) => {

			const { spec, custom, r } = randomSpec( seed, { format: rng( seed ).pick( [ 'binary_little_endian', 'binary_big_endian' ] ), vertices: 5, faces: 4 } );
			const bytes = new Uint8Array( write( spec, String ) );
			let cut = 0;
			for ( let i = 0; i + 10 < bytes.length; i ++ ) if ( String.fromCharCode( ...bytes.subarray( i, i + 10 ) ) === 'end_header' ) { cut = i + 10; break; }
			const head = encode( mutateText( r, String.fromCharCode( ...bytes.subarray( 0, cut ) ), DICTIONARY ) );
			const out = new Uint8Array( head.byteLength + bytes.length - cut );
			out.set( new Uint8Array( head ) );
			out.set( bytes.subarray( cut ), head.byteLength );
			return { data: out.buffer, parse: parserFor( custom ) };

		},

		// text given as a string (stock path by design)
		asciiString: ( seed ) => {

			const { spec, custom, r } = randomSpec( seed, { format: 'ascii' } );
			return { data: new TextDecoder().decode( write( spec, numberStyle( r, - 1 ) ) ), parse: parserFor( custom ) };

		}

	},

	bench: {

		binary: triangles => ( { data: standard( 'binary_little_endian', triangles, false ) } ),
		binaryColor: triangles => ( { data: standard( 'binary_little_endian', triangles, true ) } ),
		ascii: triangles => ( { data: standard( 'ascii', triangles, true ) } )

	}

};
