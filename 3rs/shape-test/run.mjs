// Runs a job page (diff | bench) in headless Chrome and prints / saves its JSON result.
// usage: PORT=8333 node 3rs/shape-test/run.mjs diff|bench [json arg]
import puppeteer from 'puppeteer';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../../utils/server.js';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const root = path.resolve( here, '../..' );
const job = process.argv[ 2 ] || 'diff';
const arg = process.argv[ 3 ] ? JSON.parse( process.argv[ 3 ] ) : {};
const port = Number( process.env.PORT || 8333 );

const walk = ( dir, ext ) => fs.readdirSync( path.join( root, dir ), { recursive: true } ).filter( f => f.endsWith( ext ) ).map( f => dir + '/' + f.split( path.sep ).join( '/' ) ).sort();
arg.fonts = walk( 'examples/fonts', '.typeface.json' );
arg.svgs = walk( 'examples/models/svg', '.svg' );

const server = createServer();
await new Promise( r => server.listen( port, r ) );
const browser = await puppeteer.launch( { headless: true, args: [ '--mute-audio', '--js-flags=--expose-gc' ], protocolTimeout: 0 } );
let code = 0;

try {

	const page = await browser.newPage();
	page.on( 'console', m => process.stderr.write( '[page] ' + m.text() + '\n' ) );
	page.on( 'pageerror', e => { process.stderr.write( '[pageerror] ' + e.message + '\n' ); code = 1; } );
	await page.goto( `http://localhost:${port}/3rs/shape-test/page.html?job=${job}&always=${arg.always !== undefined ? arg.always : ( job === 'diff' ? 1 : 0 )}${arg.three ? '&three=' + arg.three : ''}` ); // arg.three = 'pristine': see page.html
	await page.waitForFunction( 'window.__ready === true' );
	const result = await page.evaluate( a => window.__run( a ), arg );
	result.chrome = await browser.version();
	result.date = new Date().toISOString();
	const out = path.join( here, 'results', `${job}${arg.tag ? '-' + arg.tag : ''}.json` );
	fs.mkdirSync( path.dirname( out ), { recursive: true } );
	fs.writeFileSync( out, JSON.stringify( result, null, 1 ) );
	process.stdout.write( JSON.stringify( result.summary || result, null, 1 ) + '\n' );
	if ( result.failed ) code = 1;

} finally {

	await browser.close();
	server.close();

}

process.exit( code );
