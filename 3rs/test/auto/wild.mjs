// The apps of 3rs/test/wild with the twin: pictures at the same moments on stock and with it, how far they differ, which side drew, and why WebGL where it did.
//   WILD=DIR node 3rs/test/auto/wild.mjs APP... [--variants stock,auto] [--here: a Mac, its own Chrome] [--short 900: so many frames]
//   ... --time 3 [--variants stock,off,auto]: no pictures, but what a frame takes, in so many rounds in turns: over the frames that stock draws and, in all runs with the twin, WebGPU
// RULE=1: the switch as an app gets it, by the load of the scene; without it WebGPU is asked to draw whatever it can.
// Two runs of stock differ too where a file came a frame later: --variants stock,stock2,auto shows by how much.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const here = process.argv.includes( '--here' ); if ( here ) process.argv.push( '--host', 'here' );
const { APPS } = await import( '../wild/apps.mjs' ), { session, CHROME } = await import( '../wild/run.mjs' ), { chrome } = await import( '../wild/mac.mjs' );
const { PNG } = createRequire( path.join( import.meta.dirname, '../../../package.json' ) )( 'pngjs' );
// elsewhere: WebGL on the GPU, WebGPU in software ( in Chrome on Linux a picture passes from one to the other this way only ): what is drawn by which, not how fast
const linux = p => p.launch( { executablePath: '/opt/google/chrome/chrome', headless: 'new', protocolTimeout: 0, env: { PATH: '/usr/bin:/bin', HOME: fs.mkdtempSync( '/tmp/auto-' ) }, args: [ '--enable-unsafe-webgpu', '--use-angle=gl-egl', '--use-gl=angle', ...CHROME ] } );
const argv = process.argv.slice( 2 ), i = argv.indexOf( '--variants' ), variants = i < 0 ? [ 'stock', 'auto' ] : argv[ i + 1 ].split( ',' );
if ( process.env.UNTIL ) { const left = Number( process.env.UNTIL ) * 1000 - Date.now(); setTimeout( () => { console.log( 'over the time' ); if ( sum ) sum(); process.kill( process.pid, 'SIGTERM' ); }, left ); } // with its Chrome
let sum = null; // what there is when the time is over
const rounds = argv.includes( '--time' ) ? Number( argv[ argv.indexOf( '--time' ) + 1 ] ) : 0;
const mean = a => a.reduce( ( s, x ) => s + x, 0 ) / a.length, mid = a => a.toSorted( ( x, y ) => x - y )[ a.length >> 1 ];
for ( const name of rounds ? argv.filter( a => APPS[ a ] ) : [] ) {

	const runs = [];
	sum = () => {

		if ( variants.some( v => ! runs.some( r => r.v === v ) ) ) return;
		fs.writeFileSync( path.join( process.env.WILD, name, 'auto-times.json' ), JSON.stringify( runs ) );
		const n = Math.min( ...runs.map( r => r.js.length ) ), all = [ ...Array( n ).keys() ].filter( i => runs.every( r => r.v === 'auto' && ! process.env.RULE ? r.sides[ i ] && r.sides[ i ][ 0 ] > 0 : r.calls[ i ] > 0 ) );
		console.log( `${ name }: ${ all.length } of ${ n } frames, ${ mean( all.map( i => runs.find( r => r.v === 'stock' ).calls[ i ] ) ).toFixed( 0 ) } draws each in stock` );
		for ( const k of [ 'done', 'js' ] ) for ( const v of variants ) { const rs = runs.filter( r => r.v === v ).map( r => all.map( i => r[ k ][ i ] ) ); console.log( `   ${ k === 'done' ? 'whole frame' : 'JavaScript ' } ${ v.padEnd( 5 ) } mean ${ mid( rs.map( mean ) ).toFixed( 2 ) } ms ( runs ${ rs.map( r => mean( r ).toFixed( 2 ) ).join( ', ' ) } ), median ${ mid( rs.map( mid ) ).toFixed( 2 ) }` ); }

	};
	for ( let round = 0; round < rounds; round ++ ) for ( let i = 0; i < variants.length; i ++ ) {

		const v = variants[ ( i + round ) % variants.length ], t = Date.now(), r = await session( name, APPS[ name ], v, null, here ? chrome : linux, true );
		runs.push( { v, js: r.js, done: r.done, calls: r.calls, sides: r.sides } );
		console.log( `   ${ v }: ${ r.js.length } frames, ${ ( ( Date.now() - t ) / 1000 ).toFixed( 0 ) } s` + ( r.auto || [] ).map( a => a.scenes ? '; ' + a.log.slice( 0, 4 ).join( ' | ' ) + '; ' + a.scenes.map( s => `${ s.why || 'WebGPU ' + s.gpu }${ s.rest ? ` ( ${ s.rest } objects by WebGL: ${ s.mixed.join( ', ' ) } )` : '' }` ).join( '; ' ).slice( 0, 500 ) : '; ' + a.join( ' | ' ) ).join( '' ) + r.notes.filter( n => /BROKE|pageerror/.test( n ) ).join( ' ' ) );

	}
	sum(); sum = null;

}
for ( const name of rounds ? [] : argv.filter( a => APPS[ a ] ) ) {

	const shots = path.join( process.env.WILD, name, 'shots' ), res = {}; fs.mkdirSync( shots, { recursive: true } );
	for ( const v of variants ) {

		const t = Date.now(), r = res[ v ] = await session( name, APPS[ name ], v, shots, here ? chrome : linux, false, process.env.DEBUG ? async page => { const t = setInterval( () => Promise.race( [ page.evaluate( () => JSON.stringify( [ ECO.js?.length, ECO.sums?.length, ECO.pending?.(), ECO.sides?.slice( - 3 ), ECO.auto?.(), ECO.out.slice( - 2 ) ] ) ), new Promise( r => setTimeout( r, 8000, 'the page is busy' ) ) ] ).then( s => console.log( String( s ).slice( 0, 700 ) ), () => {} ), 10000 ); return () => clearInterval( t ); } : null );
		const drew = ( r.sides || [] ).reduce( ( n, [ gpu, gl ] ) => { n[ gpu && gl ? 2 : gpu ? 0 : gl ? 1 : 3 ] ++; return n; }, [ 0, 0, 0, 0 ] );
		console.log( `${ name } ${ v }: ${ r.frames } frames, ${ Math.round( ( Date.now() - t ) / 1000 ) } s, ${ Object.keys( r.shots ).length } pictures${ r.sides ? `; frames by WebGPU ${ drew[ 0 ] }, both ${ drew[ 2 ] }, WebGL ${ drew[ 1 ] }, none or not ready ${ drew[ 3 ] }` : '' }` );
		for ( const a of r.auto || [] ) console.log( '   ' + ( Array.isArray( a ) ? a.join( ' | ' ) : `${ a.gpu } renders by WebGPU, ${ a.gl } by WebGL${ a.dead ? ', DEAD: ' + a.dead : '' }; ${ a.log.slice( 0, 12 ).join( ' | ' ).slice( 0, 900 ) }\n      ` + a.scenes.map( s => `${ s.scene }: ${ s.why || 'WebGPU ' + s.gpu + ' times' }${ s.rest ? ` with ${ s.rest } objects by WebGL: ${ s.mixed.join( ', ' ) }` : '' }${ s.not.length ? ' ( not when ' + s.not.join( ', ' ) + ' )' : '' }` ).join( '; ' ).slice( 0, 1200 ) ) );
		for ( const { check: c } of r.auto || [] ) if ( c ) console.log( `   each object by one side: ${ c.pictures } pictures, ${ c.objects } objects; by neither ${ JSON.stringify( c.neither ) }; by both ${ JSON.stringify( c.both ) }` );
		for ( const l of [ ...r.out.filter( l => /^(error|rejection|throw|console\.(error|warn))/.test( l ) ).slice( 0, 6 ), ...r.notes.filter( l => /BROKE|pageerror/.test( l ) ) ] ) console.log( '   ' + l.slice( 0, 300 ) );

	}
	const a = res[ variants[ 0 ] ];
	for ( const v of variants.slice( 1 ) ) for ( const k of Object.keys( a.shots ) ) {

		if ( ! res[ v ].shots[ k ] ) { console.log( `   ${ v } ${ k }: no picture` ); continue; }
		const x = PNG.sync.read( Buffer.from( a.shots[ k ] ) ), y = PNG.sync.read( Buffer.from( res[ v ].shots[ k ] ) ), d = [ 0, 0, 0, 0 ];
		if ( x.width !== y.width || x.height !== y.height ) { console.log( `   ${ v } ${ k }: another size` ); continue; }
		for ( let i = 0; i < x.data.length; i += 4 ) { const m = Math.max( Math.abs( x.data[ i ] - y.data[ i ] ), Math.abs( x.data[ i + 1 ] - y.data[ i + 1 ] ), Math.abs( x.data[ i + 2 ] - y.data[ i + 2 ] ) ); if ( m ) d[ 0 ] ++; if ( m > 2 ) d[ 1 ] ++; if ( m > 16 ) d[ 2 ] ++; d[ 3 ] = Math.max( d[ 3 ], m ); }
		console.log( `   ${ v } ${ k }: ${ d[ 0 ] } of ${ x.width * x.height } pixels differ, ${ d[ 1 ] } by more than 2, ${ d[ 2 ] } by more than 16 ( ${ ( 100 * d[ 2 ] / x.width / x.height ).toFixed( 2 ) } % ), at most ${ d[ 3 ] }` );

	}

}
process.exit();
