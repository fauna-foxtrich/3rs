// One tree, one scene, one page, WebGPURenderer. window.measure() returns medians per frame in ms (cpu20: 20th percentile):
//   cpu   render() on the main thread     app  the scene's own writes before it (not in cpu)
//   tree, project, sort, items (list walk with everything per object), finish: once-a-frame timers inside render(); rest = cpu minus these
// o.device: 'stub' (no GPU, no Dawn: JavaScript only) | 'real' (navigator.gpu: whatever adapter the browser gives; adds gpu = render() start to
// queue done). One frame per requestAnimationFrame: three advances its node frame there, and shadows are drawn once per node frame.
import { makeStub } from './stub.js';
import { habits } from './apps.js';

const raf = () => new Promise( r => requestAnimationFrame( r ) );
const low = a => Float64Array.from( a ).sort()[ Math.floor( a.length / 5 ) ]; // 20th percentile: on a shared box the median holds other people's work
const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };

function scene( T, kind, N, { shadow, moved, bundle, flag, held, calls } ) {

	let seed = 12345;
	const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
	const S = new T.Scene(), meshes = [], side = Math.ceil( Math.sqrt( N ) );
	S.background = new T.Color( 0x202428 );
	S.add( new T.AmbientLight( 0xffffff, 0.4 ) );
	const d = new T.DirectionalLight( 0xffffff, 2 );
	d.position.set( side * 0.3, side * 0.4, side * 1.5 );
	if ( shadow ) {

		d.castShadow = true; d.shadow.mapSize.set( 2048, 2048 );
		const c = d.shadow.camera; c.left = c.bottom = - side * 1.1; c.right = c.top = side * 1.1; c.near = 1; c.far = side * 4;

	}

	S.add( d );
	const geo = new T.BoxGeometry( 1, 1, 1 ), mat = new T.MeshStandardMaterial( { color: 0x88aacc, roughness: 0.6, metalness: 0.1 } );
	let into = S;
	if ( bundle ) { into = new T.BundleGroup(); into.static = bundle === 'static'; S.add( into ); }
	const extra = kind === 'zoo';
	for ( let i = 0; i < N; i ++ ) {

		let m;
		const own = kind === 'unique' || extra ? new T.MeshStandardMaterial( { color: new T.Color( rnd(), rnd(), rnd() ), roughness: rnd() } ) : mat;
		if ( extra && i % 7 === 0 ) { own.transparent = true; own.opacity = 0.5; if ( i % 14 === 0 ) own.side = T.DoubleSide; }
		if ( extra && i % 11 === 0 ) m = new T.Sprite( new T.SpriteMaterial( { color: 0xff8800 } ) );
		else if ( extra && i % 13 === 0 ) m = new T.Mesh( geo, [ own, mat, own, mat, own, mat ] );
		else if ( extra && i % 17 === 0 ) { m = new T.InstancedMesh( geo, own, 3 ); for ( let k = 0; k < 3; k ++ ) m.setMatrixAt( k, new T.Matrix4().makeTranslation( k * 0.3, 0, 0 ) ); }
		else m = new T.Mesh( geo, own );
		m.position.set( ( ( i % side ) - ( side - 1 ) / 2 ) * 2, ( Math.floor( i / side ) - ( side - 1 ) / 2 ) * 2, 0 );
		m.rotation.set( rnd(), rnd(), rnd() );
		if ( extra && i % 5 === 0 ) m.scale.x = - 1;
		if ( shadow ) m.castShadow = m.receiveShadow = true;
		if ( flag ) m.static = true;
		into.add( m ); meshes.push( m );

	}

	let more = null;
	if ( kind === 'zoo' ) {

		// one BatchedMesh and one skinned mesh, both changing
		const b = new T.BatchedMesh( 40, 200, 400, mat ), g1 = b.addGeometry( geo ), g2 = b.addGeometry( new T.SphereGeometry( 0.5, 6, 4 ) ), q = new T.Matrix4();
		for ( let i = 0; i < 40; i ++ ) b.setMatrixAt( b.addInstance( i % 2 ? g1 : g2 ), q.makeTranslation( i % 8 - 4, Math.floor( i / 8 ) - 2, 3 ) );
		S.add( b );
		const cg = new T.CylinderGeometry( 0.3, 0.3, 3, 6, 6 ), P = cg.attributes.position, si = [], sw = [];
		for ( let i = 0; i < P.count; i ++ ) { const y = P.getY( i ) + 1.5, k = Math.min( 1, Math.floor( y / 1.5 ) ); si.push( k, k + 1, 0, 0 ); sw.push( 1 - ( y / 1.5 - k ), y / 1.5 - k, 0, 0 ); }
		cg.setAttribute( 'skinIndex', new T.Uint16BufferAttribute( si, 4 ) ); cg.setAttribute( 'skinWeight', new T.Float32BufferAttribute( sw, 4 ) );
		const bones = [ new T.Bone(), new T.Bone(), new T.Bone() ]; bones[ 0 ].position.y = - 1.5; bones[ 1 ].position.y = bones[ 2 ].position.y = 1.5; bones[ 0 ].add( bones[ 1 ] ); bones[ 1 ].add( bones[ 2 ] );
		const sk = new T.SkinnedMesh( cg, mat ); sk.add( bones[ 0 ] ); sk.bind( new T.Skeleton( bones ) ); sk.position.z = 5; S.add( sk );
		const grp = new T.Group(); grp.position.set( 1, 1, 4 ); grp.add( new T.Points( geo, new T.PointsMaterial( { color: 0xff } ) ), new T.LineSegments( geo, new T.LineBasicMaterial( { color: 0xff00 } ) ) ); S.add( grp );
		more = f => { b.setMatrixAt( f % 40, q.makeTranslation( f, 0, 3 ) ); b.setVisibleAt( ( f * 7 ) % 40, f % 2 === 0 ); bones[ 1 ].rotation.z = f * 0.1; grp.rotation.y += 0.2;
			if ( f === 3 ) { const m = meshes[ 1 ]; m.material.color.set( 0xffffff ); m.visible = false; } if ( f === 4 ) { S.remove( meshes[ 2 ] ); meshes[ 3 ].matrixAutoUpdate = false; meshes[ 3 ].matrixWorld.elements[ 12 ] += 1; } };

	}

	// held: user code keeps every third world matrix; calls: every fifth object moves another one when it is drawn
	if ( held ) S.userData.held = meshes.filter( ( _, i ) => i % 3 === 0 ).map( m => m.matrixWorld );
	if ( calls ) for ( let i = 0; i < N; i += 5 ) { const o = meshes[ ( i * 7 + 3 ) % N ]; meshes[ i ].onBeforeRender = () => { o.position.y += 0.01; o.updateMatrixWorld(); }; }

	const half = side + 2, camera = new T.PerspectiveCamera( 50, 16 / 9, 1, 20000 );
	camera.position.set( 0, 0, half / Math.tan( Math.PI * 25 / 180 ) * 1.05 ); camera.lookAt( 0, 0, 0 );
	const movers = moved > 0 ? meshes.filter( ( _, i ) => i % Math.round( 1 / moved ) === 0 ) : [];
	const mutate = function appMutate( f ) { for ( let i = 0; i < movers.length; i ++ ) { const m = movers[ i ]; m.position.z = Math.sin( f * 0.05 + i ) * 2; m.rotation.x += 0.01; } if ( more !== null ) more( f ); };
	return { S, camera, mutate, meshes };

}

