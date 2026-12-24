// Entry of every bundle: runs one case and describes everything that can be compared.
import * as THREE from 'three';
import * as K from 'eco:counters';
import * as CASE from 'eco:case';

const E = globalThis.ECO, q = new URLSearchParams( location.search );
const num = a => Array.from( a, v => Object.is( v, - 0 ) ? '-0' : String( v ) ).join( ' ' );
const canvas = document.createElement( 'canvas' );
canvas.width = 320; canvas.height = 180; canvas.style.width = '320px'; canvas.style.height = '180px';
document.body.appendChild( canvas );

/** what is asked of the finished scene */
function world( scene ) {

	const o = [];
	scene.traverse( n => o.push( `${ n.type } ${ n.name } vis ${ n.visible } kids ${ n.children.length } pos ${ num( n.position.toArray() ) } rot ${ num( [ n.rotation.x, n.rotation.y, n.rotation.z ] ) } scale ${ num( n.scale.toArray() ) } cast ${ n.castShadow } W ${ num( n.matrixWorld.elements ) }${ n.count !== undefined ? ' count ' + n.count : '' }` ) );
	return o;

}
const hitText = h => `${ h.object.type } ${ h.object.name } d ${ h.distance } p ${ num( h.point.toArray() ) } f ${ h.faceIndex } i ${ h.instanceId } uv ${ h.uv ? num( h.uv.toArray() ) : '-' } n ${ h.face ? num( h.face.normal.toArray() ) : '-' }`;
const RAYS = []; for ( let y = - 0.8; y <= 0.81; y += 0.16 ) for ( let x = - 0.9; x <= 0.91; x += 0.1 ) RAYS.push( [ x + 0.013, y + 0.007 ] );
function pick( camera, objects, note, step = 1 ) {

	const rc = new THREE.Raycaster(), p = new THREE.Vector2();
	rc.camera = camera;
	let n = 0;
	for ( let r = 0; r < RAYS.length; r += step ) { const [ x, y ] = RAYS[ r ]; rc.setFromCamera( p.set( x, y ), camera ); const hits = rc.intersectObjects( objects, true ); n += hits.length; note( `${ x.toFixed( 2 ) },${ y.toFixed( 2 ) }: ${ hits.map( hitText ).join( ' | ' ) }` ); }
	return n;

}

const alive = async () => { for ( let i = 0; i < 8; i ++ ) { await new Promise( r => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage( 0 ); } ); gc(); } };

