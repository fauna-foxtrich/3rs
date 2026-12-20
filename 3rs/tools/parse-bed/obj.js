import { L } from './loaders.js';
import { rng, numberStyle, TextSink, mutateText } from './rng.js';

let loader = null;

// a loader with a material creator, as MTLLoader would supply
let withMaterials = null;

function materialLoader() {

	if ( withMaterials === null ) {

		withMaterials = new L.OBJLoader();
		withMaterials.setMaterials( { create: name => { const m = new L.MeshBasicMaterial(); m.name = 'made:' + name; return m; } } );

	}

	return withMaterials;

}

const NAMES = [ 'cube', 'left wing', 'Body_01', 'a  b', 'default', 'x', 'mesh.001', 'off', '0', 'o', 'g' ];

// opts: style ('v' | 'vt' | 'vn' | 'vtn' | 'mix'), colours (rate), polygons (max corners), negative (rate of relative indices),
// objects, materials, smoothing, lines, points, eol, sep, numbers (style), interleave, continuation, junk
function text( seed, triangles, opts = {} ) {

	const r = rng( seed );
	const fmt = numberStyle( r, opts.numbers === undefined ? - 1 : opts.numbers );
	const eol = opts.eol || '\n';
	const sep = opts.sep || ' ';
	const sink = opts.sink || { s: [], push( x ) { this.s.push( x ); } };
	const style = opts.style || 'vtn';
	const maxCorners = opts.polygons || 3;
	const chunk = opts.interleave ? Math.max( 1, Math.ceil( triangles / opts.interleave ) ) : triangles;
	let nv = 0, nt = 0, nn = 0, made = 0;

	if ( opts.header !== false ) sink.push( '# 3rs bed' + eol + ( opts.materials ? 'mtllib scene.mtl' + eol : '' ) );

	const ref = ( kind, count ) => {

		if ( count === 0 ) return 1;
		const k = 1 + r.int( count );
		return opts.negative && r() < opts.negative ? k - count - 1 : k;

	};

	while ( made < triangles || nv === 0 ) {

		const want = Math.min( chunk, Math.max( 1, triangles - made ) );
		const verts = Math.max( 3, Math.ceil( want / 2 ) + 2 );

		for ( let i = 0; i < verts; i ++ ) {

			let line = 'v' + sep + fmt( r.coord() ) + sep + fmt( r.coord() ) + sep + fmt( r.coord() );
			if ( opts.colours && r() < opts.colours ) line += sep + fmt( r() ) + sep + fmt( r() ) + sep + fmt( r() );
			else if ( opts.junk && r() < 0.05 ) line += r.pick( [ ' ', ' 1.0', ' 1 2', ' 1 2 ', '\t', ' 0.5 0.5', ' # c' ] );
			sink.push( line + eol );
			nv ++;

		}

		for ( let i = 0; i < verts; i ++ ) { sink.push( 'vt' + sep + fmt( r() ) + sep + fmt( r() ) + ( opts.junk && r() < 0.05 ? ' 0' : '' ) + eol ); nt ++; }
		for ( let i = 0; i < verts; i ++ ) { sink.push( 'vn' + sep + fmt( r() - 0.5 ) + sep + fmt( r() - 0.5 ) + sep + fmt( r() - 0.5 ) + eol ); nn ++; }

		if ( opts.objects && r() < opts.objects ) sink.push( r.pick( [ 'o', 'g', 'o', 'g ' ] ) + ' ' + r.pick( NAMES ) + eol );
		else if ( opts.objects && r() < 0.05 ) sink.push( r.pick( [ 'o', 'g', 'o   ', 'group', 'object x' ] ) + eol );

		let produced = 0;

		while ( produced < want ) {

			if ( opts.materials && r() < opts.materials ) sink.push( 'usemtl ' + r.pick( NAMES ) + eol );
			if ( opts.smoothing && r() < opts.smoothing ) sink.push( 's ' + r.pick( [ '1', '0', 'off', 'on', 'OFF', '2', ' 0', '0 ', '' ] ) + eol );
			if ( opts.objects && r() < opts.objects / 4 ) sink.push( r.pick( [ 'o ', 'g ' ] ) + r.pick( NAMES ) + eol );

			if ( opts.lines && r() < opts.lines ) {

				const n = 2 + r.int( 4 ), uv = r() < 0.4;
				let line = 'l';
				for ( let k = 0; k < n; k ++ ) line += sep + ref( 'v', nv ) + ( uv ? '/' + ref( 't', nt ) : '' );
				sink.push( line + eol );

			}

			if ( opts.points && r() < opts.points ) {

				let line = 'p';
				for ( let k = 0, n = 1 + r.int( 4 ); k < n; k ++ ) line += sep + ref( 'v', nv );
				sink.push( line + eol );

			}

			const corners = 3 + r.int( maxCorners - 2 );
			const st = style === 'mix' ? r.pick( [ 'v', 'vt', 'vn', 'vtn' ] ) : style;
			let line = 'f';

			for ( let k = 0; k < corners; k ++ ) {

				const v = ref( 'v', nv );
				line += sep + ( st === 'v' ? v : st === 'vt' ? v + '/' + ref( 't', nt ) : st === 'vn' ? v + '//' + ref( 'n', nn ) : v + '/' + ref( 't', nt ) + '/' + ref( 'n', nn ) );
				if ( opts.continuation && r() < opts.continuation ) line += ' \\' + eol;

			}

			sink.push( line + eol );
			produced += corners - 2;

		}

		made += produced;

	}

	return opts.sink ? null : sink.s.join( '' );

}

