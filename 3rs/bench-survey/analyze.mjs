// survey2 analysis: node analyze.mjs <rawDir> <wasmDir> > summary.json
// Self time of each profile sample goes to (a) a category by the leaf frame, (b) a phase by the deepest
// phase-marking ancestor, (c) a leaf key file:function. Per-frame ms = share of non-idle sampled time x the
// unprofiled CPU median (mutate + render), so profiler overhead (about 4%) does not inflate the figures.
import fs from 'node:fs';
import path from 'node:path';

const [ rawDir, wasmDir ] = process.argv.slice( 2 );

// wasm export maps: function index (imports included) -> export name
function wasmInfo( file ) {

	const b = fs.readFileSync( file ); let o = 8;
	const r = () => { let x = 0, s = 0, c; do { c = b[ o ++ ]; x |= ( c & 127 ) << s; s += 7; } while ( c & 128 ); return x >>> 0; };
	const str = () => { const l = r(); const t = b.slice( o, o + l ).toString(); o += l; return t; };
	let nImp = 0, nFn = 0; const ex = new Map();
	while ( o < b.length ) {

		const id = b[ o ++ ], len = r(), end = o + len;
		if ( id === 2 ) { const n = r(); for ( let i = 0; i < n; i ++ ) { str(); str(); const k = b[ o ++ ]; if ( k === 0 ) { r(); nImp ++; } else if ( k === 1 ) { o ++; const fl = r(); r(); if ( fl & 1 ) r(); } else if ( k === 2 ) { const fl = r(); r(); if ( fl & 1 ) r(); } else if ( k === 3 ) o += 2; } }
		if ( id === 3 ) nFn = r();
		if ( id === 7 ) { const n = r(); for ( let i = 0; i < n; i ++ ) { const nm = str(); const k = b[ o ++ ]; const idx = r(); if ( k === 0 ) ex.set( idx, nm ); } }
		o = end;

	}

	return { name: path.basename( file, '.wasm' ), total: nImp + nFn, nImp, ex };

}

const mods = fs.existsSync( wasmDir ) ? fs.readdirSync( wasmDir ).filter( f => f.endsWith( '.wasm' ) ).map( f => wasmInfo( path.join( wasmDir, f ) ) ) : [];

// TOP: outermost match on the stack names the phase; SUB: deepest match names the sub-phase.
const TOP = [
	[ 'Object3D.js', /(^|\.)updateMatrixWorld$/, 'matrices (updateMatrixWorld)' ],
	[ 'Scene.js', /(^|\.)updateMatrixWorld$/, 'matrices (updateMatrixWorld)' ],
	[ 'WebGLRenderer.js', /^projectObject$/, 'project/cull' ],
	[ 'cull.js', /./, 'project/cull' ],
	[ 'WebGLRenderLists.js', /^sort$/, 'sort' ],
	[ 'WebGLShadowMap.js', /(^|\.)render$/, 'shadow pass' ],
	[ 'shadow.js', /^shadowWalk|^shadowBegin|^shadowEnd/, 'shadow pass' ],
	[ 'WebGLRenderer.js', /^renderScene$|renderObjects|renderTransmissionPass/, 'main draws' ],
	[ 'submit.js', /^submitList$/, 'main draws' ],
	[ 'WebGLBackground.js', /./, 'background/clear' ],
	[ 'WebGLLights.js', /./, 'lights setup' ],
	[ 'AnimationMixer.js', /(^|\.)update$/, 'animation (mixer)' ],
	[ 'Skeleton.js', /(^|\.)update$|computeBoneTexture$/, 'skeleton update' ],
	[ 'SkinnedMesh.js', /./, 'skeleton update' ],
	[ 'UnrealBloomPass.js', /(^|\.)render$/, 'postprocessing passes' ],
	[ 'OutputPass.js', /(^|\.)render$/, 'postprocessing passes' ],
	[ 'InstancedMesh.js', /computeBoundingSphere|computeBoundingBox/, 'InstancedMesh bounds (app-called)' ],
	[ 'GLTFLoader.js', /./, 'load: GLTFLoader' ],
	[ 'PMREMGenerator.js', /./, 'load: PMREM' ],
];
const FALL = [
	[ 'WebGLRenderer.js', /(^|\.)render$/, 'render(): rest' ],
	[ 'EffectComposer.js', /(^|\.)render$/, 'postprocessing: composer rest' ],
	[ 'page.js', /^step$/, 'app-side: user code and the three API it calls' ],
];
const SUB = [
	[ 'WebGLRenderer.js', /(^|\.)setProgram$/, 'setProgram' ],
	[ 'WebGLRenderer.js', /^getProgram$|^compile|^initMaterial|^updateCommonMaterialProperties|^materialNeedsLights/, 'program/material init' ],
	[ 'WebGLPrograms.js', /./, 'program/material init' ],
	[ 'WebGLBindingStates.js', /./, 'VAO/attribute binding' ],
	[ 'WebGLObjects.js', /./, 'objects.update' ],
	[ 'WebGLTextures.js', /./, 'textures' ],
	[ 'submit.js', /^replay|^cont|^startRun|^flush/, 'replay' ],
	[ 'shadow.js', /^cont|^startRun|^flush/, 'replay' ],
	[ 'WebGLRenderer.js', /(^|\.)renderObject$/, 'renderObject' ],
	[ 'WebGLShadowMap.js', /(^|\.)renderObject$/, 'renderObject' ],
];