window.setup = async function ( { prefix, kind, n, opts, device, width = 1280, height = 720 } ) {

	if ( opts.pool ) ( globalThis.__3RS ??= {} ).webgpuPool = true; // the uniform pool (3rs/reports/webgpu-plan.md)
	if ( opts.off ) ( globalThis.__3RS ??= {} ).off = opts.off.split( '+' ); // without these fast paths:   :off=record-wrapped+rest
	const live = window.live = new Map(); // GPU buffers alive -> bytes; a finalizer would not tell, so only destroy() takes one out
	if ( device === 'real' ) { const c = GPUDevice.prototype.createBuffer, d = GPUBuffer.prototype.destroy; GPUDevice.prototype.createBuffer = function ( x ) { const b = c.call( this, x ); live.set( b, x.size ); return b; }; GPUBuffer.prototype.destroy = function () { live.delete( this ); return d.call( this ); }; }
	const groups = window.groups = new WeakMap(); // bind group -> what it was made of
	if ( device === 'real' ) { const c = GPUDevice.prototype.createBindGroup; GPUDevice.prototype.createBindGroup = function ( x ) { const g = c.call( this, x ); groups.set( g, { layout: x.layout, entries: Array.from( x.entries ) } ); return g; }; }
	const T = await import( prefix + 'src/Three.WebGPU.js' );
	const canvas = document.createElement( 'canvas' );
	document.body.appendChild( canvas );
	let par = { canvas, antialias: false, trackTimestamp: opts.ts === true }, stub = null;
	if ( device === 'stub' || device === 'record' ) { stub = makeStub( device === 'record' ? 'record' : 'noop' ); stub.context.canvas = canvas; par = { ...par, device: stub.device, context: stub.context }; }
	if ( device === 'soft' ) {

		// SwiftShader's device with a texture of our own in place of the canvas: presenting a WebGPU canvas takes down the GPU process of a headless
		// Chrome 156 without a GPU, on every tree
		const adapter = await navigator.gpu.requestAdapter( { featureLevel: 'compatibility' } ), dev = await adapter.requestDevice( { requiredFeatures: [ ...adapter.features ] } );
		const tex = dev.createTexture( { size: [ width, height ], format: navigator.gpu.getPreferredCanvasFormat(), usage: 0x10 | 0x4 | 0x1 } );
		par = { ...par, device: dev, context: { configure() {}, unconfigure() {}, getCurrentTexture: () => tex, canvas } };

	}

	const renderer = new T.WebGPURenderer( par );
	renderer.setPixelRatio( 1 ); renderer.setSize( width, height, false );
	if ( opts.shadow ) renderer.shadowMap.enabled = true;
	const errors = []; renderer.onError = e => errors.push( e.message );
	await renderer.init();
	if ( renderer.backend.isWebGPUBackend !== true ) throw new Error( 'three fell back to WebGL: no adapter' );
	if ( opts.pool && ! renderer.backend.uniformPool ) throw new Error( 'no pool' );
	const built = scene( T, kind, n, opts );
	const W = window.W = { T, prefix, renderer, stub, errors, f: 0, ...built };
	if ( opts.app ) habits( W, opts.app.split( '+' ) );
	W.frame = () => { W.mutate( W.f ++ ); W.renderer.render( W.S, W.camera ); };
	W.queue = renderer.backend.device.queue;
	return true;

};

