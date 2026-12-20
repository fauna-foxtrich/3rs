// Organ `geom` under the gate: every bulk geometry operation the kernel implements, on seeded random geometries
// (indexed u16 / u32 and not, degenerate triangles, NaN / infinities / signed zeros, groups, morphs, interleaved and
// aliased inputs that must take the stock path), plus the Plane / Box / Sphere generators. One side per call: the
// harness (../lib.js) flips the switch and compares the records bit for bit. Cases and builders are those of the
// organ's own differential, 3rs/geom-test/diff.js, which also runs the 1M and 5M sizes outside the gate.
export const name = 'geom-ops';

import { makeArrays, build, snapshot, operations, caseList, applicable, generatorCases } from '../../geom-test/diff.js';

let BGU = null;

// examples/jsm imports the bare specifier 'three'; the gate's page has no import map, so point it at this tree
async function loadBGU() {

	const three = new URL( '../../../src/Three.js', import.meta.url ).href;
	const src = await ( await fetch( new URL( '../../../examples/jsm/utils/BufferGeometryUtils.js', import.meta.url ) ) ).text();
	const url = URL.createObjectURL( new Blob( [ src.replace( /from 'three';/, `from '${three}';` ) ], { type: 'text/javascript' } ) );
	try { return await import( url ); } finally { URL.revokeObjectURL( url ); }

}

function put( record, label, s ) {

	if ( s === null || s === undefined ) { record( label, String( s ) ); return; }

	const attr = ( l, a ) => {

		if ( a === null ) { record( l, 'null' ); return; }
		record( l, `${a.type} ${a.cls} ${a.itemSize} ${a.count} ${a.normalized}` );
		record( l, a.array );

	};

	attr( label + ' index', s.index );
	for ( const k in s.attributes ) attr( label + ' ' + k, s.attributes[ k ] );
	for ( const k in s.morph ) s.morph[ k ].forEach( ( a, i ) => attr( `${label} morph ${k} ${i}`, a ) );
	record( label + ' groups', s.groups + ' ' + s.relative );
	record( label + ' box', s.box );
	record( label + ' sphere', s.sphere );

}

export async function run( { THREE, record, seed, side } ) {

	if ( BGU === null ) BGU = await loadBGU();

	const organ = THREE.BufferAttribute.prototype[ Symbol.for( '3rs.geom' ) ];
	const before = organ.stats.crossings;
	const ops = operations( THREE, BGU );
	const warn = console.warn, error = console.error;
	let s = ( seed >>> 0 ) % 100000, logged = 0;
	console.warn = console.error = () => { logged ++; };

	try {

		for ( const opName in ops ) {

			const op = ops[ opName ];

			for ( const opts of caseList( [ 3, 1000, 20000 ] ) ) {

				if ( ! applicable( op, opts ) ) continue;
				s ++;
				const g = build( THREE, makeArrays( opts, s ), opts );
				const g2 = op.two ? build( THREE, makeArrays( Object.assign( {}, opts, { n: Math.max( 3, Math.floor( opts.n / 2 ) ), tris: undefined } ), s + 1 ), opts ) : undefined;
				put( record, `${opName} / ${opts.name} ${opts.n}`, snapshot( op.run( g, g2 ) ) );

			}

		}

		for ( const c of generatorCases( false ) ) put( record, `new ${c.cls}( ${JSON.stringify( c.args )} )`, snapshot( new THREE[ c.cls ]( ...c.args ) ) );

	} finally {

		console.warn = warn; console.error = error;

	}

	record( 'console messages', logged );
	if ( side === 'B' && organ.stats.crossings === before ) throw new Error( 'geom-ops: the kernel path never ran' );

}
