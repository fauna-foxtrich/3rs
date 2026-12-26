// What it costs to create, play and stop N actions, in Chrome: one page per tree, shape and round, each in its own browser process.
//   node bind.mjs out.jsonl --trees stock=DIR,... --pages 24 [--n 1000] [--budget 230]      Exit code 3: pages are still missing.
// Shapes: mixers ( N objects, a mixer and an action each ), roots ( one mixer, N objects ), clips ( one mixer, one object, N clips on the same
// three properties ). Every object position, quaternion, scale. Times in ms for all N: median of 20 rounds on new objects, after 5 not counted; first: the very first.
//   create clipAction()   play play()   update the update after it ( the tables are built )   stop   again play() of the stopped   update2
//   renew: uncacheRoot, clipAction, play for each   update3   swap: 100 times one action stopped, one started, and an update
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { serve } from '../bench-survey/server.mjs';
const args = process.argv.slice( 2 ), out = args[ 0 ], opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const trees = opt( 'trees' ).split( ',' ).map( s => s.split( '=' ) ), N = Number( opt( 'n', 1000 ) ), started = Date.now();
const puppeteer = createRequire( path.join( process.env.PUPPETEER_FROM, 'package.json' ) )( 'puppeteer' ), here = import.meta.dirname, port = 8795;
const srv = await serve( { '/@bench/': here + '/', ...Object.fromEntries( trees.map( ( [ n, d ] ) => [ '/@t/' + n + '/', path.resolve( d ) + '/' ] ) ) }, port );
const spotlight = () => + execSync( 'ps -Ao %cpu,command | awk \'/mdworker|\\/mds|mds_stores/{m+=$1} END{print m+0}\'' ).toString();
const done = new Set( fs.existsSync( out ) ? fs.readFileSync( out, 'utf8' ).split( '\n' ).filter( l => l ).map( l => { const j = JSON.parse( l ); return `${ j.scene } ${ j.round } ${ j.tree }`; } ) : [] );

async function measure( tree, shape, N ) {

	const THREE = await import( `/@t/${ tree }/src/Three.js` ), anim = await import( `/@t/${ tree }/src/wasm/anim.js` ).catch( () => null );
	const clip = i => new THREE.AnimationClip( 'c' + i, 2, [ new THREE.VectorKeyframeTrack( '.position', [ 0, 1, 2 ], [ 0, 0, 0, i, 1, 1, 0, 0, 0 ] ),
		new THREE.QuaternionKeyframeTrack( '.quaternion', [ 0, 1, 2 ], [ 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 1 ] ), new THREE.VectorKeyframeTrack( '.scale', [ 0, 1, 2 ], [ 1, 1, 1, 2, 2, 2, 1, 1, 1 ] ) ] );
	const all = [], c0 = anim ? anim.coverage.handled : 0;
	let where = 0;
	for ( let r = 0; r < 25; r ++ ) {

		const one = shape === 'clips', objects = Array.from( { length: one ? 1 : N }, () => new THREE.Object3D() );
		const clips = Array.from( { length: one ? N : 1 }, ( _, i ) => clip( i + 1 ) );
		const mixers = shape === 'mixers' ? objects.map( o => new THREE.AnimationMixer( o ) ) : [ new THREE.AnimationMixer( objects[ 0 ] ) ];
		const make = i => shape === 'mixers' ? mixers[ i ].clipAction( clips[ 0 ] ) : one ? mixers[ 0 ].clipAction( clips[ i ] ) : mixers[ 0 ].clipAction( clips[ 0 ], objects[ i ] );
		const update = () => { for ( const m of mixers ) m.update( 0.01 ); }, a = [], t = {};
		const time = ( name, f ) => { const x = performance.now(); f(); t[ name ] = performance.now() - x; };
		gc();
		time( 'create', () => { for ( let i = 0; i < N; i ++ ) a.push( make( i ) ); } );
		time( 'play', () => { for ( let i = 0; i < N; i ++ ) a[ i ].play(); } );
		time( 'update', update );
		update();
		time( 'stop', () => { for ( let i = 0; i < N; i ++ ) a[ i ].stop(); } );
		time( 'again', () => { for ( let i = 0; i < N; i ++ ) a[ i ].play(); } );
		time( 'update2', update );
		time( 'swap', () => { for ( let i = 0; i < 100; i ++ ) { a[ i ].stop(); update(); a[ i ].play(); update(); } } );
		if ( one === false ) time( 'renew', () => { for ( let i = 0; i < N; i ++ ) { const m = shape === 'mixers' ? mixers[ i ] : mixers[ 0 ]; a[ i ].stop(); m.uncacheRoot( objects[ i ] ); a[ i ] = make( i ).play(); } } );
		if ( one === false ) time( 'update3', update );
		update();
		for ( const o of objects ) where += o.position.x + o.quaternion.x + o.scale.x;
		all.push( t );

	}

	const med = v => { v.sort( ( x, y ) => x - y ); return v[ v.length >> 1 ]; }, res = { where, ran: anim ? anim.coverage.handled - c0 : 0 };
	for ( const k in all[ 0 ] ) { res[ k ] = med( all.slice( 5 ).map( t => t[ k ] ) ); res[ k + '_first' ] = all[ 0 ][ k ]; }
	res.total = med( all.slice( 5 ).map( t => t.create + t.play + t.update + t.stop ) ); // what was asked: create, play, stop, and the update that builds the tables
	return res;

}

let missing = 0;
for ( let r = 0; r < Number( opt( 'pages', 24 ) ); r ++ ) for ( const scene of [ 'mixers', 'roots', 'clips' ] ) for ( let k = 0; k < trees.length; k ++ ) {

	const tree = trees[ ( k + r ) % trees.length ][ 0 ];
	if ( done.has( `${ scene } ${ r } ${ tree }` ) ) continue;
	if ( Date.now() - started > Number( opt( 'budget', 230 ) ) * 1000 ) { missing ++; continue; }
	const spot = spotlight(), load = os.loadavg()[ 0 ];
	const browser = await puppeteer.launch( { headless: 'new', args: [ '--no-sandbox', '--mute-audio', '--js-flags=--expose-gc' ] } ), page = await browser.newPage();
	await page.goto( `http://127.0.0.1:${ port }/@bench/page.html` );
	const res = await page.evaluate( `(${ measure })( ${ JSON.stringify( tree ) }, ${ JSON.stringify( scene ) }, ${ N } )` );
	fs.appendFileSync( out, JSON.stringify( { at: new Date().toISOString(), scene, tree, round: r, spot, load, ...res } ) + '\n' );
	await browser.close();

}

srv.close(); process.exit( missing > 0 ? 3 : 0 );