// once-a-frame timers: own properties on the instances, so three's per-object code is untouched. Nested renders (the shadow pass) are counted to `shadow` whole.
function timers( W ) {

	const t = { tree: 0, project: 0, sort: 0, items: 0, finish: 0, shadow: 0 }, r = W.renderer;
	let depth = 0;
	const wrap = ( o, name, key ) => { const f = o[ name ]; o[ name ] = function ( ...a ) { if ( depth > 0 ) return f.apply( this, a ); const s = performance.now(); try { return f.apply( this, a ); } finally { t[ key ] += performance.now() - s; } }; };
	wrap( W.S, 'updateMatrixWorld', 'tree' );
	const dp = r.drawingPipeline, p = dp.project; let inside = false; // recursive
	dp.project = function ( ...a ) { if ( inside || depth > 0 ) return p.apply( this, a ); inside = true; const s = performance.now(); try { return p.apply( this, a ); } finally { t.project += performance.now() - s; inside = false; } };
	wrap( Object.getPrototypeOf( r._renderLists.get( W.S, W.camera, r.lighting ) ), 'sort', 'sort' );
	wrap( r, '_renderObjects', 'items' );
	wrap( r.backend, 'finishRender', 'finish' );
	const rs = r._renderScene; let level = 0;
	r._renderScene = function ( ...a ) { const nested = level > 0 && a[ 0 ] === W.S; level ++; if ( nested ) depth ++; const s = performance.now(); try { return rs.apply( this, a ); } finally { level --; if ( nested ) { depth --; if ( depth === 0 ) t.shadow += performance.now() - s; } } };
	return t;

}

