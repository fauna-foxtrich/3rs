// Is a light ever missing from the list that a fragment reads? Random cameras and lights, random points, above all near the edges of lights, cells and
// slices; the lookup is the shader's ( src/wasm/lights.js, setupLights ), computed in f32. Every light that three would add with more than 0 must be in
// the list, exactly once. No GPU.
//   node 3rs/test/webgpu-lights/grid.mjs [--scenes N] [--seed S] [--tree DIR]      Exit 1 if one is missing.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const args = process.argv.slice( 2 ), opt = ( k, d ) => { const i = args.indexOf( '--' + k ); return i < 0 ? d : args[ i + 1 ]; };
const root = path.resolve( opt( 'tree', path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '../../..' ) ) ), url = f => pathToFileURL( path.join( root, f ) );
const G = await import( url( 'src/wasm/lightgrid.js' ) ), { PerspectiveCamera } = await import( url( 'src/cameras/PerspectiveCamera.js' ) ), { OrthographicCamera } = await import( url( 'src/cameras/OrthographicCamera.js' ) );
const { WebGPUCoordinateSystem } = await import( url( 'src/constants.js' ) );
const { STRIDE, NX, NY, NZ, WX, WY, WIDE, ALL, EMPTY, FIRST, FIRST_WIDE } = G, f = Math.fround;

let s = + opt( 'seed', 1 ); const rnd = () => { s = ( s + 0x6D2B79F5 ) | 0; let t = Math.imul( s ^ ( s >>> 15 ), 1 | s ); t = ( t + Math.imul( t ^ ( t >>> 7 ), 61 | t ) ) ^ t; return ( ( t ^ ( t >>> 14 ) ) >>> 0 ) / 4294967296; };
const between = ( a, b ) => a + rnd() * ( b - a ), log = ( a, b ) => a * ( b / a ) ** rnd(), pick = a => a[ Math.floor( rnd() * a.length ) ];

function lookup( F, x, y, z ) {

	const depth = f( - z ), persp = F[ 4 ] > .5, w = persp ? depth : 1;
	const nx = f( f( f( x * F[ 0 ] ) / w ) + F[ 2 ] ), ny = f( f( f( y * F[ 1 ] ) / w ) + F[ 3 ] );
	const slice = Math.floor( f( f( ( persp ? f( Math.log2( Math.max( depth, 1e-30 ) ) ) : depth ) * F[ 6 ] ) + F[ 7 ] ) );
	const tile = ( v, n ) => Math.min( Math.max( Math.floor( f( f( f( v * .5 ) + .5 ) * n ) ), 0 ), n - 1 );
	let cell = ALL, around = EMPTY;
	if ( depth < F[ 5 ] ) cell = F[ 9 ]; else if ( slice >= F[ 8 ] ) cell = EMPTY; else if ( Math.abs( nx ) <= f( 1.002 ) && Math.abs( ny ) <= f( 1.002 ) ) {

		const x = tile( nx, NX ), y = tile( ny, NY ), z = Math.max( slice, 0 ), w = v => Math.floor( v / WIDE );
		cell = x + ( y + z * NY ) * NX + FIRST; around = w( x ) + ( w( y ) + w( z ) * WY ) * WX + FIRST_WIDE;

	}

	const first = cell === ALL ? F[ 11 ] : F[ 10 ], list = [], name = i => F[ ( G.HEADER + i * G.RECORD ) * 4 + G.DECAY ]; // the scenes write a light's number there
	for ( let i = 0; i < first; i ++ ) list.push( name( i ) );
	for ( const c of [ around, cell ] ) if ( ! ( F[ F[ 12 ] * 4 + c * 2 + 1 ] >= 0 ) ) list.push( - 1 ); // nobody wrote it
	for ( const c of [ around, cell ] ) for ( let i = 0, at = F[ 12 ] * 4 + c * 2; i < F[ at + 1 ]; i ++ ) list.push( name( F[ F[ 13 ] + F[ at ] + i ] ) );
	return { cell, list };

}

