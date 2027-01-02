// The release build: utils/build/rollup.config.js with the test hooks and counters taken out of the glue
// (release.mjs). Not used by `npm run build`, the gate or the tests.
//   npx rollup -c 3rs/build/rollup.release.config.js              writes build-release/
//   --environment OUT:dir,EMBED:kernel+raycast,MANGLE:1
//     EMBED   these wasm modules inside the bundle, or all. Without the kernel, a bundle made by a tool that does not copy .wasm
//             files (plain Rollup, esbuild) runs three's own code only
//     MANGLE  also shorten property names of ours: 0.4 KB on a renderer app, and the one step here that has broken things
// Check the result: node 3rs/test/bundlers/run.mjs --tools DIR --three build-release --need kernel
import builds from '../../utils/build/rollup.config.js';
import wasmAsync from './wasm-async.mjs';
import release from './release.mjs';
import auto from '../../utils/build/auto.js';

const { OUT = 'build-release', EMBED = '', MANGLE = '0' } = process.env;
const wasm = wasmAsync( { embed: EMBED === 'all' ? true : EMBED.split( '+' ), home: 'three/build' } );

export default builds.map( ( { plugins, output, ...rest } ) => ( {
	...rest,
	plugins: [ release( { mangle: MANGLE === '1' } ), ...plugins.map( p => p.name === wasm.name ? wasm : p.name === '3rs-auto' ? auto( { plugins: [ release( { mangle: MANGLE === '1' } ), ...plugins.filter( q => q !== p && q.name !== wasm.name ), wasmAsync( { home: 'three/build' } ) ], home: 'three/build' } ) : p ) ],
	output: output.map( o => ( { ...o, dir: OUT } ) )
} ) );
