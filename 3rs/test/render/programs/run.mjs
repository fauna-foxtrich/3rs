// The memo of a material's programs (src/wasm/programs.js) against pristine stock three: glass of every material class, and every input of its
// program changed, alone and at random; compared are the GL calls, the program of each draw, versions, hook counts and the program list. No browser.
//   node 3rs/test/render/programs/run.mjs [--tree DIR] [--seeds 1-400] [--mutants [--only TEXT] [--jobs 2]]
// It also holds the list of what goes into three's key: if a new three.js puts more in, that is said here first.
// --mutants: leaves each input out of find() in turn, one at a time ( a copy of src in the temp directory ); each must be noticed. Exit 1 on any difference.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pristine } from '../../../stock.mjs';

const here = import.meta.dirname, args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const tree = path.resolve( opt( 'tree', path.join( here, '../../../..' ) ) ), stock = pristine(), [ A, B ] = opt( 'seeds', '1-400' ).split( '-' );
const FLAG = typeof Float16Array === 'undefined' && /^v2[23]\./.test( process.version ) ? [ '--js-float16array' ] : [];
const play = ( dir, ...a ) => new Promise( done => { const p = spawn( process.execPath, [ ...FLAG, path.join( here, 'play.mjs' ), dir, ...a ], { stdio: [ 'ignore', 'pipe', 'pipe' ] } ); let s = '', e = ''; p.stdout.on( 'data', d => { s += d; } ); p.stderr.on( 'data', d => { e += d; } ); p.on( 'close', code => done( { code, e, lines: s.trimEnd().split( '\n' ) } ) ); } );

function compare( a, b ) { // what differs, and how often the memo was used

	const last = b.lines.at( - 1 ), memo = last.startsWith( 'MEMO ' ) ? JSON.parse( last.slice( 5 ) ) : {};
	const diff = []; for ( let i = 0; i < Math.max( a.lines.length, b.lines.length ) - 1; i ++ ) if ( a.lines[ i ] !== b.lines[ i ] ) diff.push( String( b.lines[ i ] ).split( ' | ' ).slice( 0, 2 ).join( ' | ' ) );
	return { diff, memo, ran: a.code === 0 && b.code === 0 && a.lines.length > 1, why: a.e + b.e };

}

// ---- three's own text: what find() was written from
const TEXT = 'd315267c2065f684';
const three = fs.readFileSync( path.join( tree, 'src/renderers/webgl/WebGLPrograms.js' ), 'utf8' ), from = three.indexOf( '\tfunction getChannel(' ), to = three.indexOf( '\tfunction getUniforms(' );
const text = createHash( 'sha256' ).update( three.slice( from, to ) ).digest( 'hex' ).slice( 0, 16 );
let bad = 0;
const say = ( ok, l ) => { if ( ! ok ) bad ++; console.log( ( ok ? 'PASS ' : 'FAIL ' ) + l ); };
say( text === TEXT, text === TEXT ? 'getParameters and getProgramCacheKey are those find() was written from' : `getParameters or getProgramCacheKey changed: read what is new, put it into find() ( src/wasm/programs.js ), then ${text} here` );

// ( the classes that have most to change first: a mutant stops at the first play that notices it )
const PLAYS = [ ...[ 'MeshPhysicalMaterial', 'MeshPhongMaterial', 'ShaderMaterial', 'RawShaderMaterial', 'PointsMaterial', 'MeshMatcapMaterial', 'MeshToonMaterial', 'MeshLambertMaterial', 'MeshStandardMaterial', 'MeshBasicMaterial', 'MeshNormalMaterial', 'MeshDepthMaterial', 'LineBasicMaterial', 'SpriteMaterial', 'ShadowMaterial' ].map( c => [ 'each', c ] ), [ 'getter' ], [ 'mix', A, B ] ], ref = [];
for ( const p of PLAYS ) {

	const [ a, b ] = await Promise.all( [ play( stock, ...p ), play( tree, ...p ) ] ), c = compare( a, b );
	ref.push( a );
	say( c.ran && c.diff.length === 0 && c.memo.cull > 0 && c.memo.shadow > 0 && ( c.memo.hits > 500 || p[ 0 ] === 'getter' && ! a.lines.join().includes( 'false' ) ), `${p.join( ' ' )}: ${a.lines.length - 1} cases, ${c.diff.length} differ; memo ${JSON.stringify( c.memo )}${c.ran ? '' : ' NO RESULT ' + c.why.slice( 0, 400 )}` );
	for ( const d of c.diff.slice( 0, 12 ) ) console.log( '  ' + d );

}

