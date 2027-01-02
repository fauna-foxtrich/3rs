// The uniform pool ( 3rs/reports/webgpu-plan.md ): blocks that come and go, user code that has its hands on the buffers three writes to,
// values that are not floats, bundles, compute. For run.mjs --pool.
import { base } from './cases.mjs';
import { program } from './random.mjs';
import { meetProgram } from './meet.mjs';

const U32 = new Uint32Array( [ 0xffffffff, 0x7fc00001, 7, 0x3f800000 ] );

// the uniform blocks of objects, as three's backend is asked to draw them
const watch = renderer => {

	const seen = new Map(), { backend } = renderer, draw = backend.draw;
	backend.draw = function ( r, i ) { for ( const g of r.getBindings() ) for ( const b of g.bindings ) if ( b.isNodeUniformsGroup && ! b.groupNode.shared ) seen.set( r.object, b ); return draw.call( this, r, i ); };
	return seen;

};

const mark = ( renderer, b, at = 0 ) => renderer.backend.device.queue.writeBuffer( renderer.backend.get( b ).buffer, at, U32 ); // user code writes to the GPU buffer
const say1 = ( renderer, say, b ) => { const x = renderer.backend.get( b ).buffer; say( x.size, x.usage & 72, x === renderer.backend.get( b ).buffer ); };
const own = ( T, n, o ) => base( T, n, { mat: i => new T.MeshStandardMaterial( { color: 0x010203 * i } ), ...o } );
const back = ( { camera }, z ) => { camera.position.z = z; camera.far = 2 * z; camera.updateProjectionMatrix(); }; // so far that all of a long row is in view

