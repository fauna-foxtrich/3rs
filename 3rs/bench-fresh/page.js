// One build, one scene, one page. Returns medians: cpu = mutate + render() on the main thread, one frame per rAF;
// frame = rAF to rAF (vsync and the frame limit are off, so this is the whole frame). app = mutate alone.
import { build } from '/@survey/scenes.js';

const raf = () => new Promise( r => requestAnimationFrame( r ) );
const median = a => { const s = Float64Array.from( a ).sort(); return s.length ? ( s[ ( s.length - 1 ) >> 1 ] + s[ s.length >> 1 ] ) / 2 : NaN; };

window.bench = async function ( { prefix, tag, kind, n, shadow, WARM, CPU, IV, CAP } ) {

	const THREE = await import( prefix + 'src/Three.js' );
	const opts = { shadow, prefix, tag };
	if ( kind === 'gltf' ) {

		const [ a, b, c ] = await Promise.all( [ 'loaders/GLTFLoader.js', 'loaders/DRACOLoader.js', 'objects/Sky.js' ].map( p => import( prefix + 'examples/jsm/' + p ) ) );
		opts.addons = { ...a, ...b, ...c };

	}

	await raf();
	const t0 = performance.now();
	const S = await build( THREE, kind, n, opts );
	const buildMs = performance.now() - t0;
	let f = 0;
	const cpus = [], apps = [], ivs = [];
	const step = rec => {

		const a = performance.now();
		if ( S.mutate ) S.mutate( f );
		const b = performance.now();
		S.render(); f ++;
		const c = performance.now();
		if ( rec ) { cpus.push( c - a ); apps.push( b - a ); }

	};

	const phase = async ( k, cap, fn ) => { const end = performance.now() + cap; for ( let i = 0; i < k && ( i < 12 || performance.now() < end ); i ++ ) { await raf(); fn( i ); } };
	await phase( WARM, CAP * 1.5, () => step( false ) );
	await phase( CPU, CAP, () => step( true ) );
	let prev = null;
	await phase( IV, CAP, i => { const now = performance.now(); if ( prev !== null && i > 4 ) ivs.push( now - prev ); prev = now; step( false ); } );
	return { cpu: median( cpus ), app: median( apps ), frame: median( ivs ), n: [ cpus.length, ivs.length ], buildMs, calls: S.renderer.info.render.calls };

};