function classify( cf, gl ) {

	const u = cf.url, f = cf.functionName;
	if ( u.startsWith( 'wasm://' ) || f.startsWith( 'wasm-function' ) || f.startsWith( 'js-to-wasm' ) || f.startsWith( 'wasm-to-js' ) ) return 'rust (wasm)';
	if ( u.includes( '/src/wasm/' ) ) return 'organ glue JS';
	if ( u.includes( '/@bench/' ) ) return 'app/harness JS';
	if ( u.includes( '/examples/jsm/' ) ) return 'three addons JS';
	if ( u.includes( '/src/' ) ) return 'three JS (stock path)';
	if ( f === '(garbage collector)' ) return 'GC';
	if ( f === '(idle)' ) return 'idle';
	if ( f === '(program)' ) return '(program)';
	if ( f === '(root)' ) return 'idle';
	if ( u === '' && gl.has( f ) ) return 'GL calls';
	return 'other native/builtin';

}

function analyse( prof, glNames ) {

	const gl = new Set( glNames );
	const byId = new Map(); prof.nodes.forEach( n => byId.set( n.id, n ) );
	const parent = new Map(); prof.nodes.forEach( n => ( n.children || [] ).forEach( c => parent.set( c, n.id ) ) );
	const phaseOf = new Map(), leafKey = new Map();
	const wasmMod = new Map(); // url -> set of indices
	for ( const n of prof.nodes ) if ( n.callFrame.url.startsWith( 'wasm://' ) ) { const m = /\[(\d+)\]/.exec( n.callFrame.functionName ); if ( m ) { if ( ! wasmMod.has( n.callFrame.url ) ) wasmMod.set( n.callFrame.url, new Set() ); wasmMod.get( n.callFrame.url ).add( + m[ 1 ] ); } }
	const modName = new Map();
	for ( const [ u, s ] of wasmMod ) {

		let best = null, bs = - 1;
		for ( const m of mods ) { const mx = Math.max( ...s ), mn = Math.min( ...s ); if ( mx >= m.total || mn < m.nImp ) continue; let sc = 0; for ( const i of s ) if ( m.ex.has( i ) ) sc ++; sc -= m.total / 1000; if ( sc > bs ) { bs = sc; best = m; } }
		modName.set( u, best );

	}

	const match = ( list, cf ) => { const file = path.basename( cf.url ); for ( const [ fl, re, ph ] of list ) if ( file === fl && re.test( cf.functionName ) ) return ph; return null; };
	const memo = new Map();
	// [ outermost TOP, deepest SUB, app-mutate on stack ]
	const phase = id => {

		if ( memo.has( id ) ) return memo.get( id );
		const n = byId.get( id ), cf = n.callFrame;
		const up = parent.has( id ) ? phase( parent.get( id ) ) : [ null, null, null ];
		const t = up[ 0 ] || match( TOP, cf );
		const sb = match( SUB, cf ) || up[ 1 ];
		const app = match( FALL, cf ) || up[ 2 ];
		const r = [ t, sb, app ]; memo.set( id, r ); return r;

	};

	const key = n => {

		const cf = n.callFrame;
		if ( cf.functionName.startsWith( 'js-to-wasm' ) ) return 'wasm:(js-to-wasm entry)';
		if ( cf.url.startsWith( 'wasm://' ) ) { const m = modName.get( cf.url ); const i = + ( /\[(\d+)\]/.exec( cf.functionName ) || [ 0, - 1 ] )[ 1 ]; return `wasm:${m ? m.name : '?'}:${m && m.ex.has( i ) ? m.ex.get( i ) : 'internal#' + i}`; }
		const file = cf.url ? cf.url.replace( /.*@(stock|trunk|bench)\//, '' ) : '(native)';
		return `${file}:${cf.functionName || '(anon)'}`;

	};

	const cat = {}, ph = {}, leaf = {}, phCat = {};
	let total = 0;
	for ( let i = 0; i < prof.samples.length; i ++ ) {

		const dt = prof.timeDeltas[ i + 1 ] !== undefined ? prof.timeDeltas[ i + 1 ] : 0;
		const n = byId.get( prof.samples[ i ] );
		const c = classify( n.callFrame, gl );
		if ( c === 'idle' ) continue;
		total += dt;
		cat[ c ] = ( cat[ c ] || 0 ) + dt;
		const [ t0, sb, app ] = phase( n.id );
		const t = t0 || ( app ? app : c === 'GC' ? 'GC' : c === '(program)' ? '(program)' : 'other' );
		const p = sb && ( t === 'main draws' || t === 'shadow pass' ) ? `${t}: ${sb}` : t;
		ph[ p ] = ( ph[ p ] || 0 ) + dt;
		phCat[ p ] = phCat[ p ] || {}; phCat[ p ][ c ] = ( phCat[ p ][ c ] || 0 ) + dt;
		const k = key( n ) + '\t' + c + '\t' + p;
		leaf[ k ] = ( leaf[ k ] || 0 ) + dt;

	}

	return { total, cat, ph, phCat, leaf };

}

const out = [];
for ( const f of fs.readdirSync( rawDir ).filter( f => f.endsWith( '.json' ) && ! f.startsWith( 'summary' ) ) ) {

	const meta = JSON.parse( fs.readFileSync( path.join( rawDir, f ) ) );
	const base = f.replace( /\.json$/, '' );
	const rec = { scene: meta.scene, build: meta.build, setup: meta.setup, measure: meta.measure, profiled: meta.profiled };
	for ( const kind of [ 'frame', 'load' ] ) {

		const pf = path.join( rawDir, `${base}_${kind}.cpuprofile` );
		if ( ! fs.existsSync( pf ) ) continue;
		const a = analyse( JSON.parse( fs.readFileSync( pf ) ), meta.glNames );
		// frame: scale to the unprofiled CPU median per frame; load: absolute ms
		const scale = kind === 'frame' ? meta.measure.cpu / a.total : 1 / 1000;
		const sc = o => Object.fromEntries( Object.entries( o ).map( ( [ k, v ] ) => [ k, v * scale ] ).sort( ( x, y ) => y[ 1 ] - x[ 1 ] ) );
		rec[ kind ] = { sampledMsPerFrame: kind === 'frame' ? a.total / 1000 / meta.profiled.n : a.total / 1000, cat: sc( a.cat ), ph: sc( a.ph ),
			phCat: Object.fromEntries( Object.entries( a.phCat ).map( ( [ k, v ] ) => [ k, sc( v ) ] ) ),
			leaf: Object.fromEntries( Object.entries( sc( a.leaf ) ).slice( 0, 80 ) ) };

	}

	out.push( rec );

}

console.log( JSON.stringify( out, null, 1 ) );