export const poolCases = {

	many( T ) { const b = own( T, 300, { shadow: true } ); back( b, 350 ); return { ...b, frame( f ) { for ( const i of [ 3, 40, 41, 190, 299 ] ) b.m[ i ].position.y += 0.1 * f; } }; },
	// a chain of filters over targets that come and go: a page for each, and none stays
	targets( T, { renderer, say } ) { const b = own( T, 4 ); return { ...b, frame( f ) { const all = []; for ( let i = 0; i < 12; i ++ ) { const rt = new T.RenderTarget( 16, 16 ), m = new T.MeshBasicMaterial( { color: 0x112233 * ( i + f ) } ), o = new T.Mesh( b.geo, m ), s = new T.Scene(); s.add( o ); renderer.setRenderTarget( rt ); renderer.render( s, b.camera ); all.push( rt, m ); } renderer.setRenderTarget( null ); for ( const x of all ) x.dispose(); const pool = renderer.backend.uniformPool; if ( pool && pool.pages.length > 15 ) say( pool.pages.length, 'pages' ); } }; },
	reuse( T ) { const b = own( T, 90 ); b.camera.position.z = 90; let k = 90; return { ...b, frame( f ) { for ( let i = 0; i < 40; i ++ ) { const o = b.m.shift(); b.scene.remove( o ); o.material.dispose(); } if ( f > 0 ) for ( let i = 0; i < 40; i ++ ) { const o = new T.Mesh( b.geo, f % 2 ? new T.MeshBasicMaterial( { color: 0, opacity: 0, transparent: true } ) : new T.MeshStandardMaterial( { color: k, roughness: 0 } ) ); o.position.x = ( k ++ ) % 50 - 25; b.scene.add( o ); b.m.push( o ); } } }; },
	allGone( T ) { const b = own( T, 200 ); back( b, 250 ); return { ...b, frame( f ) { if ( f === 2 ) for ( const o of b.m.splice( 0, 199 ) ) { b.scene.remove( o ); o.material.dispose(); } if ( f === 4 ) for ( let i = 0; i < 300; i ++ ) { const o = new T.Mesh( b.geo, new T.MeshStandardMaterial( { color: i } ) ); o.position.x = i % 90; b.scene.add( o ); } } }; },
	fewLeft( T ) { const b = own( T, 200 ); back( b, 250 ); return { ...b, frame( f ) { if ( f === 2 ) for ( const o of b.m.splice( 3, 194 ) ) { b.scene.remove( o ); o.material.dispose(); } if ( f > 2 ) for ( const o of b.m ) o.position.y += 0.1; } }; }, // a page that three objects still use
	zeros( T ) { const { uniform, vec4, positionGeometry } = T.TSL, b = base( T, 2 ), k = v => { const m = new T.NodeMaterial(); m.vertexNode = vec4( positionGeometry, 1 ); m.fragmentNode = vec4( uniform( v ) ); return m; }; return { ...b, frame( f ) { const was = b.m[ 0 ].material; b.m[ 0 ].material = k( f % 2 ? 0 : 0.5 ); was.dispose(); } }; }, // three never writes a block that is all zero
	goneWhileDrawn( T ) { const b = own( T, 6 ), late = new T.Mesh( b.geo, new T.MeshStandardMaterial( { color: 0x445566 } ) ); late.renderOrder = 5; late.layers.mask = 2; late.position.y = 2; b.m[ 5 ].renderOrder = 3; b.scene.add( late );  b.m[ 4 ].renderOrder = 2; b.m[ 4 ].onBeforeRender = () => { if ( b.f === 3 ) { b.m[ 0 ].material.dispose(); b.m[ 1 ].material.dispose(); } }; return { ...b, frame( f ) { b.f = f; if ( f === 3 ) late.layers.mask = 1; } }; },
	nestedGone( T, { renderer } ) { const b = own( T, 6 ), rt = new T.RenderTarget( 32, 32 ), s2 = new T.Scene(); b.m[ 3 ].onBeforeRender = () => { if ( b.f < 2 ) return; const x = new T.Mesh( b.geo, new T.MeshBasicMaterial( { color: b.f * 1000 } ) ); s2.add( x ); b.m[ 0 ].material.dispose(); const was = renderer.getRenderTarget(); renderer.setRenderTarget( rt ); renderer.render( s2, b.camera ); renderer.setRenderTarget( was ); x.material.dispose(); s2.remove( x ); }; return { ...b, frame( f ) { b.f = f; b.m[ 1 ].position.y += 0.1; } }; },
	throwsInside( T ) { const b = own( T, 5 ); b.m[ 3 ].onBeforeRender = () => { if ( b.f === 2 ) throw new Error( 'mine' ); }; return { ...b, frame( f ) { b.f = f; b.m[ 1 ].position.y += 0.1; if ( f > 2 ) { b.m[ 0 ].material.dispose(); } } }; },
	numbers( T ) { const { uniform, vec4, uniformArray } = T.TSL, u = [ uniform( - 1, 'int' ), uniform( 4000000000, 'uint' ), uniform( NaN ), uniform( - 0 ) ], a = uniformArray( [ 1, 2, 3 ].map( x => new T.Vector4( x, - x, 0, 1 ) ) ); const b = base( T, 3, { mat() { const m = new T.MeshBasicNodeMaterial(); m.colorNode = vec4( u[ 0 ].toFloat(), u[ 1 ].toFloat(), u[ 2 ], u[ 3 ] ).add( a.element( u[ 0 ].add( 1 ) ) ); return m; } } ); return { ...b, frame( f ) { u[ 0 ].value = - f; u[ 1 ].value = 4294967295 - f; if ( f === 3 ) u[ 2 ].value = Infinity; a.array[ 1 ].x += 1; } }; },
	large( T ) { const { uniform, vec4 } = T.TSL, u = Array.from( { length: 40 }, ( _, i ) => uniform( new T.Matrix4().makeTranslation( i, 1, 2 ) ) ); const b = base( T, 3, { mat( i ) { const m = new T.MeshBasicNodeMaterial(); let v = vec4( 1 ); for ( const x of u.slice( 0, [ 5, 12, 40 ][ i ] ) ) v = x.mul( v ); m.colorNode = v; return m; } } ); return { ...b, frame( f ) { u[ f ].value.elements[ 5 ] = f; b.m[ 1 ].position.y += 1; } }; },
	bundles( T ) { const b = own( T, 9 ), a = new T.BundleGroup(), d = new T.BundleGroup(); d.static = false; b.scene.add( a, d ); a.add( b.m[ 0 ], b.m[ 1 ] ); d.add( b.m[ 2 ], b.m[ 3 ], b.m[ 4 ] ); return { ...b, frame( f ) { for ( const o of b.m ) o.position.y += 0.1; if ( f === 3 ) a.needsUpdate = true; if ( f === 4 ) { b.scene.remove( b.m[ 8 ] ); b.m[ 8 ].material.dispose(); b.m[ 7 ].material = new T.MeshPhongMaterial(); } } }; },
	// kernels made ready before they run: outside any pass, or while a pass is under way
	computeAhead( T, { renderer } ) { const { Fn, instanceIndex, storage, uniform } = T.TSL, b = base( T, 3 ), at = new T.StorageBufferAttribute( 16, 4 ), s = storage( at, 'vec4', 16 ), make = () => { const u = uniform( 0 ); return { u, k: Fn( () => { s.element( instanceIndex ).x.assign( u ); } )().compute( 16 ) }; }, one = make(), two = make(); renderer.compileComputeAsync( one.k ); let f = 0; b.m[ 1 ].onBeforeRender = () => { if ( f === 1 ) renderer.compileComputeAsync( two.k ); if ( f > 1 ) { two.u.value = f * 3; renderer.compute( two.k ); } }; return { ...b, frame( g ) { f = g; one.u.value = g + 0.5; renderer.compute( one.k ); } }; },
	compute( T, { renderer } ) { const { Fn, instanceIndex, storage, uniform, float } = T.TSL, b = base( T, 3 ), at = new T.StorageBufferAttribute( 16, 4 ), s = storage( at, 'vec4', 16 ), u = uniform( 0 ), k = uniform( 3, 'int' ), c = [ 0, 1 ].map( i => Fn( () => { s.element( instanceIndex ).x.assign( u.add( k.toFloat() ).add( float( i ) ) ); } )().compute( 16 ) ); return { ...b, frame( f ) { u.value = f; k.value = - f; b.m[ 0 ].position.y += 0.1; if ( f === 4 ) c[ 0 ].dispose(); renderer.compute( f % 2 ? c : c[ 1 ] ); u.value = f + 0.5; } }; },
	twice( T, { renderer } ) { const b = own( T, 5 ), rt = new T.RenderTarget( 64, 64 ); return { ...b, frame() { renderer.setRenderTarget( rt ); for ( let i = 0; i < 3; i ++ ) { b.m[ 2 ].position.y += 0.1; renderer.render( b.scene, b.camera ); } renderer.setRenderTarget( null ); } }; },

	// user code at three's buffers
	asked( T, { renderer, say } ) { const b = own( T, 6 ), seen = watch( renderer ); return { ...b, frame( f ) { for ( const o of b.m ) if ( f % 2 ) o.position.y += 0.1; }, after( f ) { if ( f > 0 ) say1( renderer, say, seen.get( b.m[ f ] ) ); } }; },
	written( T, { renderer } ) { const b = own( T, 6 ), seen = watch( renderer ); return { ...b, frame( f ) { if ( f === 4 ) b.m[ 1 ].position.y += 1; if ( f === 5 ) b.m[ 1 ].material.color.set( 0xffffff ); }, after( f ) { if ( f === 1 ) { mark( renderer, seen.get( b.m[ 1 ] ) ); mark( renderer, seen.get( b.m[ 2 ] ), 64 ); } if ( f === 3 ) mark( renderer, seen.get( b.m[ 2 ] ) ); } }; },
	writtenInside( T, { renderer } ) { const b = own( T, 6 ), seen = watch( renderer ); b.m[ 3 ].onBeforeRender = () => { if ( b.f === 2 ) mark( renderer, seen.get( b.m[ 5 ] ) ); }; return { ...b, frame( f ) { b.f = f; b.m[ 3 ].position.y += 0.1; if ( f === 4 ) b.m[ 5 ].position.y = 1; } }; },
	writtenThenGone( T, { renderer } ) { const b = own( T, 6 ), seen = watch( renderer ); b.m[ 4 ].renderOrder = 1; b.m[ 4 ].onBeforeRender = () => { if ( b.f === 3 ) b.m[ 1 ].material.dispose(); }; return { ...b, frame( f ) { b.f = f; if ( f === 3 ) b.m[ 0 ].position.y = b.m[ 2 ].position.y = 1; }, after( f ) { if ( f === 1 ) mark( renderer, seen.get( b.m[ 1 ] ) ); } }; },
	byHand( T, { renderer } ) { const b = own( T, 6 ), seen = watch( renderer ); return { ...b, frame( f ) { if ( f === 4 ) b.m[ 1 ].position.y = 1; }, after( f ) { const x = seen.get( b.m[ 1 ] ); if ( f === 1 ) { x.buffer[ 2 ] = 77; x.buffer[ 9 ] = 78; x.clearUpdateRanges(); x.addUpdateRange( 2, 1 ); renderer.backend.updateBinding( x ); x.clearUpdateRanges(); } if ( f === 2 ) renderer.backend.updateBinding( x ); if ( f === 3 ) { const y = seen.get( b.m[ 2 ] ); y.buffer[ 0 ] = 5; renderer.backend.updateBinding( y ); y.buffer[ 0 ] = 6; } } }; },
	askedInBundle( T, { renderer, say } ) { const b = own( T, 6 ), seen = watch( renderer ), d = new T.BundleGroup(); d.static = false; b.scene.add( d ); d.add( b.m[ 0 ], b.m[ 1 ] ); return { ...b, frame() { b.m[ 0 ].position.y += 0.1; b.m[ 1 ].position.y += 0.1; }, after( f ) { if ( f === 2 ) say1( renderer, say, seen.get( b.m[ 1 ] ) ); } }; },
	askedThenGone( T, { renderer, say } ) { const b = own( T, 6 ), seen = watch( renderer ); return { ...b, after( f ) { if ( f === 1 ) say1( renderer, say, seen.get( b.m[ 1 ] ) ); if ( f === 2 ) { b.scene.remove( b.m[ 1 ] ); b.m[ 1 ].material.dispose(); } if ( f === 3 ) { const o = new T.Mesh( b.geo, new T.MeshStandardMaterial() ); b.scene.add( o ); } } }; },

};

