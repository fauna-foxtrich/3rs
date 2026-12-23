// speed of the visibility + sort phase for several trees in one browser, interleaved round by round:
//   node 3rs/bench/cull/speed-ab.mjs [rounds] [filter]
//   TREES='stock=/path/to/r187,before=/path/to/tree,after=.'  (default: stock r187, trunk, this tree)
//   A path ending in '|off' is that tree with __3RS = { off: [ 'cull' ] } (its own stock path); '|prof' sets
//   __3RS.prof, and the row then ends with the split of the phase (cullStats.ms*, ms per render).
// Same method as speed.mjs (CPU ms from scene.onBeforeRender to renderer.info.reset(), JIT warm, median over
// frames, then the median over rounds); each tree has its own page, the order of the pages rotates per round.
import puppeteer from 'puppeteer';
import path from 'path';
import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { serve } from './server.mjs';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const tree = path.resolve( here, '../../..' );
const port = Number( process.env.PORT || 8431 );
const rounds = Number( process.argv[ 2 ] || 5 );
const filter = process.argv[ 3 ] ? new RegExp( process.argv[ 3 ] ) : null;
const specs = ( process.env.TREES || `stock=/home/giblfiz/hearth/3rs-three-r187,before=/home/giblfiz/hearth/3rs-trunk,after=${tree}` )
	.split( ',' ).map( s => s.split( '=' ) ).map( ( [ k, v ] ) => ( { name: k, root: path.resolve( tree, v.replace( /\|(off|prof)$/, '' ) ), off: v.endsWith( '|off' ), prof: v.endsWith( '|prof' ) } ) );
const trees = Object.fromEntries( specs.map( t => [ t.name, t.root ] ) );
const names = specs.map( t => t.name );

const configs = [];
for ( const n of [ 1000, 10000, 50000 ] ) for ( const inside of [ 0.1, 0.5, 1 ] ) configs.push( { n, inside, label: 'shared' } );
for ( const inside of [ 0.1, 0.5, 1 ] ) configs.push( { n: 50000, inside, unique: true, label: 'unique geometry+material' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, unique: true, shuffled: true, label: 'unique, materials shuffled' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, groups: true, label: 'groups of 10' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, sort: false, label: 'sortObjects=false' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, exposed: true, label: 'every matrixWorld read' } );
configs.push( { n: 50000, inside: 0.5, churn: true, label: 'one add+remove per frame' } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, arrays: true, label: 'material arrays (all escape)' } );
for ( const f of [ 0.25, 0.5, 0.75 ] ) for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, arrays: f, label: `material arrays ${f * 100}%` } );
for ( const inside of [ 0.1, 1 ] ) configs.push( { n: 50000, inside, sprites: true, label: 'sprites (all escape)' } );

function run( cfg ) {

	const { T, S } = globalThis;

	if ( ! globalThis.renderer ) {

		globalThis.renderer = S.makeRenderer( T, document.getElementById( 'c' ) );
		globalThis.renderer.renderBufferDirect = () => {}; // nothing is drawn; the timed span ends before the draw stage anyway

	}

	const renderer = globalThis.renderer;
	renderer.sortObjects = cfg.sort !== false;
	const sc = S.speedScene( T, cfg );
	if ( cfg.exposed ) sc.scene.traverse( o => o.matrixWorld );
	const before = globalThis.cullStats ? { ...globalThis.cullStats } : null;
	let r;

	if ( cfg.churn ) {

		const spare = new T.Object3D();
		const render = renderer.render;
		renderer.render = function ( s, c ) { s.add( spare ); s.remove( spare ); render.call( this, s, c ); }; // outside the timed span
		r = S.timePhase( renderer, sc.scene, sc.camera, 30, 60 );
		renderer.render = render;

	} else r = S.timePhase( renderer, sc.scene, sc.camera, 40, 80 );

	if ( before ) r.stats = Object.fromEntries( Object.keys( before ).map( k => [ k, globalThis.cullStats[ k ] - before[ k ] ] ) );
	return r;

}

const server = await serve( { ...trees, bench: here }, port );
const browser = await puppeteer.launch( { headless: true, executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || '/usr/bin/google-chrome', args: [ '--js-flags=--expose-gc', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio' ], protocolTimeout: 0 } );
const med = a => a.slice().sort( ( x, y ) => x - y )[ a.length >> 1 ];
const out = [];

try {

	const pages = {};

	for ( const name of names ) {

		const page = pages[ name ] = await browser.newPage();
		page.on( 'pageerror', e => console.log( name, 'pageerror', e.message ) );
		const off = specs.find( t => t.name === name ).off ? '&cfg=' + encodeURIComponent( JSON.stringify( { off: [ 'cull' ] } ) ) : ( specs.find( t => t.name === name ).prof ? '&cfg=' + encodeURIComponent( '{"prof":true}' ) : '' );
		await page.goto( `http://localhost:${port}/bench/page.html?tree=${name}${off}` );
		await page.waitForFunction( 'globalThis.ready === true', { timeout: 60000 } );

	}

	console.log( new Date().toISOString(), 'chrome', await browser.version(), JSON.stringify( trees ) );

	for ( const cfg of configs ) {

		if ( filter && ! filter.test( cfg.label + ' ' + cfg.n + ' ' + cfg.inside ) ) continue;
		const t = Object.fromEntries( names.map( n => [ n, [] ] ) );
		const stats = {};

		for ( let r = 0; r < rounds; r ++ ) {

			for ( let j = 0; j < names.length; j ++ ) {

				const name = names[ ( j + r ) % names.length ];
				await pages[ name ].evaluate( () => { globalThis.gc(); } );
				await new Promise( r => setTimeout( r, 50 ) );
				const res = await pages[ name ].evaluate( run, cfg );
				t[ name ].push( res.median );
				if ( res.stats ) stats[ name ] = res.stats;

			}

		}

		const row = { ...cfg, ms: Object.fromEntries( names.map( n => [ n, med( t[ n ] ) ] ) ), stats };
		out.push( row );
		const s0 = row.ms[ names[ 0 ] ];
		console.log( `${cfg.label.padEnd( 26 )} n=${String( cfg.n ).padStart( 5 )} in=${String( cfg.inside * 100 ).padStart( 3 )}%  ` +
			names.map( n => `${n} ${row.ms[ n ].toFixed( 3 )}` + ( n === names[ 0 ] ? '' : ` (x${( s0 / row.ms[ n ] ).toFixed( 2 )})` ) ).join( '  ' ) +
			names.filter( n => stats[ n ] && stats[ n ].msKernel > 0 ).map( n => `  {${n}: ` + Object.keys( stats[ n ] ).filter( k => k.startsWith( 'ms' ) ).map( k => k.slice( 2 ) + ' ' + ( stats[ n ][ k ] / stats[ n ].calls ).toFixed( 3 ) ).join( ' ' ) + '}' ).join( '' ) +
			names.filter( n => stats[ n ] ).map( n => `  [${n}: stock ${stats[ n ].stock}/${stats[ n ].calls}` + ( stats[ n ].resumes !== undefined ? ` resumes ${stats[ n ].resumes}` : "" ) + "]" ).join( '' ) );

	}

} finally {

	await browser.close();
	server.close();

}

writeFileSync( path.resolve( here, process.env.OUT || 'results-speed-ab.json' ), JSON.stringify( out, null, 1 ) );