const scenes = + opt( 'scenes', 400 ), seen = { all: 0, empty: 0, cells: 0, far: 0, tests: 0, reached: 0, everywhere: 0, wide: 0 }; let bad = 0, listed = 0, possible = 0;

for ( let q = 0; q < scenes && bad < 5; q ++ ) {

	const size = log( .01, 1e4 ), ortho = rnd() < .3, near = pick( [ size * 1e-3, size * .1, 1e-6, ...( ortho ? [ 0, - size ] : [] ) ] ), far = size * log( 1, 100 );
	const camera = ortho ? new OrthographicCamera( - size * rnd(), size * rnd(), size * rnd(), - size * rnd(), near, far ) : new PerspectiveCamera( between( 5, 150 ), log( .2, 5 ), near, far );
	camera.coordinateSystem = WebGPUCoordinateSystem; camera._reversedDepth = rnd() < .2;
	if ( rnd() < .3 ) camera.setViewOffset( 100, 100, between( - 50, 80 ), between( - 50, 80 ), between( 10, 90 ), between( 10, 90 ) ); // also off the axis
	camera.updateProjectionMatrix();
	const P = Array.from( camera.projectionMatrix.elements ); if ( rnd() < .15 ) { P[ 0 ] *= - 1; } if ( rnd() < .15 ) P[ 5 ] *= - 1;
	if ( rnd() < .1 ) { P[ 2 ] = rnd(); P[ 6 ] = rnd(); } // an oblique near plane
	if ( G.projectionKind( P ) !== ( ortho ? 2 : 1 ) ) { bad ++; console.log( 'projection refused', P ); continue; }

	const n = pick( [ 1, 16, 64, 300 ] ), L = new Float64Array( n * STRIDE ), ranges = pick( [ [ .01, .1 ], [ .05, .5 ], [ .5, 20 ] ] );
	for ( let i = 0, o = 0; i < n; i ++, o += STRIDE ) {

		const spot = rnd() < .4, angle = pick( [ between( .01, 1.57 ), Math.PI / 4, Math.PI / 2, between( 1.57, 3 ) ] ), penumbra = pick( [ 0, 1, rnd(), 1.5, 2.5, - .5 ] ), d = pick( [ 0, 1, 1, 1, 1, 1, 1, 1 ] ) * size * log( ...ranges );
		L[ o ] = between( - size, size ); L[ o + 1 ] = between( - size, size ); L[ o + 2 ] = between( - 2 * size, size * .3 ); L[ o + 3 ] = d; L[ o + G.DECAY ] = i;
		let x = between( - 1, 1 ), y = between( - 1, 1 ), z = between( - 1, 1 ); const l = Math.hypot( x, y, z ); L[ o + G.DIR ] = x / l; L[ o + G.DIR + 1 ] = y / l; L[ o + G.DIR + 2 ] = z / l;
		L[ o + G.SPOT ] = spot ? 1 : 0; L[ o + G.CONE ] = Math.cos( angle ); L[ o + G.PENUMBRA ] = Math.cos( angle * ( 1 - penumbra ) );
		if ( rnd() < .01 ) L[ o + pick( [ 0, 1, 2, 3 ] ) ] = pick( [ NaN, Infinity ] );
		G.bound( L, o, angle, penumbra );

	}

	const F = new Float32Array( 4 * G.sizeFor( n ) ).fill( NaN ), stats = {}, used = G.assign( F, L, n, P, rnd() < .1 ? pick( [ NaN, - 1, 0, 1e9 ] ) : near, stats );
	if ( used > F.length ) { bad ++; console.log( 'the buffer is too small', used, F.length, stats ); }
	seen.everywhere += stats.everywhere; seen.wide += stats.wide;

	for ( let p = 0; p < 1500; p ++ ) {

		let x, y, z; const o = Math.floor( rnd() * n ) * STRIDE, way = rnd();
		if ( way < .6 ) { // around a light, mostly at its edge

			const r = ( L[ o + 3 ] || size ) * pick( [ 1 - 1e-3, 1 - 1e-4, .97, rnd() ] ); let a = between( - 1, 1 ), b = between( - 1, 1 ), c = between( - 1, 1 ); const l = Math.hypot( a, b, c );
			x = L[ o ] + a / l * r; y = L[ o + 1 ] + b / l * r; z = L[ o + 2 ] + c / l * r;

		} else { // in or around the picture, often exactly on an edge of a cell

			const d = rnd() < .4 && F[ 8 ] > 0 ? ( ortho ? ( Math.floor( rnd() * NZ ) - F[ 7 ] ) / F[ 6 ] : 2 ** ( ( Math.floor( rnd() * NZ ) - F[ 7 ] ) / F[ 6 ] ) ) : ortho ? between( near, far ) : log( Math.max( near, far * 1e-5 ), far );
			const u = pick( [ between( - 1.3, 1.3 ), Math.floor( rnd() * ( NX + 1 ) ) / NX * 2 - 1, 1.001, - 1.001 ] ), v = pick( [ between( - 1.3, 1.3 ), Math.floor( rnd() * ( NY + 1 ) ) / NY * 2 - 1 ] );
			z = - d; x = ( u - F[ 2 ] ) * ( ortho ? 1 : d ) / F[ 0 ]; y = ( v - F[ 3 ] ) * ( ortho ? 1 : d ) / F[ 1 ];

		}

		x = f( x ); y = f( y ); z = f( z ); if ( ! Number.isFinite( x + y + z ) ) continue;
		const { cell, list } = lookup( F, x, y, z ), set = new Set( list ); seen.tests ++; seen[ cell === ALL ? 'all' : cell === EMPTY ? 'empty' : 'cells' ] ++;
		if ( cell >= FIRST ) { listed += list.length; possible += n; }
		if ( set.size !== list.length || list.some( i => ! ( i >= 0 && i < n ) ) ) { bad ++; console.log( 'a light twice, or none', q, cell, list ); break; }

		for ( let i = 0, k = 0; i < n; i ++, k += STRIDE ) {

			const d = L[ k + 3 ], dx = L[ k ] - x, dy = L[ k + 1 ] - y, dz = L[ k + 2 ] - z, l = Math.hypot( dx, dy, dz );
			if ( l >= d && d > 0 ) continue;
			if ( L[ k + G.SPOT ] === 1 ) { const c = ( dx * L[ k + 8 ] + dy * L[ k + 9 ] + dz * L[ k + 10 ] ) / l, e = L[ k + G.CONE ], g = L[ k + G.PENUMBRA ], t = e === g ? ( c > e ? 1 : 0 ) : ( c - e ) / ( g - e ); if ( t <= 0 ) continue; }
			seen.reached ++;
			if ( ! set.has( i ) ) { bad ++; console.log( `scene ${q}: light ${i} is missing at ${x} ${y} ${z}, cell ${cell}`, { light: Array.from( L.subarray( k, k + STRIDE ) ), header: Array.from( F.subarray( 0, 14 ) ), P } ); break; }

		}

		if ( bad >= 5 ) break;

	}

}

const idle = ! ( seen.all > 0 && seen.empty > 0 && seen.cells > seen.tests / 4 && seen.reached > seen.tests / 4 && seen.wide > 0 && seen.everywhere > 0 );
console.log( `${scenes} scenes, ${seen.tests} points (${seen.cells} in cells, ${seen.all} outside the grid, ${seen.empty} where no light reaches), ${seen.reached} times a light reaches one, ${( 100 * listed / possible ).toFixed( 1 )}% of the lights listed per cell, ${seen.wide} lights in wide cells, ${seen.everywhere} everywhere; ${bad} bad.` );
if ( idle ) console.log( 'NOT EVERYTHING WAS TRIED', seen );
process.exit( bad || idle ? 1 : 0 );