if ( args.includes( '--mutants' ) && bad === 0 ) {

	const src = fs.readFileSync( path.join( tree, 'src/wasm/programs.js' ), 'utf8' ), a = src.indexOf( 'function find(' ), z = src.indexOf( '/** After a miss' ), M = [];
	const mutant = ( name, i, len, by ) => M.push( [ `line ${src.slice( 0, i ).split( '\n' ).length}: ${name}`, src.slice( 0, i ) + by + src.slice( i + len ) ] );
	for ( const m of src.matchAll( /\bput\( (.*?) \);/g ) ) if ( m.index > a && m.index < z && m[ 1 ] !== 'm.isRawShaderMaterial === true' ) mutant( 'without ' + m[ 0 ], m.index, m[ 0 ].length, 'put( 0 );' ); // ( a material's class marks stay what they are: no play edits them )
	// ( not the bit of a texture of which something is written down with it: how many numbers there are tells the same )
	for ( const m of src.matchAll( /\b(maps|bits|kind) \|= (\d+)\b(?!;\s*(?:const mipmaps.*\s*)?put\()/g ) ) if ( m.index > a && m.index < z ) mutant( src.slice( src.lastIndexOf( '\n', m.index ) + 1, m.index + m[ 0 ].length ).trim().slice( - 90 ) + ' -> 0', m.index, m[ 0 ].length, m[ 1 ] + ' |= 0' );
	for ( const m of src.matchAll( /( \| \(.*?)\? (\d+) : 0 \)/g ) ) if ( m.index > a && m.index < z ) { const i = m.index + m[ 0 ].lastIndexOf( '? ' + m[ 2 ] ); mutant( m[ 0 ].slice( - 70 ) + ' -> 0', i, 2 + m[ 2 ].length, '? 0' ); }
	for ( const c of [ 'm.customProgramCacheKey !== stockCacheKey() || ', 'compile.toString !== toString || ', 'm.precision !== null || ' ] ) mutant( 'without ' + c, src.indexOf( c, a ), c.length, '' );
	for ( const [ c, by ] of [ [ 'plain = false;', 'plain = true;' ], [ 'memo.maps !== maps || ', '' ], [ 'memo.bits !== bits || ', '' ], [ 'v.length !== at', 'false' ], [ 'owner.key = null;', '' ], [ 'if ( turn !== turns ) { memo.key = null; programStats', 'if ( false ) { memo.key = null; programStats' ], [ 'if ( turn !== turns ) { memo.key = null; return', 'if ( false ) { memo.key = null; return' ], [ 'channels.size > 0 || ', '' ], [ 'if ( same === false ) memo.key = null;', '' ] ] ) mutant( `${c} -> ${by}`, src.indexOf( c ), c.length, by );
	// ( two that change nothing: depthPacking is written down as a number too, and what a target changes is as well: its bit only keeps two memos apart )
	for ( const t of [ 'if ( m.depthPacking >= 0 )', '( target === null ? 4' ] ) { const i = M.findIndex( m => m[ 0 ].includes( t ) ); if ( i < 0 ) throw new Error( 'no mutant ' + t ); M.splice( i, 1 ); }
	const only = opt( 'only' ); if ( only ) M.splice( 0, M.length, ...M.filter( m => m[ 0 ].includes( only ) ) );
	let alive = 0, next = 0;
	const worker = async () => {

		const dir = fs.mkdtempSync( path.join( os.tmpdir(), '3rs-programs-' ) );
		try {

			fs.cpSync( path.join( tree, 'src' ), path.join( dir, 'src' ), { recursive: true } ); fs.copyFileSync( path.join( tree, 'package.json' ), path.join( dir, 'package.json' ) );
			const healthy = compare( ref[ 0 ], await play( dir, ...PLAYS[ 0 ] ) );
			if ( ! healthy.ran || healthy.diff.length ) throw new Error( 'the unchanged copy fails: no mutant was tried' );
			while ( next < M.length ) {

				const [ name, text ] = M[ next ++ ];
				fs.writeFileSync( path.join( dir, 'src/wasm/programs.js' ), text );
				let c;
				for ( let i = 0; i < PLAYS.length; i ++ ) { c = compare( ref[ i ], await play( dir, ...PLAYS[ i ] ) ); if ( ! c.ran || c.diff.length ) break; }
				const state = ! c.ran ? 'NO RESULT ' + c.why.slice( 0, 200 ) : c.diff.length ? 'killed' : 'SURVIVED';
				if ( state !== 'killed' ) alive ++;
				console.log( `${state.padEnd( 9 )} ${name}${c.ran && c.diff.length ? `  ( ${c.diff.length}: ${c.diff[ 0 ]} )` : ''}` );

			}

		} finally { fs.rmSync( dir, { recursive: true } ); }

	};
	await Promise.all( Array.from( { length: + opt( 'jobs', 1 ) }, worker ) );
	say( alive === 0, `${M.length} mutants, ${alive} not killed` );

}
process.exit( bad === 0 ? 0 : 1 );