window.warm = async k => { for ( let i = 0; i < k; i ++ ) { await raf(); W.frame(); if ( i % 4 === 3 ) await W.queue.onSubmittedWorkDone(); } return W.errors.slice( 0, 3 ); };

// frames without a clock, for counters read from outside; draw = false: the application's own writes only
window.loop = async function ( frames, draw ) { for ( let i = 0; i < frames; i ++ ) { await raf(); W.mutate( W.f ++ ); if ( draw ) { W.renderer.render( W.S, W.camera ); await W.queue.onSubmittedWorkDone(); } } };

// Frames back to back from rAF, nothing awaited (run with the frame limit off): iv = rAF to rAF, js = mutate + render(),
// frame = time between frames as the queue finishes them, over the second half of the run. iv can be far below frame: Chrome lets a page submit
// faster than the GPU process works. spin ms of busy loop are
// put before each frame: if the page's JavaScript sets the pace, frame grows by spin; if Dawn, the GPU process or the GPU does, it does not.
window.pace = async function ( { frames, spin = 0, draw = () => { W.mutate( W.f ++ ); W.renderer.render( W.S, W.camera ); } } ) {

	const iv = [], js = [], done = [], q = ( a, p ) => Float64Array.from( a ).sort()[ Math.min( a.length - 1, Math.floor( a.length * p ) ) ]; let last = 0;
	await new Promise( end => { let i = - 20; const f = () => {

		const a = performance.now(); if ( i > 0 ) iv.push( a - last ); last = a;
		if ( i ++ >= frames ) return end();
		while ( performance.now() - a < spin );
		const b = performance.now(); draw(); if ( i > 0 ) js.push( performance.now() - b ); W.queue.onSubmittedWorkDone().then( () => done.push( performance.now() ) );
		requestAnimationFrame( f );

	}; requestAnimationFrame( f ); } );
	await W.queue.onSubmittedWorkDone();
	const k = done.length >> 1, frame = ( done[ done.length - 1 ] - done[ k ] ) / ( done.length - 1 - k );
	return { spin, frame, iv: q( iv, 0.5 ), iv20: q( iv, 0.2 ), iv80: q( iv, 0.8 ), ivMean: iv.reduce( ( x, y ) => x + y, 0 ) / iv.length, js: q( js, 0.5 ), js20: q( js, 0.2 ), js80: q( js, 0.8 ) };

};

