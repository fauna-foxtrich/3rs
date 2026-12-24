// Has run.mjs teeth? Each mutant is this tree with one thing broken in the quiet reads or in the memos beside them; some case must notice.
//   node 3rs/test/webgpu-reads/mutants.mjs       Exit 1 if one survives.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) ), root = path.resolve( here, '../../..' );
const S = 'src/wasm/slab.js', C = 'src/renderers/common/', B = 'src/renderers/webgpu/WebGPUBackend.js', O = 'src/materials/nodes/manager/NodeMaterialObserver.js';
const mutants = [
	[ 'liveWorld never looks again', S, 'if ( h.mw === m && ( U8[ h.f + 1 ] & X_W ) === 0 ) {', 'if ( false ) {' ],
	[ 'a proxy\'s own answer is not handed out', S, 'void o.matrixWorld;', '' ],
	[ 'a held matrix has a stamp', S, 'h !== undefined && h.mw === m && ( U8[ h.f + 1 ] & X_W ) === 0 ? h.wv : - 1', 'h !== undefined ? h.wv : - 1' ],
	[ 'a foreign matrix has a stamp', S, 'h !== undefined && h.mw === m && ( U8', 'h !== undefined && ( U8' ],
	[ 'the quiet read does not refresh', S, 'READING = null; return worldOfDraw( o );', 'READING = null; return o[ kMatrixWorld ];' ],
	[ 'the read goes past the public name', S, 'const m = o.matrixWorld; // if', 'const m = o[ kSlot ] !== undefined ? worldOfDraw( o ) : o.matrixWorld; // if' ],
	[ 'every read stays quiet', S, 'export function readQuietly( o ) { READING = null;', 'export function readQuietly( o ) {', 'READING = null;\n\treturn m;', 'return m;' ],
	[ 'reads hand the matrix out', S, 'READING = o;', '' ],
	[ 'NaN is taken for unchanged', O, 'renderObjectData.worldStamp = - 1;', 'renderObjectData.worldStamp = stamp;' ],
	[ 'the front face is not computed again', B, 'if ( stamp !== - 1 && stamp === data.worldStamp )', 'if ( data.worldStamp !== undefined )' ],
	[ 'the environment key is kept for good', C + 'RenderObject.js', 'data.callId === this.renderer.info.calls', 'true' ],
	[ 'the key forgets receiveShadow', C + 'RenderObject.js', 'v[ 2 ] !== receiveShadow', 'false' ],
	[ 'the key forgets the context version', C + 'RenderObject.js', 'v[ 4 ] !== version', 'false' ],
	[ 'the group memo ignores the version', C + 'nodes/NodeManager.js', 'groupData.version !== groupNode.version', 'groupData.version === undefined' ],
	[ 'a range is never pushed again', C + 'UniformsGroup.js', 'this._cycle ++;', '' ],
	[ 'the uniform keeps one element less', C + 'UniformsGroup.js', 'l = e.length; i < l; i ++ ) b[', 'l = e.length - 2; i < l; i ++ ) b[' ],
	[ 'the guess forgets the material', C + 'RenderObjects.js', 'renderObject.material !== material', 'false' ],
	[ 'the guess forgets the render context', C + 'RenderObjects.js', 'renderObject.context !== renderContext', 'false' ],
	[ 'the guess forgets the source material', C + 'RenderObjects.js', 'renderObject._sourceMaterial !== sourceMaterial', 'false' ],
	[ 'the guess forgets the pass', C + 'RenderObjects.js', 'renderObject._chainMap !== chainMap', 'false' ],
	[ 'a disposed render object is still found', C + 'RenderObjects.js', 'this._forget( renderObject );', '' ],
	[ 'a material value is not kept', O, 'values[ i ] = mtlValue;\n\n				changed', 'changed' ],
];

const tmp = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-webgpu-mutants-' ) );
let alive = 0;
fs.cpSync( path.join( root, 'src' ), path.join( tmp, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( root, 'package.json' ), path.join( tmp, 'package.json' ) );
const play = () => { const r = spawnSync( process.execPath, [ path.join( here, 'run.mjs' ), '--tree', tmp ], { encoding: 'utf8' } ); return { ...r, ran: /^[1-9]\d* cases, \d+ bad/m.test( r.stdout ) }; };
{ // the unchanged copy first: where it does not pass every mutant would look killed

	const r = play();
	console.log( `unchanged: ${r.status === 0 && r.ran ? 'passes' : 'FAILS, no mutant was tried: ' + ( r.stdout.slice( - 300 ) + r.stderr.slice( 0, 300 ) )}` );
	if ( r.status !== 0 || ! r.ran ) { fs.rmSync( tmp, { recursive: true } ); process.exit( 2 ); }

}

for ( const [ name, file, ...edits ] of mutants ) {

	const at = path.join( tmp, file ), was = fs.readFileSync( at, 'utf8' ); let now = was;
	for ( let i = 0; i < edits.length; i += 2 ) { if ( ! now.includes( edits[ i ] ) ) now = null; if ( now === null ) break; now = now.replace( edits[ i ], () => edits[ i + 1 ] ); }
	if ( now === null ) { alive ++; console.log( 'NO SUCH TEXT', name ); continue; }
	fs.writeFileSync( at, now );
	const r = play(); fs.writeFileSync( at, was );
	const by = [ ...r.stdout.matchAll( /^(\w+) (?:DIFFERENT|matrices)/gm ) ].map( m => m[ 1 ] );
	if ( r.status === 0 || ! r.ran ) alive ++; // a run that does not reach its last line says nothing
	console.log( ! r.ran ? 'NO RESULT' : r.status === 0 ? 'ALIVE ' : 'killed', name, '|', by.length ? by.slice( 0, 6 ).join( ' ' ) + ( by.length > 6 ? ` and ${by.length - 6} more` : '' ) : r.status === 0 ? '' : r.stderr.slice( 0, 200 ) );

}

fs.rmSync( tmp, { recursive: true } );
console.log( `${mutants.length - alive} of ${mutants.length} killed` );
process.exit( alive ? 1 : 0 );