// in a function of its own, so that no register of run() keeps the scene alive
async function play( R, refs ) {
	const seen = new WeakSet();
	const track = ( kind, x ) => { if ( x && typeof x === 'object' && ! seen.has( x ) ) { seen.add( x ); refs.push( [ kind, new WeakRef( x ) ] ); } };
	let renderer = null;
	const ctx = {
		THREE, canvas, E, q, tick: E.tick, settle: E.settle,
		renderer( opts = {} ) { renderer = new THREE.WebGLRenderer( { canvas, antialias: false, ...opts } ); renderer.setPixelRatio( 1 ); renderer.setSize( 320, 180, false ); return renderer; },
		use( r ) { renderer = r; },
		pick: ( camera, objects ) => { R.picked += pick( camera, Array.isArray( objects ) ? objects : [ objects ], s => R.hits.push( s ) ); },
		note: ( k, v ) => R.notes.push( k + ' ' + ( typeof v === 'string' ? v : v && v.length !== undefined && typeof v[ 0 ] === 'number' ? num( v ) : JSON.stringify( v ) ) )
	};
	let s = null;
	try {

		s = await CASE.default( ctx );
		const flat = () => { const c = K.read(), o = {}; if ( c === null ) return o; for ( const k in c ) { o[ k ] = c[ k ][ 0 ]; o[ k + '-' ] = c[ k ][ 1 ]; } const S = globalThis.__3RS.submitStats || {}, H = globalThis.__3RS.shadowStats || {}; o.fast = S.fast | 0; o.heads = S.heads | 0; o.sfast = H.fast | 0; return o; };
		if ( q.has( 'norec' ) ) s.pick = false;
		for ( let f = 0; f < ( s.frames || 20 ); f ++ ) {

			const c0 = flat();

			if ( E.variant.startsWith( 'fetched' ) && f >= 7 ) await K.arrive();
			const t0 = E.realNow(); if ( s.frame ) E.guard( () => s.frame( f ) ); if ( f > 20 ) ( R.times ||= [] ).push( E.realNow() - t0 );
			await E.tick( 1 );
			{ const c1 = flat(); R.per.push( `f${ f }: calls ${ renderer ? renderer.info.render.calls : '?' } ` + Object.keys( c1 ).filter( k => c1[ k ] !== c0[ k ] ).map( k => k + ' ' + ( c1[ k ] - c0[ k ] ) ).join( ', ' ) + ( globalThis.__why ? '  WHY ' + JSON.stringify( globalThis.__why ) : '' ) ); globalThis.__why = undefined; }
			if ( s.after ) await s.after( f );
			const scene = typeof s.scene === 'function' ? s.scene() : s.scene;
			// how the tree is walked matters to 3rs, so by three's own traverse, reading only plain fields
			if ( scene ) scene.traverse( n => { track( n.type, n ); track( 'geometry', n.geometry ); for ( const m of Array.isArray( n.material ) ? n.material : [ n.material ] ) track( 'material', m ); } );
			if ( f % 7 === 6 && scene && s.pick !== false ) R.picked += pick( typeof s.camera === 'function' ? s.camera() : s.camera, [ scene ], h => R.hits.push( h ), 5 ); // as a page that picks while it runs
			if ( renderer ) R.info.push( `${ f }: calls ${ renderer.info.render.calls } tris ${ renderer.info.render.triangles } lines ${ renderer.info.render.lines } points ${ renderer.info.render.points } geo ${ renderer.info.memory.geometries } tex ${ renderer.info.memory.textures } prog ${ renderer.info.programs ? renderer.info.programs.length : 0 }` );

		}
		const scene = typeof s.scene === 'function' ? s.scene() : s.scene, camera = typeof s.camera === 'function' ? s.camera() : s.camera;
		R.held = scene ? K.held( scene ) : null; if ( R.times ) { R.times.sort( ( a, b ) => a - b ); R.ms = + R.times[ R.times.length >> 1 ].toFixed( 2 ); } // of s.frame() alone, main thread
		R.world = scene ? world( scene ) : [];
		if ( scene && camera && s.pick !== false ) ctx.pick( camera, s.pickRoot ? s.pickRoot() : scene );
		if ( renderer ) { E.frames.push( [] ); const gl = renderer.getContext(), px = new Uint8Array( 320 * 180 * 4 ); renderer.setRenderTarget( null ); renderer.clear(); /* the browser may or may not have cleared the canvas */ E.guard( () => s.redraw ? s.redraw() : scene && camera && renderer.render( scene, camera ) ); gl.readPixels( 0, 0, 320, 180, gl.RGBA, gl.UNSIGNED_BYTE, px ); R.pixels = E.hash( px ); R.lit = px.reduce( ( a, v, i ) => a + ( i % 4 !== 3 && v > 8 ? 1 : 0 ), 0 ); }
		await alive(); // renderer.dispose() reaches geometries through WeakRefs, so what it deletes depends on what was collected before
		E.frames.push( [] ); // what taking things down does
		if ( s.dispose ) { await s.dispose(); await E.tick( 3, false ); }

	} catch ( e ) { E.log( 'CASE THREW', String( e && e.message || e ) ); E.stacks.push( String( e && e.stack ) ); }
	await alive();
	if ( renderer ) { R.after = { ...renderer.info.memory, programs: renderer.info.programs ? renderer.info.programs.length : 0 }; if ( ! ( s && s.keepRenderer ) ) renderer.dispose(); }

}

window.run = async () => {

	const R = { hits: [], notes: [], info: [], per: [], picked: 0 }, refs = [];
	await play( R, refs );
	await E.tick( 5, false ); await alive();
	const left = {}; let total = 0;
	for ( const [ k, r ] of refs ) if ( r.deref() !== undefined ) { left[ k ] = ( left[ k ] | 0 ) + 1; total ++; }
	return { ...R, tracked: refs.length, left, leftTotal: total, gl: E.frames, live: E.live, out: E.out, stacks: E.stacks, draws: E.draws, counters: K.read(), subs: globalThis.__3RS };

};
window.ready = true;
