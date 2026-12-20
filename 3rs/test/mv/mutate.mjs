// Is the differential test sensitive? Each mutation breaks one thing in a copy of the built bundle;
// the named scene must then come out DIFFERENT.   node 3rs/test/mv/mutate.mjs
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const here = fileURLToPath( new URL( '.', import.meta.url ) );
const src = path.resolve( here, '../../bench/.out/mv' ), dst = path.resolve( here, '../../bench/.out/mutant' );
fs.mkdirSync( dst, { recursive: true } );
const core = fs.readFileSync( path.join( src, 'three.core.js' ), 'utf8' ), mod = fs.readFileSync( path.join( src, 'three.module.js' ), 'utf8' );

const M = [
	[ 'matrices published into the objects as soon as the run is computed (early)', 'userread:1000', 'core', 'mvStats.runs ++;\n\tnext = OUT;\n\tmvComputed = true;',
		'mvStats.runs ++; for ( let k = i, q = 0; k < j; k ++ ) { const o = list[ k ].object; if ( o.layers.test( layers ) === false ) continue; for ( let e = 0; e < 16; e ++ ) o.modelViewMatrix.elements[ e ] = F64[ OUT + q * 25 + e ]; q ++; }\n\tnext = OUT;\n\tmvComputed = true;' ],
	[ 'texture.onUpdate not treated as user code', 'usercode:2000', 'module', /mvUserCode\(\); \/\/ 3rs organ\/mv: user code inside a draw\n(\s*texture\.onUpdate\( texture \);)/g, '$1' ],
	[ 'onBeforeCompile / customProgramCacheKey not treated as user code', 'usercode:2000', 'core', 'if ( material.onBeforeCompile !== MBC || material.customProgramCacheKey !== MCK ) mvUserCode();', '' ],
	[ 'no new run after in-draw user code', 'usercode:2000', 'module', '( computed === true && epoch !== mvEpoch )', 'false' ],
	[ 'hooked objects treated as plain', 'hooks:5000', 'core', 'object.onBeforeRender !== OBR || object.onAfterRender !== OAR || ', '' ],
	[ 'material.onBeforeRender ignored', 'hooks:5000', 'core', 'material.onBeforeRender !== MBR || ', '' ],
	[ 'layer test skipped in the run', 'multicam:4000', 'core', 'if ( object.layers.test( layers ) === false ) continue; // stock leaves', '//' ],
	[ 'objects without a slot (born with the matrix organ off) treated as slab-backed', 'mixed:3000', 'core', ' || object[ kForeign ] !== false ) break;', ' ) break;' ],
	[ 'handed-out world matrix, written by user code, read from the slab', 'exposed:2000', 'core', 'if ( ( U8[ object[ kF ] + 1 ] & HANDED_WORLD ) === 0 ) return true;', 'return true;' ],
	[ 'shadow pass also writes the normal matrix', 'shadows:3000', 'module', 'if ( batched === true ) mvPublishShadow( object );', 'if ( batched === true ) mvPublish( object );' ],
	[ 'shadow hooks treated as plain', 'shadows:3000', 'core', 'return object.onBeforeShadow === OBS && object.onAfterShadow === OAS && ', 'return ' ],
	[ 'shadow: after in-draw user code, keep the visibility decisions made ahead (recompute matrices only)', 'shadowuser:2000', 'module',
		'for ( let j = k + 1; j < count; j ++ ) _queue[ j ] = null;\n\t\t\t\t_resume = object;\n\t\t\t\treturn;',
		'for ( let j = k + 1; j < count; j ++ ) _queue[ j ].modelViewMatrix.multiplyMatrices( shadowCamera.matrixWorldInverse, _queue[ j ].matrixWorld );' ],
	[ 'shadow: in-draw user code not noticed', 'shadowuser:2000', 'module', 'if ( epoch !== mvEpoch ) {\n\n\t\t\t\t// user code ran', 'if ( false ) {\n\n\t\t\t\t// user code ran' ],
	[ 'upload callbacks not treated as user code', 'shadowuser:2000', 'core', 'if ( f !== AUC && f !== IUC ) mvUserCode();', '' ],
	[ 'one element of one matrix per run off by one ulp', 'flat:1000', 'core', 'ex.mv_update( bLIST, count, 1 | flagF32 );', 'ex.mv_update( bLIST, count, 1 | flagF32 ); F64[ OUT + 12 ] *= 1 + 2 ** -52;' ],
	[ 'override material ignored in the run', 'multicam:4000', 'core', 'if ( material.allowOverride === true && overrideMaterial !== null ) material = overrideMaterial;\n\n\t\tif ( object.onBeforeRender', 'if ( object.onBeforeRender' ]
];

let bad = 0;
for ( const [ what, scene, file, from, to ] of M ) {

	const text = file === 'core' ? core : mod;
	if ( text.replace( from, to ) === text || ( typeof from === 'string' && text.split( from ).length !== 2 ) ) { console.log( 'MUTATION DID NOT APPLY: ' + what ); bad ++; continue; }
	fs.writeFileSync( path.join( dst, 'three.core.js' ), file === 'core' ? core.replace( from, to ) : core );
	fs.writeFileSync( path.join( dst, 'three.module.js' ), file === 'module' ? mod.replace( from, to ) : mod );
	let out = '';
	try { out = execFileSync( 'node', [ path.join( here, 'run.mjs' ), '--only', scene ], { env: { ...process.env, MV_BUILD: dst }, encoding: 'utf8', stdio: [ 'ignore', 'pipe', 'pipe' ] } ); } catch ( e ) { out = String( e.stdout ) + String( e.stderr ); }
	const caught = /DIFFERENT/.test( out ) && ! /ALL IDENTICAL/.test( out ) && ! /PAGEERROR|TypeError/.test( out ); // a crashed mutant proves nothing
	if ( ! caught ) bad ++;
	console.log( ( caught ? 'caught   ' : 'MISSED   ' ) + what + '  (' + scene + ')' );

}

fs.rmSync( dst, { recursive: true } );
process.exit( bad ? 1 : 0 );
