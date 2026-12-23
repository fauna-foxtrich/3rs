import { createRequire } from 'node:module'; import path from 'node:path'; import { serve } from './server.mjs';
const require = createRequire( path.resolve( process.argv[ 2 ], 'package.json' ) ); const puppeteer = require( 'puppeteer' );
const here = path.dirname( new URL( import.meta.url ).pathname );
const srv = await serve( { '/@bench/': here + '/' }, 8713 );
const b = await puppeteer.launch( { headless: 'new', args: [ '--ignore-gpu-blocklist', '--no-sandbox', '--disable-gpu-vsync', '--disable-frame-rate-limit', '--mute-audio' ] } );
const p = await b.newPage(); await p.goto( 'http://127.0.0.1:8713/@bench/ubench.html' );
await p.waitForFunction( () => window.result, { timeout: 120000 } );
console.log( JSON.stringify( await p.evaluate( () => window.result ) ) ); await b.close(); srv.close(); process.exit( 0 );
