// One build, one scene, one page. Returns medians: cpu = mutate + render() on the main thread, one frame per rAF;
// frame = rAF to rAF (vsync and the frame limit are off, so this is the whole frame). app = mutate alone.
import { build } from '/@survey/scenes.js';

const raf = () => new Promise( r => requestAnimationFrame( r ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };

window.bench = async function ( { prefix, tag, organs, kind, n, shadow, read, readall, sort, own, mix, WARM, CPU, IV, CAP, SERIES } ) {

	if ( tag.startsWith( 'off-' ) ) globalThis.__3RS = { off: tag.slice( 4 ).split( '+' ) }; // a build with organs of ours switched off: r11@off-programs=path
	const THREE = await import( prefix + 'src/Three.js' );
	const opts = { shadow, read, readall, sort, own, mix, prefix, tag };
	if ( kind === 'gltf' ) {

		const [ a, b, c ] = await Promise.all( [ 'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'objects/Sky.js' ].map( p => import( prefix + 'examples/jsm/' + p ) ) );
		opts.addons = { ...a, ...b, ...c };

	}

	// what our kernels did in the measured frames: the counters every tree of ours keeps anyway, read outside the timing
	// (same module instances as Three.js uses). Per organ: handled, declined, draws replayed from a plan ( cull: objects given to three's own projectObject ).
	const mods = {}; for ( const [ name, file ] of Object.entries( organs || {} ) ) mods[ name ] = await import( prefix + file );
	const count = () => { const c = {}; for ( const k in mods ) { const m = mods[ k ], s = m.submitStats || m.shadowStats; c[ k ] = [ m.coverage.handled, m.coverage.declined, s ? s.fast : m.cullStats ? m.cullStats.escapes : 0 ]; } return c; };

	await raf();
	const t0 = performance.now();
	const S = await build( THREE, kind, n, opts );
	const buildMs = performance.now() - t0;
	let f = 0;
	const cpus = [], apps = [], ivs = [], series = SERIES ? [] : undefined; // --series: ms of mutate + render() of every frame from the first
	const step = rec => {

		const a = performance.now();
		if ( S.mutate ) S.mutate( f );
		const b = performance.now();
		S.render(); f ++;
		const c = performance.now();
		if ( SERIES ) series.push( + ( c - a ).toFixed( 2 ) );
		if ( rec ) { cpus.push( c - a ); apps.push( b - a ); }

	};

	const phase = async ( k, cap, fn ) => { const end = performance.now() + cap; for ( let i = 0; i < k && ( i < 12 || performance.now() < end ); i ++ ) { await raf(); fn( i ); } };
	await phase( WARM, CAP * 1.5, () => step( false ) );
	const c0 = count(), f0 = f;
	await phase( CPU, CAP, () => step( true ) );
	let prev = null;
	await phase( IV, CAP, i => { const now = performance.now(); if ( prev !== null && i > 4 ) ivs.push( now - prev ); prev = now; step( false ); } );
	const c1 = count(), ran = {}; for ( const k in c1 ) ran[ k ] = c1[ k ].map( ( v, i ) => ( v - c0[ k ][ i ] ) / ( f - f0 ) ); // per frame
	// after the timing: where everything stands. Equal between builds when the pages ran equally many frames ( SMOKE=1 )
	let where = 0; S.scene.traverse( o => { for ( const v of o.matrixWorld.elements ) where += Math.abs( v ); for ( const v of o.morphTargetInfluences || [] ) where += v; } );
	return { series, frames: f, where, ran, cpu: median( cpus ), app: median( apps ), frame: median( ivs ), n: [ cpus.length, ivs.length ], buildMs, calls: S.renderer.info.render.calls };

};
