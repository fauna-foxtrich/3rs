// What befalls a page with the switch on: node 3rs/test/auto/run.mjs BUILD --page life [case ...]
// The app's own three/webgpu beside it, before and after; the GPU lost; a renderer given up and made anew. Each picture against the one without the switch.
import * as THREE from 'three';

const W = 480, H = 320, any = new URLSearchParams( location.search ).has( 'any' ), turn = () => new Promise( r => requestAnimationFrame( r ) ), on = { always: true, any };
const gpuThings = { buffers: new Map(), textures: new Map(), devices: [] }; // alive, with their bytes
if ( globalThis.GPUAdapter !== undefined ) {

	const { requestDevice } = GPUAdapter.prototype, { createBuffer, createTexture } = GPUDevice.prototype, b = GPUBuffer.prototype.destroy, t = GPUTexture.prototype.destroy;
	GPUAdapter.prototype.requestDevice = async function ( ...a ) { const d = await requestDevice.apply( this, a ); gpuThings.devices.push( d ); return d; };
	GPUDevice.prototype.createBuffer = function ( d ) { const x = createBuffer.call( this, d ); gpuThings.buffers.set( x, d.size ); x.from = d.label + ' ' + d.size + ' ' + new Error().stack.split( '\n' ).slice( 2, 5 ).join( ' < ' ); return x; };
	GPUDevice.prototype.createTexture = function ( d ) { const x = createTexture.call( this, d ); gpuThings.textures.set( x, x.width * x.height * x.depthOrArrayLayers * x.sampleCount * ( /16float/.test( x.format ) ? 8 : 4 ) ); return x; };
	{ const { destroy } = GPUDevice.prototype; GPUDevice.prototype.destroy = function () { gpuThings.buffers.clear(); gpuThings.textures.clear(); destroy.call( this ); }; } GPUBuffer.prototype.destroy = function () { gpuThings.buffers.delete( this ); b.call( this ); }; GPUTexture.prototype.destroy = function () { gpuThings.textures.delete( this ); t.call( this ); };

}
const bytes = () => [ ...gpuThings.buffers.values(), ...gpuThings.textures.values() ].reduce( ( s, x ) => s + x, 0 );