// The floor: one frame's WebGPU calls, recorded, then replayed without three. js is then the cost of the calls alone, and frame what Dawn, the GPU
// process and the GPU need for this command stream. merge: the many small writeBuffer calls of a moving scene become one write of as many bytes.
// split, on a tree with the uniform pool: 'own' gives each block of a page a buffer of its own with the same bytes, 'again' makes the same bind groups
// anew on the pages (the control). Same draws, pipelines, vertex buffers and numbers; only where the uniforms live differs.
window.replay = async function ( { frames, merge = false, split = null } ) {

	const G = window, log = [], made = new Map(), undo = [];
	const enc = v => made.has( v ) ? { ref: made.get( v ) } : Array.isArray( v ) ? v.map( enc ) : Object.prototype.toString.call( v ) === '[object Object]' ? Object.fromEntries( Object.entries( v ).map( ( [ k, x ] ) => [ k, enc( x ) ] ) ) : v;
	const tap = ( C, names, makes ) => { for ( const n of names ) { const f = C.prototype[ n ]; undo.push( () => C.prototype[ n ] = f ); C.prototype[ n ] = function ( ...a ) { const r = f.apply( this, a ), e = { o: enc( this ), n, a: a.map( enc ), id: - 1 }; if ( makes && r !== undefined && r !== null ) { e.id = made.size; made.set( r, e.id ); } log.push( e ); return r; }; } };
	const own = C => Object.getOwnPropertyNames( C.prototype ).filter( n => { const d = Object.getOwnPropertyDescriptor( C.prototype, n ); return n !== 'constructor' && typeof d.value === 'function'; } );
	tap( G.GPUCanvasContext, [ 'getCurrentTexture' ], true ); tap( G.GPUTexture, [ 'createView' ], true ); tap( G.GPUDevice, [ 'createCommandEncoder' ], true );
	tap( G.GPUCommandEncoder, own( G.GPUCommandEncoder ), true ); tap( G.GPURenderPassEncoder, own( G.GPURenderPassEncoder ), false ); tap( G.GPUQueue, [ 'writeBuffer', 'submit' ], false );
	await raf(); W.frame(); for ( const u of undo ) u();
	const ref = v => v !== null && typeof v === 'object' && v.ref !== undefined && Object.getPrototypeOf( v ) === Object.prototype;
	const has = v => ref( v ) || ( Array.isArray( v ) ? v.some( has ) : v !== null && typeof v === 'object' && Object.getPrototypeOf( v ) === Object.prototype && Object.values( v ).some( has ) );
	let bytes = 0; const small = e => merge && e.n === 'writeBuffer' && e.a[ 2 ].byteLength < 1024;
	const list = log.filter( e => { if ( small( e ) ) { bytes += 256; return false; } return true; } ), writes = log.length - list.length;
	const objs = [], dec = v => ref( v ) ? objs[ v.ref ] : Array.isArray( v ) ? v.map( dec ) : v !== null && typeof v === 'object' && Object.getPrototypeOf( v ) === Object.prototype ? Object.fromEntries( Object.entries( v ).map( ( [ k, x ] ) => [ k, dec( x ) ] ) ) : v;
	let swapped = 0;
	if ( split !== null ) {

		const dev = W.renderer.backend.device, { pages } = W.renderer.backend.uniformPool, done = new Map();
		for ( const e of list ) if ( e.n === 'setBindGroup' && groups.has( e.a[ 1 ] ) ) {

			let g = done.get( e.a[ 1 ] );
			if ( g === undefined ) {

				const { layout, entries } = groups.get( e.a[ 1 ] ); let hit = false;
				const now = entries.map( x => { const p = pages.find( q => q.buffer === x.resource.buffer ); if ( p === undefined ) return x; hit = true; if ( split === 'again' ) return x; const { offset, size } = x.resource, buffer = dev.createBuffer( { size, usage: 0x40 | 0x8 } ); W.queue.writeBuffer( buffer, 0, p.words, offset / 4, size / 4 ); return { binding: x.binding, resource: { buffer } }; } );
				g = hit ? dev.createBindGroup( { layout, entries: now } ) : e.a[ 1 ]; if ( hit ) swapped ++; done.set( e.a[ 1 ], g );

			}
			e.a = [ e.a[ 0 ], g, ...e.a.slice( 2 ) ];

		}

	}

	for ( const e of list ) e.dyn = e.a.map( has );
	const big = bytes ? W.renderer.backend.device.createBuffer( { size: bytes, usage: 0x40 | 0x8 } ) : null, data = new Uint8Array( bytes );
	const draw = () => {

		if ( big ) W.queue.writeBuffer( big, 0, data );
		for ( let i = 0; i < list.length; i ++ ) { const e = list[ i ], o = ref( e.o ) ? objs[ e.o.ref ] : e.o; let a = e.a; if ( e.dyn.includes( true ) ) a = a.map( dec ); const r = a.length === 0 ? o[ e.n ]() : a.length === 1 ? o[ e.n ]( a[ 0 ] ) : o[ e.n ]( ...a ); if ( e.id >= 0 ) objs[ e.id ] = r; }

	};

	return { calls: list.length, writes, split, swapped, errors: W.errors.length, ...await window.pace( { frames, draw } ) };

};

// the GPU's own time for the frame's render passes, ms (scenes with :ts)
window.gpuTime = async function ( frames ) { const v = []; for ( let i = 0; i < frames; i ++ ) { await raf(); W.frame(); await W.renderer.resolveTimestampsAsync( 'render' ); v.push( W.renderer.info.render.timestamp ); } return median( v ); };

