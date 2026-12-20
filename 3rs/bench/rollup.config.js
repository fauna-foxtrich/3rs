// builds three.core.js + three.module.js of the tree in the current directory into $OUT (default 3rs/bench/.out/mv)
// usage (from a tree root):  OUT=/abs/dir npx rollup -c /abs/path/to/3rs/bench/rollup.config.js
import builds from '../../utils/build/rollup.config.js';

const b = builds[ 1 ];
export default [ {
	...b,
	input: { 'three.core.js': 'src/Three.Core.js', 'three.module.js': 'src/Three.js' },
	output: [ { ...b.output[ 0 ], dir: process.env.OUT || '3rs/bench/.out/mv' } ]
} ];
