// Mutation check for the render seam S7 (shadow continuation draws, src/wasm/shadow.js): each mutant removes one
// thing the continuation must check or do, and the differential run of the S7 scenes (run.mjs --only shadowruns,
// shadowvsm; GL stream against pristine r187) must come out DIFFERENT. shadow.js is patched in place and restored in
// `finally`. Exit 0 when the scenes are IDENTICAL unmutated and every mutant is killed.
//   node 3rs/test/render/submit/mutants-s7.mjs        env: PORT (default 8566), STOCK_TREE (as run.mjs)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const tree = path.resolve( here, '../../../..' );
const file = path.join( tree, 'src/wasm/shadow.js' );
const MUTANTS = [
	[ 'no version check (alphaTest bump)', 'dm.side === rSide && dm.version === rVer && dm.wireframe', 'dm.side === rSide && dm.wireframe' ],
	[ 'no side check', 'dm === rDm && dm.side === rSide && dm.version', 'dm === rDm && dm.version' ],
	[ 'no wireframe check on a material switch', 'dm.version === rVer && dm.wireframe === false ) { go = true;', 'dm.version === rVer ) { go = true;' ],
	[ 'no front-face flip', 'if ( cw !== rCw ) {', 'if ( false ) {' ],
	[ 'no setup on a geometry change', 'if ( geometry !== rGeo ) {', 'if ( false ) {' ],
	[ 'upload without arraysEqual', 'if ( d === true ) {', 'if ( true ) {' ],
	[ 'no cache flush', 'for ( let j = 0; j < 16; j ++ ) c[ j ] = F[ prevB + j ];', '' ],
	[ 'customDepthMaterial ignored', 'if ( run === true && ( lf & FL_SFAST ) !== 0 && object.customDepthMaterial === undefined ) {', 'if ( run === true && ( lf & FL_SFAST ) !== 0 ) {' ],
	[ 'FL_SFAST ignored', 'if ( run === true && ( lf & FL_SFAST ) !== 0 && object.customDepthMaterial === undefined ) {', 'if ( run === true && object.customDepthMaterial === undefined ) {' ],
	[ 'whole draw range', 'const ds = F[ b + 16 ], dc = F[ b + 17 ];', 'const ds = 0, dc = geometry.index !== null ? geometry.index.count : geometry.attributes.position.count;' ],
	[ 'no renderer.info', 'info.calls ++;', '' ],
	[ 'invisible material drawn', 'if ( material.visible !== true ) continue;', '' ],
	[ 'run survives an upload callback in objects.update', 'if ( epoch !== mvEpoch ) run = false;', '' ],
	[ 'point lights continue (distance material: modelMatrix)', 'ok: mv !== undefined && map.normalMatrix === undefined && map.modelMatrix === undefined && map.receiveShadow === undefined,', 'ok: mv !== undefined,',
		'light.isPointLight !== true && renderer.localClippingEnabled', 'renderer.localClippingEnabled' ]
];

const scenes = () => spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--only', 'shadowruns:3000,shadowvsm:1500' ],
	{ env: { ...process.env, PORT: process.env.PORT || '8566' }, encoding: 'utf8' } );
const why = r => ( r.stdout + r.stderr ).split( '\n' ).filter( s => /DIFFERENT|Error/.test( s ) ).map( s => s.slice( 0, 40 ) ).slice( 0, 2 ).join( ' / ' );
const killed = r => /DIFFERENT|Error/.test( r.stdout + r.stderr ) || r.status !== 0;

const orig = fs.readFileSync( file, 'utf8' );
let ok = true;
try {

	const r0 = scenes();
	const pass0 = /ALL IDENTICAL/.test( r0.stdout ) && r0.status === 0;
	console.log( `unmutated: ${ pass0 ? 'IDENTICAL' : 'FAIL ' + why( r0 ) }` );
	ok = pass0;
	for ( const [ name, ...pairs ] of MUTANTS ) {

		let m = orig, there = true;
		for ( let j = 0; j < pairs.length; j += 2 ) { if ( m.split( pairs[ j ] ).length !== 2 ) there = false; else m = m.replace( pairs[ j ], pairs[ j + 1 ] ); }
		if ( there === false ) { console.log( `${ name }: the text to mutate is not there once` ); ok = false; continue; }
		fs.writeFileSync( file, m );
		const r = scenes();
		fs.writeFileSync( file, orig );
		console.log( `${ name }: ${ killed( r ) ? 'killed (' + why( r ) + ')' : 'SURVIVED' }` );
		if ( ! killed( r ) ) ok = false;

	}

} finally {

	fs.writeFileSync( file, orig );

}

console.log( ok ? 'MUTANTS OK' : 'MUTANTS FAILED' );
process.exit( ok ? 0 : 1 );
