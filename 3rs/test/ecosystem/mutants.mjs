// Can these scenes see a fault? Each mutant goes into a copy of src/ and the scenes named beside it must then differ from r187.
//   ECO_LIBS=DIR node 3rs/test/ecosystem/mutants.mjs [part of a name]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const here = fileURLToPath( new URL( '.', import.meta.url ) ), tree = path.resolve( here, '../../..' ), W = 'src/wasm/';
const MUTANTS = [ // what is broken, file, from, to, scenes; for one these libraries do not show, the test that does
	[ 'a class that answers `material` itself is drawn from the slot (troika)', W + 'cull.js', '( ok & 4 ) !== 0 && o[ kGeometry ] !== undefined && o[ kMaterial ] !== undefined &&', 'o[ kGeometry ] !== undefined &&', 'troika,drei-bvh-text' ],
	[ 'direct edits of a children array are not seen (R3F splices into it)', W + 'slab.js', 'if ( sameKids( arr[ j ], snap[ j ] ) === false )', 'if ( false )', 'r3f,threlte,tres,drei-instances,camera-controls', '3rs/test/children/run.mjs (children splice)' ],
	[ 'matrix or matrixWorld replaced after the order was built', W + 'slab.js', 'h.t.lm = o[ kMatrix ];\n\to[ kForeign ] = true;\n\ttreeChanged( o );', 'h.t.lm = o[ kMatrix ];\n\to[ kForeign ] = true;', 'drei-gizmos,drei-instances,stdlib-controls,vrm,bvh', '3rs/test/first-touch/run.mjs (case override-replaces-matrix)' ],
	[ 'castShadow turned off after it was on', W + 'shadow.js', 'else MEM_U8[ p + R_SF ] &= ~ SF_CAST;', '', 'r3f,cannon,quarks' ],
	[ 'rotation read after the mixer wrote the quaternion', W + 'anim.js', '\tU8[ e[ kEStale ] ] = 0;\n\te.setFromQuaternion( e[ kEQuat ], undefined, false );', '\tU8[ e[ kEStale ] ] = 0;', 'vrm,stdlib-loaders,drei-gizmos' ],
	[ 'positions or indices written after the first ray', W + 'raycast.js', 'fresh = identical( c );', 'fresh = true;', 'cannon,quarks,meshline', '3rs/test/first-touch/run.mjs (case ray-quiet-write)' ],
	[ 'an action started or stopped between two updates', W + 'anim.js', 'applyDirty = true;', '', 'vrm,stdlib-loaders' ],
	[ 'position replaced after a binding record was made', W + 'bind.js', 'r.p !== a.position || ', '', 'cannon,quarks,meshline' ],
	[ 'a modelViewMatrix three wrote is hidden by an older one', W + 'mv.js', 'if ( ( s & S_CMV ) !== 0 ) MEM_U8[ f + 3 ] = s & ~ S_CMV;\n\treturn o[ kMV ] || newMV( o );', 'return o[ kMV ] || newMV( o );', 'drei-instances,quarks,stdlib-controls,troika' ]
];
let missed = 0;
const play = ( copy, scenes ) => { // the scenes that ran to their end, and those of them that differ from stock

	const r = spawnSync( 'node', [ path.join( here, 'run.mjs' ), ...scenes, '--variants', 'stock,default,forced' ], { env: { ...process.env, ECO_TREE: copy, ECO_OUT: '' }, encoding: 'utf8', maxBuffer: 1 << 28 } );
	const seen = []; let name = '', ran = 0; for ( const l of r.stdout.split( '\n' ) ) { const m = /^([\w-]+): \d+ GL/.exec( l ); if ( m ) { name = m[ 1 ]; ran ++; } if ( / DIFFERS /.test( l ) && ! seen.includes( name ) ) seen.push( name ); }
	return { seen, ran, status: r.status, end: ( r.stdout + r.stderr ).slice( - 400 ) };

};

const chosen = MUTANTS.filter( m => m[ 0 ].includes( process.argv[ 2 ] || '' ) );
for ( const [ what, file, from, to, scenes, elsewhere ] of [ [ '', '', '', '', [ ...new Set( chosen.flatMap( m => m[ 4 ].split( ',' ) ) ) ].join() ], ...chosen ] ) { // the unchanged copy first, in every scene used

	const copy = fs.mkdtempSync( path.join( os.tmpdir(), 'ecom-' ) );
	try {

		fs.cpSync( path.join( tree, 'src' ), path.join( copy, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( tree, 'package.json' ), path.join( copy, 'package.json' ) ); fs.symlinkSync( path.join( tree, 'examples' ), path.join( copy, 'examples' ) );

		if ( file === '' ) {

			const r = play( copy, scenes.split( ',' ) ), ok = r.status === 0 && r.ran >= scenes.split( ',' ).length;
			console.log( ok ? `unchanged: ${ r.ran } scenes, all same` : `unchanged: FAILS, no mutant was tried: ${ r.seen.join( ', ' ) } ${ r.end }` );
			if ( ! ok ) { missed ++; break; }
			continue;

		}

		const f = path.join( copy, file ), src = fs.readFileSync( f, 'utf8' ); if ( ! src.includes( from ) ) { console.log( `NOT APPLIED  ${ what }` ); missed ++; continue; } fs.writeFileSync( f, src.replace( from, () => to ) );
		const { seen, ran, end } = play( copy, scenes.split( ',' ) );
		if ( ran === 0 ) { console.log( `NO RESULT  ${ what }: ${ end }` ); missed ++; continue; }
		console.log( `${ seen.length ? 'CAUGHT' : 'MISSED' }  ${ what }: ${ seen.join( ', ' ) || scenes }${ seen.length || ! elsewhere ? '' : ` (known: seen by ${ elsewhere })` }` ); if ( ! seen.length && ! elsewhere ) missed ++;

	} finally { fs.rmSync( copy, { recursive: true, force: true } ); }

}
process.exit( missed ? 1 : 0 );