// a callback disposes what this frame has already drawn: case -> frame. Stock submits a destroyed buffer, which WebGPU refuses, and the frame is lost;
// here the slot is still there and the frame is drawn ( 3rs/TEST-DEVIATIONS.md )
export const disposedWhileDrawn = { disposals: 3 /* in the shadow pass: the old map stays, the picture is the same */, goneWhileDrawn: 3, nestedGone: 2, writtenThenGone: 3 };

// a random program of random.mjs, and around it blocks that come and go, bundles, compute, and hands on the buffers
export const poolProgram = seed => async ( T, api ) => {

	const { renderer, say } = api, P = await program( seed )( T, api ), seen = watch( renderer );
	let s = ( seed * 1597334677 + 12345 ) >>> 0 || 1;
	const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }, int = n => Math.floor( rnd() * n ), one = a => a[ int( a.length ) ];
	const geo = new T.TetrahedronGeometry(), mine = [], bundled = [], rt = new T.RenderTarget( 40, 40 );
	const { uniform, vec4, Fn, instanceIndex, storage } = T.TSL;
	const mat = () => { const k = int( 5 ), color = int( 3 ) === 0 ? 0 : int( 0xffffff ); if ( k === 4 ) { const m = new T.MeshBasicNodeMaterial(), n = 1 + int( 18 ); let v = vec4( 1 ); for ( let i = 0; i < n; i ++ ) v = uniform( new T.Matrix4().makeScale( i, color, 0 ) ).mul( v ); m.colorNode = v.add( uniform( - int( 3 ), 'int' ).toFloat() ); return m; } return new T[ [ 'MeshBasicMaterial', 'MeshStandardMaterial', 'MeshPhongMaterial', 'MeshPhysicalMaterial' ][ k ] ]( { color, opacity: rnd() < 0.3 ? 0 : 1, transparent: rnd() < 0.3 } ); };
	const make = to => { const o = new T.Mesh( geo, mat() ); o.position.set( rnd() * 10 - 5, rnd() * 6 - 3, rnd() * 4 - 2 ); o.castShadow = rnd() < 0.5; o.renderOrder = int( 3 ); P.scene.add( o ); to.push( o ); return o; };
	for ( let i = int( rnd() < 0.2 ? 80 : 8 ); i >= 0; i -- ) make( mine );
	for ( const still of [ true, false ] ) if ( rnd() < 0.4 ) { const g = new T.BundleGroup(); g.static = still; for ( let i = int( 4 ); i >= 0; i -- ) g.add( make( bundled ) ); P.scene.add( g ); }
	const u = uniform( 0 ), kernel = rnd() < 0.3 ? Fn( () => { storage( new T.StorageBufferAttribute( 4, 4 ), 'vec4', 4 ).element( instanceIndex ).x.assign( u ); } )().compute( 4 ) : null;
	const act = inside => {

		const k = int( inside ? 4 : 9 ), n = int( 4 ) + 1, v = rnd(), o = one( mine ), at = 4 * int( 12 );
		if ( k === 0 ) return () => o.material.dispose();
		if ( k === 1 ) return () => { o.position.x += v; };
		if ( k === 2 ) { const m = mat(); return () => { o.material.dispose(); o.material = m; }; }
		if ( k === 3 ) return () => { const x = seen.get( o ); if ( x !== undefined && renderer.backend.has( x ) ) { if ( v < 0.5 ) say1( renderer, say, x ); else if ( at + 16 <= x.byteLength ) mark( renderer, x, at ); } };
		if ( k === 4 ) return () => { for ( let i = 0; i < n && mine.length > 1; i ++ ) { const x = mine.shift(); x.material.dispose(); P.scene.remove( x ); } };
		if ( k === 5 ) return () => { for ( let i = 0; i < n * 3; i ++ ) make( mine ); };
		if ( k === 6 ) return () => { if ( bundled.length ) one( bundled ).position.y += v; };
		if ( k === 7 ) return () => { const x = seen.get( o ); if ( x !== undefined && renderer.backend.has( x ) ) { x.buffer[ at / 4 % x.buffer.length ] = v; renderer.backend.updateBinding( x ); } };
		return () => { renderer.setRenderTarget( rt ); renderer.render( P.scene, P.camera ); renderer.setRenderTarget( null ); };

	};

	for ( const o of mine ) if ( rnd() < 0.15 ) { const f = act( true ), when = int( 6 ); let done = false; o.onBeforeRender = () => { if ( frame === when && ! done ) { done = true; f(); } }; }
	let frame = 0;

	return { ...P, frame( f ) { frame = f; P.frame( f ); for ( let i = int( 4 ); i > 0; i -- ) act( false )(); if ( kernel !== null && rnd() < 0.6 ) { u.value = rnd(); renderer.compute( kernel ); } } };

};

// found by the long runs: three takes an object over whose new matrices are published and not yet in the page, finds nothing to write, and the record is learned again
poolCases.takenOverWhileDue = meetProgram( 859749 ); poolCases.takenOverWhileDue2 = meetProgram( 838037 );
