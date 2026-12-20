// As rollup.config.js, but with the wasm modules embedded (instantiated synchronously, as src/ does), for harnesses
// that build and render in the first task (3rs/test/mv, the benches): the fetched form would run them all stock.
// usage (from a tree root):  OUT=/abs/dir npx rollup -c /abs/path/to/3rs/bench/rollup.sync.config.js
import builds from '../../utils/build/rollup.config.js';

const b = builds[ 1 ];
export default [ {
	...b,
	plugins: b.plugins.filter( p => p.name !== '3rs-wasm-async' ),
	input: { 'three.core.js': 'src/Three.Core.js', 'three.module.js': 'src/Three.js' },
	output: [ { ...b.output[ 0 ], dir: process.env.OUT || '3rs/bench/.out/mv' } ]
} ];