function scene( shadow = true, n = 300 ) { // lights of every kind, a shadow, a map, many boxes

	const s = new THREE.Scene(), camera = new THREE.PerspectiveCamera( 45, W / H, 0.1, 100 ); camera.position.set( 3, 4, 8 ); camera.lookAt( 0, 0, 0 ); s.background = new THREE.Color( 0x335577 );
	const sun = new THREE.DirectionalLight( 0xffffff, 2 ), spot = new THREE.SpotLight( 0xffaa66, 60, 0, 0.5, 0.3 ), point = new THREE.PointLight( 0x66aaff, 20 ); sun.position.set( 3, 5, 2 ); sun.castShadow = shadow; spot.position.set( - 4, 5, 3 ); point.position.set( 0, 2, 3 );
	s.add( sun, spot, point, new THREE.HemisphereLight( 0xbbccff, 0x332211, 1 ), new THREE.AmbientLight( 0x222222 ) );
	const map = new THREE.DataTexture( new Uint8Array( 256 * 256 * 4 ).map( ( _, i ) => ( i & 3 ) !== 3 ? 90 + ( ( i >> 6 ^ i >> 14 ) & 1 ) * 150 : 255 ), 256, 256 ); map.colorSpace = THREE.SRGBColorSpace; map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true; map.needsUpdate = true;
	const g = new THREE.BoxGeometry( 0.3, 0.3, 0.3 ), ms = [ 0, 1, 2 ].map( i => new THREE.MeshStandardMaterial( { color: new THREE.Color().setHSL( i / 3, 0.7, 0.6 ), map } ) );
	for ( let i = 0; i < n; i ++ ) { const m = new THREE.Mesh( g, ms[ i % 3 ] ); m.position.set( Math.sin( i ) * 3, Math.sin( i * 1.7 ) * 1.4, Math.cos( i * 2.3 ) * 3 ); m.rotation.set( i, i * 2, 0 ); m.castShadow = m.receiveShadow = true; s.add( m ); }
	const floor = new THREE.Mesh( new THREE.PlaneGeometry( 12, 12 ), ms[ 0 ] ); floor.rotation.x = - Math.PI / 2; floor.position.y = - 1.6; floor.receiveShadow = true; s.add( floor );
	return { s, camera, free() { g.dispose(); floor.geometry.dispose(); map.dispose(); for ( const m of ms ) m.dispose(); s.traverse( o => { if ( o.isLight ) o.dispose(); } ); } };

}
const make = ( auto, canvas ) => { globalThis.__3RS = { auto }; const r = new THREE.WebGLRenderer( { antialias: true, canvas } ); r.setSize( W, H ); r.shadowMap.enabled = true; return r; };
const read = r => { const g = r.getContext(), d = new Uint8Array( W * H * 4 ); g.bindFramebuffer( g.FRAMEBUFFER, null ); g.readPixels( 0, 0, W, H, g.RGBA, g.UNSIGNED_BYTE, d ); return d; };
const byGPU = r => { const t = r._auto && r._auto.twin; return t ? t.report().gpu : 0; };
async function until( r, c, ok = () => byGPU( r ) > 2 ) { for ( let i = 0; i < 600; i ++ ) { await turn(); r.render( c.s, c.camera ); if ( ok() ) { r.render( c.s, c.camera ); return true; } } return false; }
const off = a => ( b, what ) => { let n = 0, max = 0; for ( let i = 0; i < a.length; i += 4 ) { const m = Math.max( Math.abs( a[ i ] - b[ i ] ), Math.abs( a[ i + 1 ] - b[ i + 1 ] ), Math.abs( a[ i + 2 ] - b[ i + 2 ] ) ); if ( m > 16 ) n ++; max = Math.max( max, m ); } return { what, n, max, data: [ a, b ] }; };
// ( the first pictures of a page with a busy GPU can lack objects on Linux by --use-angle=gl-egl, with stock three as well )
const plain = async shadow => { const c = scene( shadow ), r = make( false ); for ( let i = 0; i < 8; i ++ ) { await turn(); r.render( c.s, c.camera ); } const d = read( r ); r.dispose(); r.forceContextLoss(); return off( d ); };

const owns = [];
async function own( c ) { // the app's own WebGPURenderer: its picture, by the way of a target

	const G = await import( 'three/webgpu' ), r = new G.WebGPURenderer( { antialias: false } ); await r.init(); r.shadowMap.enabled = true; const t = new G.RenderTarget( W, H, { samples: 4 } );
	owns.push( r ); return { r, async picture() { for ( let i = 0; i < 4; i ++ ) { await turn(); r.setRenderTarget( t ); r.render( c.s, c.camera ); } const a = await r.readRenderTargetPixelsAsync( t, 0, 0, W, H ); r.setRenderTarget( null ); const p = new Uint8Array( W * H * 4 ), row = a.length / H; for ( let y = 0; y < H; y ++ ) p.set( a.subarray( y * row, y * row + W * 4 ), y * W * 4 ); return p; } };

}