window.measure = async function ( { frames, split } ) {

	let draws = 0; const rows = [], t = split ? timers( W ) : null;
	for ( let i = 0; i < frames; i ++ ) {

		await raf();
		if ( t ) for ( const k in t ) t[ k ] = 0;
		const a = performance.now(); W.mutate( W.f ++ );
		const b = performance.now(); W.renderer.render( W.S, W.camera );
		const c = performance.now(); draws = Math.max( draws, W.renderer.info.render.drawCalls ); await W.queue.onSubmittedWorkDone();
		const e = performance.now();
		rows.push( { app: b - a, cpu: c - b, gpu: e - b, ...t } );

	}

	const out = {}; for ( const k in rows[ 0 ] ) out[ k ] = median( rows.map( r => r[ k ] ) );
	if ( t ) out.items -= out.shadow; // the shadow pass is drawn from inside the first item that needs it
	out.cpu20 = low( rows.map( r => r.cpu ) );
	out.calls = draws; out.errors = W.errors.length;
	return out;

};

// The per-object work of three's _renderObjects cut into one loop per phase, so that each phase needs two clock reads a frame instead of
// two per object. Same calls, same arguments. What it changes: every loop finds the objects' data colder than three's single loop does
// (compare `sum` with `items` of the ordinary run). Nodes and bindings must stay in one loop (the model matrix uniform is one shared
// node, written by the first and read by the second); the node half is timed by running it once more on its own.
// Only for scenes without override material, material arrays, double-sided transparency, bundles or shadows.
window.fission = async function ( { frames } ) {

	const r = W.renderer, t = {}, rows = [], ro = [], ft = [];
	r._renderObjects = function ( list, camera, S, lights ) {

		const n = list.length; let a = performance.now(), b;
		const lap = k => { b = performance.now(); t[ k ] = ( t[ k ] || 0 ) + b - a; a = b; };
		if ( n < 100 ) { for ( const i of list ) r.renderObject( i.object, S, camera, i.geometry, i.material, i.group, lights, i.clippingContext, null ); return; }
		for ( let i = 0; i < n; i ++ ) { const it = list[ i ]; it.object.onBeforeRender( r, S, camera, it.geometry, it.material, it.group ); it.object.onAfterRender( r, S, camera, it.geometry, it.material, it.group ); } lap( 'hooks' );
		for ( let i = 0; i < n; i ++ ) { const it = list[ i ], o = ro[ i ] = r._objects.get( it.object, it.material, S, camera, lights, r._currentRenderContext, it.clippingContext, null ); o.drawRange = it.object.geometry.drawRange; o.group = it.group; } lap( 'objects' );
		for ( let i = 0; i < n; i ++ ) ft[ i ] = r._nodes.needsRefresh( ro[ i ] ); lap( 'refresh' );
		const FULL = 2, NONE = 0; // RenderObjectRefreshType: checked below
		for ( let i = 0; i < n; i ++ ) if ( ft[ i ] !== NONE ) { r._nodes.updateBefore( ro[ i ] ); if ( ft[ i ] === FULL ) r._geometries.updateForRender( ro[ i ] ); } lap( 'geometries' );
		for ( let i = 0; i < n; i ++ ) if ( ft[ i ] !== NONE ) r._nodes.updateForRender( ro[ i ] ); lap( 'nodes' );
		for ( let i = 0; i < n; i ++ ) if ( ft[ i ] !== NONE ) { r._nodes.updateForRender( ro[ i ] ); if ( ft[ i ] === FULL ) r._bindings.updateForRender( ro[ i ] ); else r._bindings.updateSharedForRender( ro[ i ] ); } lap( 'nodesAndBindings' );
		for ( let i = 0; i < n; i ++ ) { r._pipelines.updateForRender( ro[ i ] ); r._pipelines.isReady( ro[ i ] ); } lap( 'pipelines' );
		for ( let i = 0; i < n; i ++ ) r.backend.draw( ro[ i ], r.info ); lap( 'draw' );
		for ( let i = 0; i < n; i ++ ) if ( ft[ i ] !== NONE ) r._nodes.updateAfter( ro[ i ] ); lap( 'geometries' );
		t.refreshed = ft.reduce( ( s, v ) => s + ( v !== NONE ? 1 : 0 ), 0 );

	};

	const { RenderObjectRefreshType: E } = await import( W.prefix + 'src/constants.js' );
	if ( E && ( E.FULL !== 2 || E.NONE !== 0 ) ) throw new Error( 'refresh types moved: ' + JSON.stringify( E ) );
	for ( let i = 0; i < frames + 30; i ++ ) { await raf(); for ( const k in t ) t[ k ] = 0; W.frame(); if ( i >= 30 ) rows.push( { ...t } ); if ( i % 4 === 3 ) await W.queue.onSubmittedWorkDone(); }
	const out = {}; for ( const k in rows[ 0 ] ) out[ k ] = median( rows.map( r => r[ k ] ) );
	out.bindings = out.nodesAndBindings - out.nodes; out.sum = out.hooks + out.objects + out.refresh + out.geometries + out.nodesAndBindings + out.pipelines + out.draw;
	delete r._renderObjects;
	return out;

};