function big( seed, triangles, opts ) {

	const sink = new TextSink();
	text( seed, triangles, { ...opts, sink } );
	return new TextDecoder().decode( sink.buffer() ); // one flat string

}

const DICTIONARY = [ 'v ', 'vn ', 'vt ', 'f ', 'l ', 'p ', 'o ', 'g ', 's ', 'usemtl ', 'mtllib ', 'usemap ', '#', '/', '//', '\\\n', '\\\r\n', '\n', '\r\n', '\r', ' ', '\t', '  ',
	'1', '2', '-1', '-2', '0', '99999', '1/1/1', '1//1', '1/', '/1', '-0', '+3', '1e2', '0x2', '1.5', 'NaN', 'Infinity', '-Infinity', '.5', 'e', 'off', 'on', 'é', ' ', '\0', '\n\0\n', 'vp 1 2 3\n', 'f 1 2 3 4 5\n', 'v 1 2 3 0.1 0.2 0.3\n', 'v 1 2 3 \n', 'f\n', 'p\n', 'l\n', 'l 1 2/1 3\n', 's\n', 'o\n' ];

const sizes = [ 1000, 3000, 10000, 30000, 100000, 300000, 1000000, 2000000, 5000000 ];

export const obj = {

	text: true,

	parse: data => ( loader || ( loader = new L.OBJLoader() ) ).parse( data ),

	files: [ 'cerberus/Cerberus.obj', 'female02/female02.obj', 'female02/female02_vertex_colors.obj', 'male02/male02.obj', 'ninja/ninjaHead_Low.obj', 'tree.obj', 'walt/WaltHead.obj' ].map( f => '/examples/models/obj/' + f ),

	sets: {

		// v/vt/vn triangle meshes, 1k..5M triangles
		sizes: ( seed, i ) => ( { name: sizes[ i % 9 ] + ' tris', data: big( seed, sizes[ i % 9 ], { style: [ 'vtn', 'v', 'vn', 'vt' ][ i % 4 ], numbers: 2, objects: i % 3 === 0 ? 0.3 : 0, interleave: i % 2 ? 50 : 0 } ) } ),

		// everything the format has, small files
		features: ( seed ) => {

			const r = rng( seed ^ 0xabc );
			const data = text( seed, 1 + r.int( 30 ), {
				style: r.pick( [ 'v', 'vt', 'vn', 'vtn', 'mix' ] ), colours: r.pick( [ 0, 0, 1, 0.5 ] ), polygons: r.pick( [ 3, 4, 6 ] ), negative: r.pick( [ 0, 0.3, 1 ] ),
				objects: r.pick( [ 0, 0.3, 0.8 ] ), materials: r.pick( [ 0, 0.3, 0.8 ] ), smoothing: r.pick( [ 0, 0.3 ] ), lines: r.pick( [ 0, 0, 0.3 ] ), points: r.pick( [ 0, 0, 0.3 ] ),
				eol: r.pick( [ '\n', '\n', '\r\n' ] ), sep: r.pick( [ ' ', ' ', '  ', '\t' ] ), interleave: r.pick( [ 0, 3 ] ), continuation: r.pick( [ 0, 0, 0.2 ] ), junk: r() < 0.3, header: r() < 0.8
			} );
			return { data, parse: r() < 0.2 ? ( d => materialLoader().parse( d ) ) : undefined };

		},

		// vertices only: the point-cloud branch, with and without colours
		clouds: ( seed ) => {

			const r = rng( seed ^ 0x99 );
			const fmt = numberStyle( r, - 1 );
			const colours = r.pick( [ 0, 1, 1, 0.5 ] );
			let s = '';
			for ( let i = 0, n = r.int( 12 ); i < n; i ++ ) s += `v ${fmt( r.coord() )} ${fmt( r.coord() )} ${fmt( r.coord() )}` + ( r() < colours ? ` ${fmt( r() )} ${fmt( r() )} ${fmt( r() )}` : '' ) + '\n';
			if ( r() < 0.3 ) s += 'vn 0 0 1\nvt 0 0\n';
			if ( r() < 0.2 ) s += 'o empty\n';
			return { data: s };

		},

		// random edits: broken references, stray tokens, non-ASCII, truncation
		fuzz: ( seed ) => {

			const r = rng( seed ^ 0xf00 );
			const base = text( seed, 1 + r.int( 6 ), { style: r.pick( [ 'v', 'vt', 'vn', 'vtn', 'mix' ] ), colours: r.pick( [ 0, 1 ] ), polygons: 4, negative: 0.3, objects: 0.5, materials: 0.5, smoothing: 0.3, lines: 0.2, points: 0.2, eol: r.pick( [ '\n', '\r\n' ] ) } );
			return { data: mutateText( r, base, DICTIONARY ) };

		}

	},

	bench: {

		positionsOnly: triangles => ( { data: big( 7, triangles, { style: 'v', numbers: 2 } ) } ),
		full: triangles => ( { data: big( 7, triangles, { style: 'vtn', numbers: 2 } ) } )

	}

};