const spin = ms => { const t = performance.now(); while ( performance.now() - t < ms ); };
async function clocked( slow, turned = false ) {

	const same = await plain(), c = scene(), r = make( { ...on, clock: true } ), pictures = [], log = [], t0 = performance.now(); let now = slow, patched = false, sides = '';
	const play = async ( ms, ok = () => false ) => { const t = performance.now(); while ( performance.now() - t < ms && ok() === false ) {

		await turn(); const twin = r._auto.twin, n = byGPU( r );
		if ( twin && patched === false ) { patched = true; const { gl, gpu } = twin, a = gl.render, b = gpu.render; gl.render = function ( s, k ) { if ( k === c.camera && now === 'gl' ) spin( 500 ); return a.call( this, s, k ); }; gpu.render = function ( ...x ) { if ( now === 'gpu' ) spin( 120 ); return b.apply( this, x ); }; }
		r.render( c.s, c.camera ); const by = byGPU( r ) > n ? 'U' : 'G'; if ( sides.at( - 1 ) !== by ) { sides += by; pictures.push( same( read( r ), `change ${ sides.length }` ) ); }

	} return performance.now() - t; };
	const decided = () => r._auto.log.filter( l => / a frame takes /.test( l ) ).length, side = () => sides.at( - 1 ), want = slow === 'gl' ? 'U' : 'G';
	const took = await play( 40000, () => decided() > 0 ); await play( 300 ); let n = sides.length; await play( 2500 ); let ok = side() === want && sides.length === n; log.push( `decided after ${ ( performance.now() - t0 ) | 0 } ms, ${ took | 0 } of them drawing; ${ sides.length - 1 } changes` );
	if ( turned ) { now = 'gl'; for ( let i = 0; i < 400; i ++ ) { const m = c.s.children.find( o => o.isMesh ).clone(); m.scale.setScalar( 0.001 ); m.position.set( 0, - 1.5, 0 ); c.s.add( m ); } const late = await play( 60000, () => decided() > 1 ); await play( 300 ); n = sides.length; await play( 1500 ); ok = ok && side() === 'U' && sides.length === n; log.push( `with twice the objects asked again, and decided after ${ late | 0 } ms more; ${ sides.length - 1 } changes` ); }
	log.push( ...r._auto.log ); r.dispose(); return { ok, pictures, log };

}

async function limited( later ) {

	const same = await plain(), c = scene(), pictures = [], r = make( { ...on, memory: 25e6 } ), log = []; let ok = true;
	const map = new THREE.DataTexture( new Uint8Array( 2048 * 2048 * 4 ), 2048, 2048 ); map.generateMipmaps = true; map.minFilter = THREE.LinearMipmapLinearFilter; map.needsUpdate = true;
	const big = new THREE.Mesh( new THREE.BoxGeometry( 0.01, 0.01, 0.01 ), new THREE.MeshStandardMaterial( { map } ) ); big.position.y = 0;
	const play = async n => { const from = byGPU( r ); for ( let i = 0; i < n; i ++ ) { await turn(); r.render( c.s, c.camera ); } pictures.push( same( read( r ), `picture ${ pictures.length }` ) ); return byGPU( r ) - from; };
	if ( later ) { ok = await until( r, c ); log.push( `${ bytes() >> 20 } MB at first` ); }
	c.s.add( big ); await play( 60 ); ok = ok && await play( 30 ) <= 0 && bytes() < 1e6; log.push( `${ bytes() >> 10 } KB with the big one, ${ byGPU( r ) } by WebGPU` );
	c.s.remove( big ); ok = await until( r, c, () => byGPU( r ) > 2 ) && ok; await play( 3 ); log.push( `${ bytes() >> 20 } MB without it` ); r.dispose(); ok = ok && r._auto.log.some( l => ( later ? / MB for WebGPU,/ : / MB more for WebGPU,/ ).test( l ) ); return { ok, pictures, log: [ ...log, ...r._auto.log ] };

}