// Ceilings, unsafe on purpose (nothing is validated): what the moving scene costs if only what changed is touched. For `same` and `unique` with
// their one built-in material type, whose object group holds 8 uniforms, 2 of which depend on the object's matrix.
//   full    three's own refresh of every object: 10 node updates, 8 compares, 1 writeBuffer
//   two     the 2 matrix nodes and their 2 uniforms only, 1 writeBuffer per object: the same writes three makes
//   pack    all matrices into one array by plain JS, one writeBuffer a frame (a storage buffer, or a pool with dynamic offsets)
//   gate    the test that only the matrix changed is not included in `two` and `pack`; it is `refresh` in the ordinary split
window.ceiling = async function ( { frames } ) {

	const r = W.renderer, rows = [], ro = [], groups = [], queue = W.queue, dev = r.backend.device;
	let mode = 0, t, data = null, buf = null;
	r._renderObjects = function ( list, camera, S, lights ) {

		const n = list.length;
		if ( n < 100 ) { for ( const i of list ) r.renderObject( i.object, S, camera, i.geometry, i.material, i.group, lights, i.clippingContext, null ); return; }
		for ( let i = 0; i < n; i ++ ) { const it = list[ i ], o = ro[ i ] = r._objects.get( it.object, it.material, S, camera, lights, r._currentRenderContext, it.clippingContext, null ); o.drawRange = it.object.geometry.drawRange; o.group = it.group; r._nodes.needsRefresh( o ); }
		r._nodes.updateForRender( ro[ 0 ] ); r._bindings.updateForRender( ro[ 0 ] ); // the shared render group, once
		for ( let i = 0; i < n; i ++ ) if ( ro[ i ].ceil === undefined ) {

			const b = ro[ i ].getBindings().find( g => g.name === 'object' ).bindings[ 0 ], ns = ro[ i ].getNodeBuilderState().updateNodes;
			const m4 = b.uniforms.find( u => u.itemSize === 16 ), m3 = b.uniforms.find( u => u.itemSize === 12 );
			ro[ i ].ceil = { b, m3, m4, n4: ns.find( x => x.type === 'ModelNode' ), n3: m3.nodeUniform.node };
			if ( ns.includes( ro[ i ].ceil.n3 ) === false ) throw new Error( 'ceiling: the normal matrix node is not where it was' );

		}

		const a = performance.now();
		if ( mode === 0 ) for ( let i = 0; i < n; i ++ ) { r._nodes.updateForRender( ro[ i ] ); r._bindings.updateForRender( ro[ i ] ); }
		else if ( mode === 1 ) for ( let i = 0; i < n; i ++ ) {

			const o = ro[ i ], c = o.ceil, f = r._nodes.getNodeFrameForRender( o );
			c.n4.update( f ); c.n3.update( f );
			const x = c.b.updateMatrix3( c.m3 ), y = c.b.updateMatrix4( c.m4 );
			if ( x || y ) { r.backend.updateBinding( c.b ); c.b.clearUpdateRanges(); }

		} else {

			if ( data === null ) { data = new Float32Array( n * 64 ); buf = dev.createBuffer( { size: data.byteLength, usage: 0x80 | 0x8 } ); }
			for ( let i = 0, p = 0; i < n; i ++, p += 64 ) {

				const o = ro[ i ], c = o.ceil; c.n4.update( r._nodes.getNodeFrameForRender( o ) ); c.n3.update( r._nodes.nodeFrame );
				data.set( c.m4.getValue().elements, p ); const e = c.m3.getValue().elements;
				data[ p + 16 ] = e[ 0 ]; data[ p + 17 ] = e[ 1 ]; data[ p + 18 ] = e[ 2 ]; data[ p + 20 ] = e[ 3 ]; data[ p + 21 ] = e[ 4 ]; data[ p + 22 ] = e[ 5 ]; data[ p + 24 ] = e[ 6 ]; data[ p + 25 ] = e[ 7 ]; data[ p + 26 ] = e[ 8 ];

			}

			queue.writeBuffer( buf, 0, data );

		}

		t = performance.now() - a;
		for ( let i = 0; i < n; i ++ ) { r._pipelines.updateForRender( ro[ i ] ); r.backend.draw( ro[ i ], r.info ); }

	};

	const out = {};
	for ( const [ m, name ] of [ [ 0, 'full' ], [ 1, 'two' ], [ 2, 'pack' ] ] ) {

		mode = m; const v = [];
		for ( let i = 0; i < frames + 20; i ++ ) { await raf(); W.frame(); if ( i >= 20 ) v.push( t ); if ( i % 4 === 3 ) await queue.onSubmittedWorkDone(); }
		out[ name ] = low( v );

	}

	delete r._renderObjects;
	return out;

};

