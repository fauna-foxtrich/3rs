// Removes the patched-method checks of organ geom one at a time; scenarios/geom-patched.js must notice each.
// usage: node 3rs/geom-test/mutants-patched.mjs     works on a copy in the temp folder; no build needed
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const top = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../..' ), dir = fs.mkdtempSync( os.tmpdir() + '/3rs-mut-' );
for ( const p of [ 'package.json', 'src', '3rs/diff', 'examples/jsm/utils', 'examples/jsm/wasm' ] ) fs.cpSync( path.join( top, p ), path.join( dir, p ), { recursive: true } );
const run = () => spawnSync( process.execPath, [ dir + '/3rs/diff/node-run.mjs', 'geom-patched.js', '1' ], { env: { ...process.env, CFG: '{"alwaysWasm":true}' } } ).status === 0;
const M = [];
const file = f => ( { f: path.join( dir, f ), text: fs.readFileSync( path.join( dir, f ), 'utf8' ) } );
const geom = file( 'src/wasm/geom.js' ), getters = file( 'src/wasm/getters.js' ), geometry = file( 'src/core/BufferGeometry.js' ), box = file( 'src/geometries/BoxGeometry.js' );
const every = ( t, from, to, re ) => { // each comparison between two marks, one at a time, by position

	const a = t.text.indexOf( from ), b = t.text.indexOf( to, a );
	for ( const m of t.text.slice( a, b ).matchAll( re ) ) { const at = a + m.index, neutral = /!==|=== false/.test( m[ 0 ] ) ? 'false' : 'true'; M.push( [ t, `${t.text.slice( 0, at ).split( '\n' ).length}: ${m[ 0 ]}`, t.text.slice( 0, at ) + neutral + t.text.slice( at + m[ 0 ].length ) ] ); }

};

every( geom, 'function normalizeStock()', '// ---- bounds ----', /(?:normalizeStock\(\)(?= &&)|[\w.]+ [!=]== (?:s|S|b|own)\.[\w.]+)(?! \?)/g );
every( geom, '// ---- bounds ----', '// ---- addons and tests', /(?:pointsStock|stockBox|boxStock|centreStock|normalsStock|tangentsStock|sphereStock|applyStock|stockReads)\([^)]*\) === false|(?:geometry|result|Math)\.\w+ !== (?:own\.geometry|S)\.\w+/g );
every( getters, 'export function stockBox', '/** Whether getX', /[\w.]+ === (?:b\.\w+|min|max)/g );
every( geometry, 'function boxStock()', 'export { BufferGeometry }', /p\.\w+ === s\.\w+/g );
every( geometry, 'the kernel also runs normalizeNormals()', 'if ( geomOn()', /this\.normalizeNormals === _own\.normalizeNormals/g );
if ( run() === false ) { console.log( 'the tree itself does not pass' ); process.exit( 2 ); }
let caught = 0;
for ( const [ t, name, text ] of M ) { fs.writeFileSync( t.f, text ); const ok = run() === false; fs.writeFileSync( t.f, t.text ); caught += ok; if ( ! ok ) console.log( 'MISSED', path.basename( t.f ), name ); }
{ // the groups of a box before its index, as in stock
	const i = box.text.indexOf( '			// the groups buildPlane()' ), j = box.text.indexOf( '			this.setIndex( new (' ), k = box.text.indexOf( '			return;', j ), t = box.text;
	fs.writeFileSync( box.f, t.slice( 0, i ) + t.slice( j, k ) + t.slice( i, j ) + t.slice( k ) ); const ok = run() === false; fs.writeFileSync( box.f, t ); caught += ok; if ( ! ok ) console.log( 'MISSED groups after the index' );
}
fs.rmSync( dir, { recursive: true } );
console.log( `${caught} of ${M.length + 1} caught` );
