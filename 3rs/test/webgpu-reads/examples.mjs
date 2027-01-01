// three's own WebGPU examples: stock three, this tree's build with the uniform pool on, and where the two differ stock again ( an example that draws
// two pictures there judges nothing ). The pictures must be the same, and the page may report nothing that stock's does not.
//   node 3rs/test/webgpu-reads/examples.mjs --stock DIR --new DIR --out DIR [--frames 5] [--nopool] [--readback] [--skip a,b] [--all] [name …]
//     The new tree also draws with __3RS.smallScenes ( scenes of a few nodes go through the kernel's walk, src/wasm/project.js ), and says how often the
//     kernel walked. Its module comes over the net: the first frames may be three's.
//     DIR: a tree with build/, examples/, test/e2e/, utils/, node_modules     --all: also those three's own test leaves out
// It is three's test/e2e/puppeteer.js in --make mode, from a temporary copy with substitutions, as the gate's pixels part runs it. Two things
// differ: a page draws --frames frames, 16 ms of its clock apart, not one ( a pool's second frame is the one that matters ), and it says how
// many pages of the pool it made. GATE_PORT + 6. GATE_CHROME_FLAGS and the like as for the gate's chrome-gpu.sh; three's own flags otherwise.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice( 2 ), flag = k => { const i = args.indexOf( '--' + k ); if ( i >= 0 ) args.splice( i, 1 ); return i >= 0; }, opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args.splice( i, 2 )[ 1 ]; };
const nopool = flag( 'nopool' ), every = flag( 'all' ), readback = flag( 'readback' ), frames = + opt( 'frames', 5 ), out = path.resolve( opt( 'out' ) ), skip = opt( 'skip', '' ).split( ',' ), trees = { stock: path.resolve( opt( 'stock' ) ), new: path.resolve( opt( 'new' ) ) };
const port = + ( process.env.GATE_PORT || 8310 ) + 6, strip = s => s.replace( /\x1b\[[0-9;]*m/g, '' );
const must = ( text, what, by ) => { const now = text.replace( what, by ); if ( now === text ) throw new Error( 'three\'s e2e files have changed: ' + what ); return now; };
fs.mkdirSync( out, { recursive: true } );

const left = fs.readFileSync( path.join( trees.stock, 'test/e2e/puppeteer.js' ), 'utf8' ).match( /const exceptionList = \[([\s\S]*?)\n\];/ )[ 1 ];
const names = ( args.length ? args : fs.readdirSync( path.join( trees.stock, 'examples' ) ).filter( f => /^webgpu_.*\.html$/.test( f ) ).map( f => f.slice( 0, - 5 ) ).filter( n => every || ! left.includes( `'${n}'` ) ) ).filter( n => ! skip.includes( n ) );

const count = `;( () => { if ( typeof GPUDevice === 'undefined' ) return; const f = GPUDevice.prototype.createBuffer; let n = 0; GPUDevice.prototype.createBuffer = function ( d ) { if ( String( d.label ).startsWith( 'uniformPage_' ) && n ++ === 0 ) console.log( 'pool ran' ); return f.call( this, d ); }; } )();`;

// --readback: Chrome's software adapter shows nothing in a headless window. The canvas's texture is one of ours, and after the last frame its pixels become
// the background of the canvas element. The same for both trees
const canvases = () => {

	if ( typeof GPUCanvasContext === 'undefined' ) return;
	const C = GPUCanvasContext.prototype, all = new Map();
	C.configure = function ( c ) { all.set( this, { c, t: null } ); };
	C.unconfigure = function () {};
	C.getCurrentTexture = function () {

		const s = all.get( this ), { width, height } = this.canvas;
		if ( s.t === null || s.t.width !== width || s.t.height !== height ) s.t = s.c.device.createTexture( { size: [ width, height ], format: s.c.format, usage: ( s.c.usage ?? 16 ) | 16 | 1, viewFormats: s.c.viewFormats ?? [] } );
		return s.t;

	};

	const half = h => { const e = h >> 10 & 31, m = h & 1023; return h & 32768 ? 0 : e === 0 ? m / 16777216 : e === 31 ? 1 : ( 1 + m / 1024 ) * 2 ** ( e - 15 ); };
	let shown = false;
	window._show = async done => {

		if ( shown ) return; shown = true;
		try {

			for ( const [ x, { c, t } ] of all ) {

				if ( t === null || ! x.canvas.style ) continue;
				const w = t.width, h = t.height, wide = t.format === 'rgba16float', row = Math.ceil( w * ( wide ? 8 : 4 ) / 256 ) * 256, d = c.device, b = d.createBuffer( { size: row * h, usage: 9 } ), e = d.createCommandEncoder();
				e.copyTextureToBuffer( { texture: t }, { buffer: b, bytesPerRow: row }, [ w, h ] ); d.queue.submit( [ e.finish() ] ); await b.mapAsync( 1 );
				const from = wide ? new Uint16Array( b.getMappedRange() ) : new Uint8Array( b.getMappedRange() ), to = new ImageData( w, h ), n = wide ? row / 2 : row, swap = t.format.startsWith( 'bgra' );
				for ( let j = 0; j < h; j ++ ) for ( let i = 0; i < w * 4; i ++ ) { const k = i % 4, v = from[ j * n + ( swap && k < 3 ? i - k + 2 - k : i ) ]; to.data[ j * w * 4 + i ] = k === 3 ? 255 : wide ? Math.min( 1, half( v ) ) * 255 : v; }
				const flat = document.createElement( 'canvas' ); flat.width = w; flat.height = h; flat.getContext( '2d' ).putImageData( to, 0, 0 );
				const url = flat.toDataURL(), img = new Image(); img.src = url; await img.decode();
				x.canvas.style.background = `url(${url}) 0 0 / 100% 100%`; console.log( 'read back' );

			}

		} catch ( e ) { console.log( 'no readback: ' + e.message ); }
		await new Promise( r => setTimeout( r, 100 ) );
		done();

	};

	const started = setInterval( () => { if ( window._renderStarted ) { clearInterval( started ); setTimeout( () => { if ( ! window._looped ) window._show( () => { window._renderFinished = true; } ); }, 8000 ); } }, 100 ); // a page without a loop

};

async function render( which, dir, at, some = names ) {

	const tree = trees[ which ], src = path.join( tree, 'test/e2e/puppeteer.js' ), req = createRequire( src ), to = path.join( out, dir );
	fs.rmSync( to, { recursive: true, force: true } ); fs.mkdirSync( to, { recursive: true } );
	let inject = fs.readFileSync( path.join( tree, 'test/e2e/deterministic-injection.js' ), 'utf8' );
	inject = must( inject, 'const now = () => 0; // frameId * 16;', 'let ticks = 0; const now = () => ticks * 16;' );
	inject = must( inject, /window\._renderFinished = true;\s*cb\( now\(\) \);/, `if ( performance._now() - last > 50 ) { last = performance._now(); window._looped = true; if ( ++ ticks >= ${frames} ) { over = true; setTimeout( () => window._show( () => { const c = globalThis.__3RS?.cullStats; if ( c ) console.log( 'kernel ran ' + c.crossings + ' stock ' + c.stock ); window._renderFinished = true; } ), 60 ); } } cb( now() );` ); // callbacks of one frame share it
	inject = must( inject, 'if ( window._renderFinished === true ) return;', 'if ( over ) return;' );
	inject = must( inject, 'window._renderStarted = false;', 'let last = 0, over = false; window._show = f => f(); window._renderStarted = false;' );
	if ( readback ) inject += '\n;( ' + canvases + ' )();';
	if ( which === 'new' && nopool ) inject += '\n;( globalThis.__3RS ??= {} ).webgpuPool = false;'; // ( on by default )
	if ( which === 'new' ) inject += '\n;( globalThis.__3RS ??= {} ).smallScenes = true;';
	inject += '\n' + count;
	const file = path.join( out, dir + '-inject.js' ); fs.writeFileSync( file, inject );

	let text = fs.readFileSync( src, 'utf8' ).replace( /(from\s+)(['"])([^'"]+)\2/g, ( all, from, q, s ) => s.startsWith( '.' ) ? `${from}'${pathToFileURL( path.resolve( path.dirname( src ), s ) ).href}'` : [ 'fs', 'fs/promises', 'path' ].includes( s ) ? all : `${from}'${pathToFileURL( req.resolve( s ) ).href}'` );
	text = must( text, /const port = \d+;/, `const port = ${at};` );
	if ( readback ) text = must( text, 'const renderTimeout = 5;', 'const renderTimeout = 90;' ).replace( 'const viewScale = 2;', 'const viewScale = 1;' ); // software draws slowly
	text = must( text, /examples\/screenshots\//g, to + '/' );
	text = must( text, `'test/e2e/deterministic-injection.js'`, JSON.stringify( file ) );
	text = must( text, `userDataDir: './.puppeteer_profile'`, `userDataDir: ${JSON.stringify( path.join( out, dir + '-profile' ) )}` );
	const script = path.join( out, dir + '-e2e.mjs' ); fs.writeFileSync( script, text );

	const env = { ...process.env }; delete env.CI; delete env.VISIBLE;
	const p = spawn( process.execPath, [ script, '--make', ...some ], { cwd: tree, env } ), log = fs.createWriteStream( path.join( out, dir + '.log' ) ); let all = '';
	for ( const s of [ p.stdout, p.stderr ] ) s.on( 'data', d => { all += d; log.write( strip( String( d ) ) ); } );
	await new Promise( r => p.on( 'exit', r ) );
	return strip( all );

}

const ran = new Set(), walked = new Map(), said = {};
const note = ( dir, text ) => { said[ dir ] = new Set( text.split( '\n' ).map( l => l.trim() ).filter( l => l && ! l.startsWith( 'Screenshot generated' ) && ! /pool ran|kernel ran|read back|screenshots? |List of failed|If you are sure|^at /.test( l ) ) ); for ( const m of text.matchAll( /(webgpu_\S+): (?:JSHandle:)?pool ran/g ) ) if ( dir === 'new' ) ran.add( m[ 1 ] ); for ( const m of text.matchAll( /(webgpu_\S+): (?:JSHandle:)?kernel ran (\d+) stock (\d+)/g ) ) walked.set( m[ 1 ], [ + m[ 2 ], + m[ 3 ] ] ); };
note( 'a', await render( 'stock', 'a', port ) ); note( 'new', await render( 'new', 'new', port ) );

const { Image } = await import( pathToFileURL( path.join( trees.stock, 'test/e2e/image.js' ) ).href );
const read = async ( d, n ) => { try { return await Image.read( path.join( out, d, n + '.jpg' ) ); } catch ( e ) { return null; } }, diff = ( x, y ) => x.width === y.width && x.height === y.height ? x.compare( y, x.clone(), 0.02 ) : Infinity; // the gate's threshold, no pixel allowed
const odd = []; for ( const n of names ) { const a = await read( 'a', n ), b = await read( 'new', n ); if ( a === null || b === null || diff( a, b ) > 0 ) odd.push( n ); }
note( 'a2', odd.length ? await render( 'stock', 'a2', port, odd ) : '' ); // stock again, where the first two do not agree

let same = 0, bad = 0, blank = 0; const unsteady = [], none = [];
for ( const n of names ) {

	const a = await read( 'a', n ), a2 = await read( 'a2', n ), b = await read( 'new', n );
	const more = [ ...said.new ].filter( l => l.includes( n + ':' ) && ! said.a.has( l ) && ! said.a2.has( l ) );
	if ( more.length ) console.log( n, 'says, and stock does not:', more.slice( 0, 3 ).join( ' / ' ).slice( 0, 400 ) );
	if ( a === null || ( a2 === null && odd.includes( n ) ) ) { none.push( n + ( b ? ' (drawn here)' : '' ) ); continue; }
	if ( b === null ) { bad ++; console.log( n, 'NOT DRAWN here' ); continue; }
	const aa = a2 ? diff( a, a2 ) : 0, ab = Math.min( diff( a, b ), a2 ? diff( a2, b ) : Infinity );
	if ( aa > 0 && ab > 0 ) unsteady.push( `${n} (${aa}, here ${ab})` ); else if ( ab > 0 ) { bad ++; console.log( n, 'DIFFERENT,', ab, 'pixels' ); } else { same ++; if ( a.data.every( ( v, i ) => i % 4 === 3 || v === a.data[ i % 4 ] ) ) blank ++; }

}

console.log( `${names.length} examples, ${frames} frames each: ${same} the same (${blank} of one colour), ${bad} different. The pool ran in ${ran.size}, the kernel's walk in ${[ ...walked.values() ].filter( w => w[ 0 ] > 0 ).length}; not in: ${names.filter( n => ! ( walked.get( n )?.[ 0 ] > 0 ) ).join( ', ' ) || 'none'}.\nnot steady in stock, not judged: ${unsteady.length ? unsteady.join( ', ' ) : 'none'}\nnot drawn by stock: ${none.length ? none.join( ', ' ) : 'none'}` );
process.exit( bad || same === 0 || ( ran.size === 0 && ! nopool ) ? 1 : 0 );