// one frame more, into a texture that can be read: a hash of the picture, how many colours it has, and what WebGPU refused. Two trees that got here
// by the same number of frames must agree; and a fast run that draws nothing shows here.
window.picture = async function () {

	const r = W.renderer, d = r.backend.device, rt = new W.T.RenderTarget( 1280, 720 );
	d.pushErrorScope( 'validation' ); W.mutate( W.f ++ ); r.render( W.S, W.camera ); const err = await d.popErrorScope(); // as the bench draws it
	r.setRenderTarget( rt ); r.render( W.S, W.camera ); r.setRenderTarget( null );
	const px = await r.readRenderTargetPixelsAsync( rt, 0, 0, 1280, 720 ), u = new Uint8Array( px.buffer, px.byteOffset, px.byteLength ), seen = new Set(); let h = 2166136261;
	for ( let i = 0; i < u.length; i ++ ) h = Math.imul( h ^ u[ i ], 16777619 );
	for ( let i = 0; i < u.length; i += 4 * 97 ) seen.add( u[ i ] | u[ i + 1 ] << 8 | u[ i + 2 ] << 16 );
	return { frame: W.f, hash: h >>> 0, colours: seen.size, refused: err ? err.message.slice( 0, 300 ) : null };

};

window.stream = async function ( frames ) {

	const cut = [];
	for ( let i = 0; i < frames; i ++ ) { await raf(); W.frame(); cut.push( W.stub.log.length ); }
	return { log: W.stub.log, cut, counts: W.stub.counts };

};

// By hand on a real GPU: page.html?tree=/@t/trunk/&kind=same&n=10000&moved=1&device=real  (results on the page)
const q = new URLSearchParams( location.search );
if ( q.has( 'tree' ) ) {

	const opts = { moved: + ( q.get( 'moved' ) || 0 ), shadow: q.has( 'shadow' ), bundle: q.get( 'bundle' ) || false, flag: q.has( 'flag' ) };
	const pre = document.body.appendChild( document.createElement( 'pre' ) ); pre.style.cssText = 'position:absolute;top:0;left:0;color:#fff;font:14px monospace';
	try {

		await window.setup( { prefix: q.get( 'tree' ), kind: q.get( 'kind' ) || 'same', n: + ( q.get( 'n' ) || 10000 ), opts, device: q.get( 'device' ) || 'real' } );
		await window.warm( 60 ); const cpu = await window.measure( { frames: 120 } ), split = await window.measure( { frames: 120, split: true } );
		pre.textContent = JSON.stringify( { cpu, split }, null, 1 );

	} catch ( e ) { pre.textContent = e.stack; }

}

window.ready = true;
