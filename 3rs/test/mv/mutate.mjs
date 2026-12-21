// Is the differential test sensitive? Each mutation breaks one thing in a copy of the built bundle;
// the named scene must then come out DIFFERENT.   node 3rs/test/mv/mutate.mjs [--only <part of a name>]
// (S4: the column / scratch (ALT) paths that no browser scene reaches are checked by 3rs/test/render/mirrors.mjs)
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const src = path.resolve( here, '../../bench/.out/mv' ), dst = path.resolve( here, '../../bench/.out/mutant' );
fs.mkdirSync( dst, { recursive: true } );
const core = fs.readFileSync( path.join( src, 'three.core.js' ), 'utf8' ), mod = fs.readFileSync( path.join( src, 'three.module.js' ), 'utf8' );

// NOSUB: run the scene with the submit organ off on the organ-on page (render/s5 takes the main-pass lists of these
// scenes, so organ/mv's own run code is reached only for lists it declines; cov-submit)
const NOSUB = [ '--on-off', 'submit' ];

const M = [
	[ 'matrices published (column bits set, held matrices filled) as soon as the run is computed (early)', 'userread:1000', 'core', 'next = 0;\n\tmvComputed = true;',
		'next = 0; for ( let q = i; q < j; q ++ ) if ( list[ q ].object.layers.test( layers ) ) publishColumn( list[ q ].object, true );\n\tmvComputed = true;', NOSUB ],
	[ 'S4: the uniform upload ignores a column the kernel published (uploads the stale Matrix4)', 'flat:1000', 'core', /(function mvSync\( o, nm \) \{[\s\S]*?)if \( \( s & \( nm === false \? S_CMV : S_CMV \| S_CNM \) \) !== 0 \) syncSlow/, '$1if ( false ) syncSlow', NOSUB ],
	// (S4: a held matrix that publication marks instead of filling is only visible to code between publication and the
	// upload, which no scene has; mirrors.mjs checks it)
	[ 'texture.onUpdate not treated as user code', 'usercode:2000', 'core', 'if ( texture.onUpdate ) userCode();', '' ],
	[ 'onBeforeCompile / customProgramCacheKey not treated as user code', 'usercode:2000', 'core', /(function hookProgram\( material \) \{\n\n\t)if [^\n]*userCode\(\);/, '$1' ],
	[ 'no new run after in-draw user code', 'usercode:2000', 'module', '( computed === true && epoch !== userEpoch )', 'false', NOSUB ],
	[ 'hooked objects treated as plain', 'hooks:5000', 'core', 'object.onBeforeRender !== OBR || object.onAfterRender !== OAR || ', '' ],
	[ 'material.onBeforeRender ignored', 'hooks:5000', 'core', 'material.onBeforeRender !== MBR || ', '' ],
	// (S4: 'layer test skipped in the run' is no longer a fault: publication reads each object's own column, so an extra
	// item in the kernel's list costs work but changes nothing; it was caught before S4 by the shifted scratch positions)
	[ 'objects without a slot (born with the matrix organ off) treated as slab-backed', 'mixed:3000', 'core', ' || object[ kForeign ] !== false ) break;', ' ) break;' ],
	[ 'handed-out world matrix, written by user code, read from the slab', 'exposed:2000', 'core', 'if ( ( U8[ object[ kF ] + 1 ] & HANDED_WORLD ) === 0 ) return true;', 'return true;' ],
	[ 'shadow pass also writes the normal matrix', 'shadows:3000', 'module', 'if ( batched === true ) mvPublishShadow( object );', 'if ( batched === true ) mvPublish( object );' ],
	[ 'shadow hooks treated as plain', 'shadows:3000', 'core', 'return object.onBeforeShadow === OBS && object.onAfterShadow === OAS && ', 'return ' ],
	[ 'shadow: after in-draw user code, keep the visibility decisions made ahead (recompute matrices only)', 'shadowuser:2000', 'module',
		'for ( let j = k + 1; j < count; j ++ ) _queue[ j ] = null;\n\t\t\t\t_resume = object;\n\t\t\t\treturn;',
		'for ( let j = k + 1; j < count; j ++ ) _queue[ j ].modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, _queue[ j ].matrixWorld );' ],
	[ 'shadow: in-draw user code not noticed', 'shadowuser:2000', 'module', /if \( epoch !== userEpoch \) \{\n\n\t\t\t\t\/\/ user code ran/, 'if ( false ) {\n\n\t\t\t\t// user code ran' ],
	[ 'upload callbacks not treated as user code', 'shadowuser:2000', 'core', /(function hookUpload\( attribute \) \{\n\n\tconst f = attribute\.onUploadCallback;\n\t)if [^\n]*userCode\(\);/, '$1' ],
	[ 'one element of one matrix per run off by one ulp', 'flat:1000', 'core', /(const exposed = ex\$?\d*\.mv_update\( bLIST, count, 1 \| flagF32 \);)/, '$1 { const L = slab.U32[ LIST ], q = ( L & ALT ) !== 0 ? OUT : MVCOL.at( L ); slab.F64[ q + 12 ] *= 1 + 2 ** -52; }' ],
	[ 'S4: the shadow walk publishes every caster before its first draw (early)', 'shadowuser:2000', 'core', /(const OSLOT = t\.OSLOT, OPOS = t\.OPOS, LF = t\.LF, mvAt = t\[ kMV(\$?\d*) \]\.b >>> 3;)/,
		'$1 for ( let r2 = 0; r2 < n; r2 ++ ) { const l2 = U8[ LF + r2 ]; if ( ( l2 & 16 ) === 0 ) mvPublishShadowAt( objs[ U32[ OPOS + r2 ] ], mvAt + r2 * 16 ); }' ],
	[ 'S4: the shadow walk does not publish (the Matrix4 keeps the main-pass value)', 'shadows:3000', 'core', /mvPublishShadowAt\( object, mvAt \+ r \* 16 \);/, '' ],
	// the recorder hashes the slice a ( data, srcOffset, srcLength ) upload selects: a submit FAST draw uploading the
	// wrong slice of wasm memory must come out DIFFERENT (needs the submit organ, render/s5)
	[ 'submit: FAST draw uploads the model-view matrix from the wrong slice', 'flat:1000', 'module', 'gl.uniformMatrix4fv( ctx.mv, false, F32, pay, 16 )', 'gl.uniformMatrix4fv( ctx.mv, false, F32, pay + 1, 16 )' ],
	[ 'override material ignored in the run', 'multicam:4000', 'core', 'if ( material.allowOverride === true && overrideMaterial !== null ) material = overrideMaterial;\n\n\t\tif ( object.onBeforeRender', 'if ( object.onBeforeRender' ]
];

let bad = 0;
const only = process.argv.includes( '--only' ) ? process.argv[ process.argv.indexOf( '--only' ) + 1 ] : null; // a substring of the mutation's name
for ( const [ what, scene, file, from, to, extra = [] ] of M ) {

	if ( only !== null && ! what.includes( only ) ) continue;

	const text = file === 'core' ? core : mod;
	if ( text.replace( from, to ) === text || ( typeof from === 'string' && text.split( from ).length !== 2 ) ) { console.log( 'MUTATION DID NOT APPLY: ' + what ); bad ++; continue; }
	fs.writeFileSync( path.join( dst, 'three.core.js' ), file === 'core' ? core.replace( from, to ) : core );
	fs.writeFileSync( path.join( dst, 'three.module.js' ), file === 'module' ? mod.replace( from, to ) : mod );
	let out = '';
	try { out = execFileSync( 'node', [ path.join( here, 'run.mjs' ), '--only', scene, ...extra ], { env: { ...process.env, MV_BUILD: dst }, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'pipe' ] } ); } catch ( e ) { out = String( e.stdout ) + String( e.stderr ); }
	const caught = /DIFFERENT/.test( out ) && ! /ALL IDENTICAL/.test( out ) && ! /PAGEERROR|TypeError/.test( out ); // a crashed mutant proves nothing
	if ( ! caught ) bad ++;
	console.log( ( caught ? 'caught   ' : 'MISSED   ' ) + what + '  (' + scene + ')' );

}

fs.rmSync( dst, { recursive: true } );
process.exit( bad ? 1 : 0 );
