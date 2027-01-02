// WebGPURenderer of one tree in Node, on the recording stub device of 3rs/bench-webgpu (no browser, no GPU).
// play( tree, program ) returns the log: every call that reaches the device, and what the program's own code saw (`say`).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeStub } from '../../bench-webgpu/stub.js';
import { makeExpander } from '../webgpu-draws/expand.mjs';
import { makeGL } from '../first-touch/gl.mjs';

let rafs = [];
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame = f => rafs.push( f );
globalThis.cancelAnimationFrame = () => {};
Object.defineProperty( globalThis, 'navigator', { configurable: true, value: { userAgent: 'node', gpu: { getPreferredCanvasFormat: () => 'bgra8unorm' } } } );
for ( const [ k, v ] of Object.entries( { GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 }, GPUBufferUsage: { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 }, GPUTextureUsage: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 }, GPUMapMode: { READ: 1, WRITE: 2 } } ) ) globalThis[ k ] ??= v;

for ( const k of [ 'ImageBitmap', 'HTMLImageElement', 'HTMLCanvasElement', 'HTMLVideoElement', 'OffscreenCanvas', 'VideoFrame', 'ImageData' ] ) globalThis[ k ] ??= class {}; // three asks instanceof

export const load = tree => import( pathToFileURL( path.join( tree, 'src/Three.WebGPU.js' ) ).href );

// mode, see the stub: 'record', 'resolve', or 'draws': the log then has passes of logical draws in place of calls ( ../webgpu-draws ); wrap( device, declare ) may stand between the renderer and the device.
// pool: with the uniform pool (3rs/reports/webgpu-plan.md), for 'resolve' only
// webgl2: the renderer's fallback backend, on the recording WebGL2 context of the first-touch suite
export async function play( T, program, { frames = 6, webgl2 = false, mode = 'record', pool = false, wrap = null, before = null } = {} ) {

	let told = null; const stub = makeStub( mode, mode === 'draws' ? ( ...a ) => told.seen( ...a ) : null ), log = stub.log;
	if ( mode === 'draws' ) { told = makeExpander( log ); wrap?.( stub.device, told.declare ); }
	( globalThis.__3RS ??= {} ).declareDraws = told?.declare; // how the renderer says what a draw of many objects stands for
	const canvas = { width: 320, height: 180, style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getContext: () => null };
	stub.context.canvas = canvas; rafs = [];
	( globalThis.__3RS ??= {} ).webgpuPool = pool; // read by the constructor and init()
	const calls = { push: e => log.push( e.join( ' ' ) ) };
	const renderer = new T.WebGPURenderer( webgl2 ? { canvas, context: makeGL( calls, canvas ), forceWebGL: true, antialias: false, ...program.options } : { canvas, device: stub.device, context: stub.context, antialias: false, ...program.options } );
	renderer.setPixelRatio( 1 ); renderer.setSize( 320, 180, false );
	renderer.shadowMap.enabled = true;
	renderer.onError = e => log.push( 'ERROR ' + e.message );
	await renderer.init();
	const num = x => Object.is( x, - 0 ) ? 0 : x; // (three's own -0 differ nowhere on the GPU)
	const say = ( ...a ) => log.push( 'user ' + a.map( v => v && v.isMatrix4 ? Array.from( v.elements, x => Math.fround( num( x ) ) ).join( ' ' ) : String( v ) ).join( ' ' ) );
	const P = await program( T, { renderer, say } );
	for ( let f = 0; f < frames; f ++ ) {

		const q = rafs; rafs = []; for ( const r of q ) r( f * 16 );
		await null; // between two frames of a page the microtasks run
		log.push( 'frame ' + f );
		try { P.frame?.( f ); before?.( P.scene, f ); renderer.render( P.scene, P.camera ); P.after?.( f ); } catch ( e ) { log.push( 'THROWS ' + e.message ); if ( process.env.STACK ) console.log( e.stack ); }

	}

	P.end?.(); await null;
	const ids = new Map(); for ( let i = 0; i < log.length; i ++ ) if ( typeof log[ i ] === 'string' && log[ i ].includes( 'renderContext_' ) ) log[ i ] = log[ i ].replace( /renderContext_\d+/g, id => { if ( ids.has( id ) === false ) ids.set( id, 'renderContext_' + ids.size ); return ids.get( id ); } ); // counted across programs: one that throws on one side would have all after it differ
	log.scene = P.scene; log.late = P.late; log.counts = stub.counts; log.pool = renderer.backend.uniformPool ?? null; log.stats = told?.stats;
	return log;

}

export function differ( a, b ) { const n = Math.max( a.length, b.length ); for ( let i = 0; i < n; i ++ ) if ( a[ i ] !== b[ i ] ) return i; return - 1; }