export const cases = {

	async 'three/webgpu first, then the switch'() {

		const same = await plain(), c = scene(), c2 = scene(), o = await own( c2 ), before = off( await o.picture() ), r = make( on ), ok = await until( r, c ), pictures = [ same( read( r ), 'WebGL\'s page' ), before( await o.picture(), 'the app\'s own, after' ) ];
		await until( r, c, () => true ); pictures.push( same( read( r ), 'again' ) ); r.dispose(); pictures.push( before( await o.picture(), 'the app\'s own, the other gone' ) ); return { ok, pictures, log: r._auto.log };

	},
	async 'the switch first, then three/webgpu'() {

		const same = await plain(), c = scene(), r = make( on ), ok = await until( r, c ), pictures = [ same( read( r ), 'WebGL\'s page' ) ], c2 = scene(), o = await own( c2 ), before = off( await o.picture() ), n = byGPU( r );
		for ( let i = 0; i < 80; i ++ ) { await turn(); r.render( c.s, c.camera ); o.r.render( c2.s, c2.camera ); } pictures.push( same( read( r ), 'after' ), before( await o.picture(), 'the app\'s own, after' ) );
		const late = new THREE.PointLight( 0xff0000, 30 ); late.position.set( 1, 2, 4 ); const still = byGPU( r ) - n; r.dispose(); pictures.push( before( await o.picture(), 'the app\'s own, the other gone' ) ); return { ok: ok && still >= 80, pictures, log: [ ...r._auto.log, still + ' of 80 by WebGPU' ] };

	},
	async 'one scene for both'() { // the very same objects, lights and materials; no shadow, as stock WebGL stops at a light whose map is a WebGPURenderer's

		const same = await plain( false ), c = scene( false ), o = await own( c ), before = off( await o.picture() ); const r = make( on ), ok = await until( r, c ), pictures = [ same( read( r ), 'WebGL\'s page' ), before( await o.picture(), 'the app\'s own, after' ) ];
		for ( let i = 0; i < 20; i ++ ) { await turn(); r.render( c.s, c.camera ); o.r.render( c.s, c.camera ); } pictures.push( same( read( r ), 'again' ) ); r.dispose(); pictures.push( before( await o.picture(), 'the app\'s own, the other gone' ) ); return { ok, pictures, log: r._auto.log };

	},
	async 'the GPU is lost'() { // the browser says so a frame later; from then on WebGL draws, and a later renderer has WebGPU again

		const same = await plain(), c = scene(), r = make( on ), ok = await until( r, c ), pictures = [ same( read( r ), 'before' ) ];
		r._auto.twin.device.destroy(); r.render( c.s, c.camera ); /* nobody knows yet: this one may be blank */
		await turn(); r.render( c.s, c.camera ); for ( let i = 0; i < 3; i ++ ) { await turn(); r.render( c.s, c.camera ); pictures.push( same( read( r ), 'frame ' + i ) ); }
		const n = byGPU( r ); await turn(); r.render( c.s, c.camera ); const stays = byGPU( r ) === n, log = [ ...r._auto.log ]; r.dispose();
		const r2 = make( on ), again = await until( r2, c ); pictures.push( same( read( r2 ), 'a new renderer' ) ); r2.dispose(); return { ok: ok && stays && again, pictures, log: [ ...log, ...r2._auto.log ] };

	},
	// by the clock ( renderers/auto/Clock.js ): one side is made slow, and the other has to be drawing soon, for good, without a wrong picture on the way
	async 'by the clock, WebGL is slow'() { return await clocked( 'gl' ); },
	async 'by the clock, WebGPU is slow, then WebGL'() { return await clocked( 'gpu', true ); },
	// memory: a big picture ( 22 MB ) in a scene that else needs 7 or 8
	async 'more memory than is allowed, seen before'() { return await limited( false ); },
	async 'more memory than is allowed, on the way'() { return await limited( true ); },
	async 'given up and made anew, eight times'() { // what WebGPU had of it goes with the renderer

		const same = await plain(), c = scene(), pictures = [], left = [], from = bytes(); let ok = true, most = 0;
		for ( let i = 0; i < 8; i ++ ) { const r = make( on ); ok = await until( r, c ) && ok; pictures.push( same( read( r ), 'number ' + i ) ); most = Math.max( most, bytes() - from ); r.dispose(); r.forceContextLoss(); await turn(); left.push( bytes() - from ); }
		return { ok: ok && left.at( - 1 ) <= left[ 0 ] + 64 /* three leaves 8 bytes a renderer: how mipmaps are turned */ && left[ 0 ] < most * 0.05, pictures, log: [ `at most ${ most >> 10 } KiB of WebGPU's, left after each ${ left.map( x => x >> 10 ).join( ', ' ) } KiB ( ${ left.at( - 1 ) - left[ 0 ] } bytes more at the end ); buffers ${ gpuThings.buffers.size }, textures ${ gpuThings.textures.size }, devices ${ gpuThings.devices.length }`, ...[ ...gpuThings.buffers.keys() ].slice( - 2 ).map( b => b.from ) ] };

	},
	async 'an app with a fixed sequence of random numbers'() { // the same world with the switch and without, also for what comes while WebGPU draws. Not for what WebGL would have made something of its own for at that moment, and now need not: the shadow map of a new light, the texture of morph targets, an environment (AUTO.md)

		const { random } = Math, worlds = [], pictures = [], log = []; let ok = true, same = null;
		for ( const auto of [ null, false, on ] ) { // the first: what three makes once for a page

			let seed = 12345, taken = 0; Math.random = () => { taken ++; seed = ( Math.imul( seed, 1664525 ) + 1013904223 ) >>> 0; return seed / 4294967296; };
			try {

				const c = scene(), r = make( auto ), world = []; r.toneMapping = THREE.NeutralToneMapping;
				if ( auto ) ok = await until( r, c ); else for ( let i = 0; i < 8; i ++ ) { await turn(); r.render( c.s, c.camera ); }
				const n = byGPU( r );
				const come = [
					() => new THREE.Mesh( new THREE.SphereGeometry( 0.3 ), new THREE.MeshPhongMaterial( { color: Math.random() * 0xffffff } ) ),
					() => new THREE.SpotLight( 0xffffff, 20 ), () => new THREE.PointLight( 0xffffff, 5 ),
					() => new THREE.LineSegments( new THREE.EdgesGeometry( new THREE.BoxGeometry() ), new THREE.LineBasicMaterial() ),
					() => new THREE.InstancedMesh( new THREE.BoxGeometry( 0.1, 0.1, 0.1 ), new THREE.MeshLambertMaterial(), 3 ).clone(),
					() => { const b = [ new THREE.Bone(), new THREE.Bone() ], g = new THREE.CylinderGeometry( 0.1, 0.1, 1 ), k = g.attributes.position.count; g.setAttribute( 'skinIndex', new THREE.Uint16BufferAttribute( new Uint16Array( k * 4 ), 4 ) ); g.setAttribute( 'skinWeight', new THREE.Float32BufferAttribute( new Float32Array( k * 4 ).map( ( _, i ) => i % 4 ? 0 : 1 ), 4 ) ); const m = new THREE.SkinnedMesh( g, new THREE.MeshStandardMaterial() ); m.add( ...b ); m.bind( new THREE.Skeleton( b ) ); return m; },
					() => new THREE.Sprite( new THREE.SpriteMaterial( { color: 0xff8800 } ) )
				];
				for ( const make of come ) { const o = make(); o.position.set( Math.random() * 4 - 2, 1 + Math.random(), 2 + Math.random() ); c.s.add( o ); for ( let i = 0; i < 12; i ++ ) { await turn(); r.render( c.s, c.camera ); world.push( [ come.indexOf( make ), taken, Math.random() ] ); taken = 0; } }
				if ( auto ) { for ( let i = 0; i < 60; i ++ ) { await turn(); r.render( c.s, c.camera ); } log.push( `${ byGPU( r ) - n } by WebGPU`, ...r._auto.log ); ok = ok && byGPU( r ) - n > 60; }
				if ( auto === null ) { r.dispose(); c.free(); continue; }
				if ( same === null ) same = off( read( r ) ); else pictures.push( same( read( r ), 'the two worlds' ) );
				worlds.push( world ); r.dispose(); c.free();

			} finally { Math.random = random; }

		}
		const at = worlds[ 0 ].findIndex( ( w, i ) => w[ 2 ] !== worlds[ 1 ][ i ][ 2 ] ); if ( at >= 0 ) { ok = false; log.unshift( `other numbers from frame ${ at } on: ` + worlds[ 0 ].map( ( w, i ) => w[ 1 ] === worlds[ 1 ][ i ][ 1 ] ? '' : `${ w[ 0 ] }/${ i % 12 }: ${ w[ 1 ] } without, ${ worlds[ 1 ][ i ][ 1 ] } with` ).filter( Boolean ).join( '; ' ) ); }
		return { ok, pictures, log };

	},
	async 'small integers stay the app\'s'() { // WebGPU has no such numbers and takes wider ones: the app's arrays must not be changed for that, nor what it writes to them be lost, nor WebGL find another kind when it draws again

		const pictures = [], log = []; let ok = true, sames = null;
		const world = () => {

			const c = scene(), bones = [ new THREE.Bone(), new THREE.Bone() ], g = new THREE.CylinderGeometry( 0.3, 0.3, 3, 12, 8 ), n = g.attributes.position.count; bones[ 1 ].position.x = 1; bones[ 1 ].rotation.z = 0.6;
			const skin = new Uint16Array( n * 4 ), few = new Uint8Array( g.index.array ), three = new Uint8Array( n * 3 ).fill( 1 );
			for ( let i = 0; i < n; i ++ ) skin[ i * 4 ] = g.attributes.position.getY( i ) > 0 ? 1 : 0;
			g.setIndex( new THREE.BufferAttribute( few, 1 ) ); g.setAttribute( 'skinIndex', new THREE.BufferAttribute( skin, 4 ) ); g.setAttribute( 'skinWeight', new THREE.Float32BufferAttribute( new Float32Array( n * 4 ).map( ( _, i ) => i % 4 ? 0 : 1 ), 4 ) );
			g.setAttribute( 'color', new THREE.BufferAttribute( three, 3 ) );
			const m = new THREE.SkinnedMesh( g, new THREE.MeshStandardMaterial( { color: 0xffcc44, vertexColors: true } ) ); m.add( ...bones ); m.position.set( 1, 0.5, 3.5 ); m.frustumCulled = false; m.bind( new THREE.Skeleton( bones, [ new THREE.Matrix4(), new THREE.Matrix4() ] ) ); c.s.add( m );
			return { ...c, skin, few, three, g, whole: () => g.index.array === few && g.attributes.skinIndex.array === skin && g.attributes.color.array === three && skin instanceof Uint16Array };

		};
		const steps = [ w => w, w => { for ( let i = 0; i < w.skin.length; i += 4 ) w.skin[ i ] = 1 - w.skin[ i ]; w.g.attributes.skinIndex.needsUpdate = true; }, w => { w.few.fill( 0, 0, 60 ); w.g.index.needsUpdate = true; }, w => { const o = new THREE.Mesh( new THREE.SphereGeometry( 0.3 ), new THREE.MeshPhysicalMaterial( { transmission: 1 } ) ); o.position.set( - 2, 2, 3 ); w.s.add( o ); } ];
		for ( const auto of [ false, on ] ) {

			const w = world(), r = make( auto ); if ( auto ) ok = await until( r, w );
			const seen = []; for ( const step of steps ) { const n = byGPU( r ); step( w ); for ( let i = 0; i < 10; i ++ ) { await turn(); r.render( w.s, w.camera ); } seen.push( read( r ) ); if ( auto ) log.push( byGPU( r ) - n ); }
			if ( auto === false ) sames = seen.map( off ); else { seen.forEach( ( d, i ) => pictures.push( sames[ i ]( d, `step ${ i }` ) ) ); if ( w.whole() === false ) { ok = false; log.push( 'another array in the app\'s attribute' ); } ok = ok && log[ 1 ] >= 10 && log[ 3 ] === 0; log.push( ...r._auto.log ); }
			r.dispose(); w.free();

		}
		return { ok, pictures, log };

	},
	async 'arrays and pictures let go after the upload'() { // as three's documents advise to save memory: WebGPU comes later and finds nothing to draw them from. Then they are WebGL's

		const pictures = [], log = []; let ok = true, same = null;
		const world = () => {

			const c = scene( true, 20 ), g = new THREE.TorusGeometry( 1, 0.3 ), m = new THREE.MeshStandardMaterial( { color: 0xffcc44 } ), o = new THREE.Mesh( g, m ); o.position.set( 0, 0.5, 4 ); g.computeBoundingSphere(); g.computeBoundingBox();
			for ( const k in g.attributes ) g.attributes[ k ].onUpload( function () { this.array = null; } ); g.index.onUpload( function () { this.array = null; } );
			const map = new THREE.DataTexture( new Uint8Array( 64 * 64 * 4 ).fill( 200 ), 64, 64 ); map.needsUpdate = true; map.onUpdate = t => { t.image = { data: null, width: 64, height: 64 }; };
			const p = new THREE.Mesh( new THREE.PlaneGeometry( 1, 1 ), new THREE.MeshBasicMaterial( { map } ) ); p.position.set( - 2, 1.5, 4 ); c.s.add( o, p ); return c;

		};
		for ( const auto of [ false, on ] ) { const c = world(), r = make( auto ); for ( let i = 0; i < 100; i ++ ) { await turn(); r.render( c.s, c.camera ); } if ( auto === false ) same = off( read( r ) ); else { pictures.push( same( read( r ), 'after 100 renders' ) ); ok = byGPU( r ) > 10; log.push( byGPU( r ), ...r._auto.log, JSON.stringify( r._auto.twin.report().scenes.map( s => [ s.rest, s.mixed ] ) ) ); } r.dispose(); }
		return { ok, pictures, log };

	},
	async 'something throws on WebGPU\'s side'() { // the app must not see it, and has its picture in the same frame

		const pictures = [], same = await plain(), c = scene(), r = make( on ); let ok = await until( r, c ); const { gpu } = r._auto.twin, { backend } = gpu, { draw } = backend; let n = 0;
		backend.draw = function ( ...a ) { if ( ++ n === 40 ) throw new Error( 'a fault of ours' ); return draw.apply( this, a ); }; globalThis.__3RS.off = [ 'bundles', 'record', 'batch' ]; r.render( c.s, c.camera ); pictures.push( same( read( r ), 'that frame' ) ); delete globalThis.__3RS.off;
		const by = byGPU( r ); for ( let i = 0; i < 5; i ++ ) { await turn(); r.render( c.s, c.camera ); pictures.push( same( read( r ), `${ i } later` ) ); } ok = ok && n >= 40 && byGPU( r ) === by && c.s.overrideMaterial === null; const log = [ ...r._auto.log ]; r.dispose(); return { ok, pictures, log };

	},
	async 'scenes given up, the renderer stays'() {

		const same = await plain(), r = make( on ), pictures = [], left = []; let ok = true;
		for ( let i = 0; i < 6; i ++ ) { const c = scene(), n = byGPU( r ); ok = await until( r, c, () => byGPU( r ) > n + 2 ) && ok; pictures.push( same( read( r ), 'number ' + i ) ); c.free(); await turn(); left.push( bytes() ); }
		r.dispose(); return { ok: ok && left.at( - 1 ) <= left[ 2 ] * 1.05, pictures, log: [ `left after each ${ left.map( x => x >> 10 ).join( ', ' ) } KiB` ] };

	},

};
window.names = Object.keys( cases );
const picture = d => { const c = document.createElement( 'canvas' ), x = c.getContext( '2d' ); c.width = W; c.height = H; const i = x.createImageData( W, H ); for ( let y = 0; y < H; y ++ ) i.data.set( d.subarray( y * W * 4, ( y + 1 ) * W * 4 ), ( H - 1 - y ) * W * 4 ); for ( let k = 3; k < i.data.length; k += 4 ) i.data[ k ] = 255; x.putImageData( i, 0, 0 ); return c.toDataURL().split( ',' )[ 1 ]; };
window.run = async ( name, pictured ) => { const { ok, pictures, log } = await cases[ name ]().finally( () => { for ( const r of owns.splice( 0 ) ) r.dispose(); } ), worst = pictures.reduce( ( a, b ) => b.n > a.n ? b : a ); return { name, ok, side: '', differ: '-', over2: '-', over16: worst.n, max: worst.max, of: W * H, edges: 0.004, built: 0, why: [], not: [], log: [ log.join( ' | ' ), ...pictures.map( p => `${ p.what }: ${ p.n } over 16, at most ${ p.max }` ) ], pictures: pictured ? worst.data.map( picture ) : null }; };
window.ready = true;
