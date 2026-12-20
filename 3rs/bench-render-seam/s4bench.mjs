// render seam S4 micro-benchmarks (Node / V8, CPU only): one tree per process, run interleaved by s4run.mjs.
//   node 3rs/bench-render-seam/s4bench.mjs <tree root> <case> [n]
// cases:
//   construct      new Mesh( geometry, material ), ns per object (batches of n, objects kept alive per batch)
//   construct3d    new Object3D() + add to a parent + one updateMatrixWorld, ns per object (the Object3D-only workload)
//   drawJS         per draw, three's JS path: multiplyMatrices + getNormalMatrix + the two uniform reads (setProgram)
//   drawRust       per draw, a kernel main-pass run: mvRun + mvPublish + the two uniform reads
//   drawShadow     per draw, a kernel shadow run: mvShadowFlush + mvPublishShadow + the modelView uniform read
// The uniform read is what WebGLUniforms' setValueM4 / setValueM3 do with the value: arraysEqual against a cache,
// then Float32Array.set and a cache copy (every draw differs here, so every draw uploads).
// Prints one JSON line: { tree, case, n, ns: [ per-rep ns per unit ] }.
const [ root, which, nArg ] = process.argv.slice( 2 );
const n = + ( nArg || 10000 );
globalThis.__3RS = { mvMain: true };
const T = await import( root + '/src/Three.js' );
const MV = await import( root + '/src/wasm/mv.js' );
const { worldOf } = await import( root + '/src/wasm/slab.js' );
const S4 = typeof MV.mvR === 'function';
const mvRead = S4 ? MV.mvR : o => o.modelViewMatrix, nmRead = S4 ? MV.nmR : o => o.normalMatrix;
const mvWrite = S4 ? MV.mvW : o => o.modelViewMatrix, nmWrite = S4 ? MV.nmW : o => o.normalMatrix;

const reps = 15, ns = [];
const now = () => process.hrtime.bigint();

// WebGLUniforms setValueM4 / setValueM3 with a plain-array element source
const c16 = new Array( 16 ).fill( 0 ), f16 = new Float32Array( 16 ), c9 = new Array( 9 ).fill( 0 ), f9 = new Float32Array( 9 );
let sink = 0;
function upload( m, cache, f32 ) {

	const e = m.elements;
	let eq = true;
	for ( let i = 0, l = e.length; i < l; i ++ ) if ( cache[ i ] !== e[ i ] ) { eq = false; break; }
	if ( eq ) return;
	f32.set( e ); sink += f32[ 0 ];
	for ( let i = 0, l = e.length; i < l; i ++ ) cache[ i ] = e[ i ];

}

const geo = new T.BoxGeometry(), mat = new T.MeshBasicMaterial();

if ( which === 'construct' || which === 'construct3d' ) {

	for ( let r = 0; r < reps + 3; r ++ ) {

		const keep = [];
		const parent = new T.Object3D();
		const t0 = now();
		if ( which === 'construct' ) for ( let i = 0; i < n; i ++ ) keep.push( new T.Mesh( geo, mat ) );
		else { for ( let i = 0; i < n; i ++ ) { const o = new T.Object3D(); o.position.x = i; parent.add( o ); keep.push( o ); } parent.updateMatrixWorld(); }
		const t1 = now();
		if ( r >= 3 ) ns.push( Number( t1 - t0 ) / n );
		sink += keep.length;

	}

} else {

	const scene = new T.Scene(), objs = [];
	for ( let i = 0; i < n; i ++ ) { const m = new T.Mesh( geo, mat ); m.position.set( ( i % 100 ) - 50, ( i / 100 | 0 ) - 50, - 20 - i % 7 ); m.rotation.set( i, i * 0.5, 0 ); scene.add( m ); objs.push( m ); }
	const camera = new T.PerspectiveCamera( 50, 1.5, 0.1, 1000 );
	const light = new T.OrthographicCamera( - 60, 60, 60, - 60, 0.1, 200 );
	light.position.set( 10, 50, 10 ); light.lookAt( 0, 0, - 20 );
	scene.updateMatrixWorld(); light.updateMatrixWorld();
	const list = objs.map( object => ( { object, material: mat } ) );
	MV.mvOff( 'mv-main' );
	const CAP = MV.MV_SHADOW_CAP;

	for ( let r = 0; r < reps + 5; r ++ ) {

		camera.position.set( r * 0.01, 0, 5 ); camera.updateMatrixWorld();
		const t0 = now();

		if ( which === 'drawJS' ) {

			for ( let i = 0; i < n; i ++ ) {

				const o = objs[ i ];
				const m = mvWrite( o );
				m.multiplyMatrices( camera.matrixWorldInverse, worldOf( o ) );
				nmWrite( o ).getNormalMatrix( m );
				upload( mvRead( o ), c16, f16 ); upload( nmRead( o ), c9, f9 );

			}

		} else if ( which === 'drawRust' ) {

			for ( let i = 0; i < n; ) {

				const end = MV.mvRun( list, i, n, camera, null );
				for ( let k = i; k < end; k ++ ) { const o = objs[ k ]; MV.mvPublish( o ); upload( mvRead( o ), c16, f16 ); upload( nmRead( o ), c9, f9 ); }
				i = end;

			}

		} else if ( which === 'drawShadow' ) {

			for ( let i = 0; i < n; i += CAP ) {

				const c = Math.min( CAP, n - i ), q = objs.slice( i, i + c );
				MV.mvShadowFlush( q, c, light );
				for ( let k = 0; k < c; k ++ ) { const o = q[ k ]; MV.mvPublishShadow( o ); upload( mvRead( o ), c16, f16 ); }

			}

		}

		const t1 = now();
		if ( r >= 5 ) ns.push( Number( t1 - t0 ) / n );

	}

}

console.log( JSON.stringify( { tree: root, case: which, n, s4: S4, ns, sink: sink !== 0 } ) );
